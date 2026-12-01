import type { Prisma } from '../../generated/prisma/client.js';

type Stay = {
  ingreso: string;
  salida: string;
  horaCheckIn?: string | null;
  horaCheckOut?: string | null;
};

const BLOCKING_STATES = ['SOLICITADA', 'CONFIRMADA', 'COMPLETADA'] as const;

function minutes(time: string | null | undefined, fallback: string): number {
  const [hours, mins] = (time || fallback).split(':').map(Number);
  return hours * 60 + mins;
}

export function findTurnoverConflict(candidate: Stay, neighbors: Stay[]): string | null {
  for (const neighbor of neighbors) {
    if (neighbor.salida === candidate.ingreso &&
        minutes(candidate.horaCheckIn, '15:00') < minutes(neighbor.horaCheckOut, '11:00')) {
      return `El ingreso a las ${candidate.horaCheckIn || '15:00'} del ${candidate.ingreso} ocurre antes de la salida de la reserva anterior a las ${neighbor.horaCheckOut || '11:00'}. Elige una hora de ingreso igual o posterior.`;
    }
    if (candidate.salida === neighbor.ingreso &&
        minutes(candidate.horaCheckOut, '11:00') > minutes(neighbor.horaCheckIn, '15:00')) {
      return `La salida a las ${candidate.horaCheckOut || '11:00'} del ${candidate.salida} ocurre después del ingreso de la siguiente reserva a las ${neighbor.horaCheckIn || '15:00'}. Elige una hora de salida igual o anterior.`;
    }
  }
  return null;
}

export async function requireTurnoverAvailability(
  tx: Prisma.TransactionClient,
  propiedadId: string,
  candidate: Stay,
  excludeReservationId?: string
): Promise<void> {
  const neighbors = await tx.reserva.findMany({
    where: {
      propiedadId,
      estado: { in: [...BLOCKING_STATES] },
      ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
      OR: [
        { salida: new Date(`${candidate.ingreso}T00:00:00Z`) },
        { ingreso: new Date(`${candidate.salida}T00:00:00Z`) },
      ],
    },
    select: { ingreso: true, salida: true, horaCheckIn: true, horaCheckOut: true },
  });

  const conflict = findTurnoverConflict(candidate, neighbors.map((neighbor) => ({
    ingreso: neighbor.ingreso.toISOString().slice(0, 10),
    salida: neighbor.salida.toISOString().slice(0, 10),
    horaCheckIn: neighbor.horaCheckIn,
    horaCheckOut: neighbor.horaCheckOut,
  })));
  if (conflict) {
    const error = new Error(conflict) as Error & { statusCode: number; code: string };
    error.statusCode = 409;
    error.code = 'TURNOVER_TIME_CONFLICT';
    throw error;
  }
}
