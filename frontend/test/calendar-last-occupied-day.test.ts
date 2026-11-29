import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isLastOccupiedDay } from '../src/features/calendar/utils/occupiedDays';

it('muestra la salida en la última noche ocupada, incluso al cambiar de mes', () => {
  assert.equal(isLastOccupiedDay('2026-11-12', '2026-11-13'), true);
  assert.equal(isLastOccupiedDay('2026-11-11', '2026-11-13'), false);
  assert.equal(isLastOccupiedDay('2026-11-30', '2026-12-01'), true);
  assert.equal(isLastOccupiedDay('2028-02-29', '2028-03-01'), true);
});
