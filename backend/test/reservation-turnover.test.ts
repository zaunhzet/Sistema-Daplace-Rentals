import assert from 'node:assert/strict';
import { it } from 'node:test';
import { findTurnoverConflict } from '../src/modules/reservations/turnoverConflict.js';

it('impide ingresar antes de la salida de una reserva consecutiva', () => {
  const previous = { ingreso: '2026-11-14', salida: '2026-11-15', horaCheckOut: '11:00' };
  const candidate = { ingreso: '2026-11-15', salida: '2026-11-16', horaCheckIn: '10:00' };
  assert.match(findTurnoverConflict(candidate, [previous]) || '', /10:00.*11:00/);
  assert.equal(findTurnoverConflict({ ...candidate, horaCheckIn: '11:00' }, [previous]), null);
});

it('impide una salida posterior al ingreso de la siguiente reserva', () => {
  const next = { ingreso: '2026-11-16', salida: '2026-11-17', horaCheckIn: '10:00' };
  const candidate = { ingreso: '2026-11-15', salida: '2026-11-16', horaCheckOut: '12:00' };
  assert.match(findTurnoverConflict(candidate, [next]) || '', /12:00.*10:00/);
  assert.equal(findTurnoverConflict({ ...candidate, horaCheckOut: '10:00' }, [next]), null);
});
