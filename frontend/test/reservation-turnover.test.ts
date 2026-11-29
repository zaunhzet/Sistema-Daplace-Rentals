import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Reservation } from '../src/features/reservations/types';
import { findTurnoverConflict } from '../src/features/reservations/services/turnoverConflict';

it('advierte al registrar un ingreso anterior a la salida previa y omite reservas canceladas', () => {
  const previous = {
    id: 'previous', propiedadId: 'house', estado: 'CONFIRMADA',
    ingreso: '2026-11-14', salida: '2026-11-15', horaCheckOut: '11:00',
  } as Reservation;
  const candidate = {
    propiedadId: 'house', ingreso: '2026-11-15', salida: '2026-11-16', horaCheckIn: '10:00',
  };
  assert.match(findTurnoverConflict(candidate, [previous]) || '', /10:00.*11:00/);
  assert.equal(findTurnoverConflict({ ...candidate, horaCheckIn: '11:00' }, [previous]), null);
  assert.equal(findTurnoverConflict(candidate, [{ ...previous, estado: 'CANCELADA' }]), null);
});
