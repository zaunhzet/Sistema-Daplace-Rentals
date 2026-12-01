import assert from 'node:assert/strict';
import { it } from 'node:test';
import { processAccountReference } from '../src/routes/payments.js';

it('acepta cuatro dígitos como cuenta enmascarada sin clave HMAC', () => {
  assert.deepEqual(processAccountReference('4589'), {
    mask: '****4589',
    fingerprint: 'MASK:****4589',
  });
  assert.deepEqual(processAccountReference('****4589'), processAccountReference('4589'));
});
