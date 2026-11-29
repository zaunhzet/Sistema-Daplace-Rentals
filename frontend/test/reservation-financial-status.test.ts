import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getRentalPaymentStatus } from '../src/features/reservations/components/ReservationFinancialSection';
import type { ReservationFinancialSummary } from '../src/features/payments/types';

const base: ReservationFinancialSummary = {
  reservaId: 'reserva-demo',
  moneda: 'PEN',
  montoAcordado: '1000.00',
  totalPagosConciliados: '0.00',
  totalPagosPendientes: '0.00',
  saldoPendiente: '1000.00',
  tieneSobrepago: false,
  montoSobrepago: '0.00',
};

test('el estado de cobro distingue pagos pendientes, parciales, completos y sobrepagos', () => {
  assert.equal(getRentalPaymentStatus(base), 'Sin pagos conciliados');
  assert.equal(
    getRentalPaymentStatus({ ...base, totalPagosPendientes: '1000.00' }),
    'Pago registrado, por conciliar',
  );
  assert.equal(
    getRentalPaymentStatus({ ...base, totalPagosConciliados: '300.00', saldoPendiente: '700.00' }),
    'Alquiler pagado parcialmente',
  );
  assert.equal(
    getRentalPaymentStatus({ ...base, totalPagosConciliados: '1000.00', saldoPendiente: '0.00' }),
    'Alquiler pagado completo',
  );
  assert.equal(
    getRentalPaymentStatus({ ...base, totalPagosConciliados: '1100.00', saldoPendiente: '0.00', tieneSobrepago: true, montoSobrepago: '100.00' }),
    'Sobrepago registrado',
  );
});
