import type { Reservation } from '../types';

type Stay = Pick<Reservation, 'propiedadId' | 'ingreso' | 'salida' | 'horaCheckIn' | 'horaCheckOut'>;

function minutes(time: string | undefined, fallback: string): number {
  const [hours, mins] = (time || fallback).split(':').map(Number);
  return hours * 60 + mins;
}

export function findTurnoverConflict(candidate: Stay, reservations: Reservation[], excludeReservationId?: string): string | null {
  for (const neighbor of reservations) {
    if (neighbor.propiedadId !== candidate.propiedadId || neighbor.id === excludeReservationId ||
        !['SOLICITADA', 'CONFIRMADA', 'COMPLETADA'].includes(neighbor.estado)) continue;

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
