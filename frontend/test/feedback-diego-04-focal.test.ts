import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockCalendarService } from '../src/features/calendar/services/calendarService';
import { reservationService } from '../src/features/reservations/services/reservationService';
import { propertyService } from '../src/features/properties/services/propertyService';
import { createPaymentHistoryCoordinator } from '../src/features/reservations/components/ReservationDetailModal';
import { canAccessPath } from '../src/shared/auth/permissions';
import { NAVIGATION_ITEMS } from '../src/shared/navigation';
import type { Payment } from '../src/features/payments/types';

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePayment(id: string, reservaId: string, importe: string): Payment {
  return {
    id,
    reservaId,
    propiedadId: 'prop-01',
    propiedadNombre: 'Casa Blanca',
    huespedId: 'hue-01',
    huespedNombre: 'Huésped Prueba',
    importe,
    moneda: 'PEN',
    concepto: 'ADELANTO',
    metodoPago: 'TRANSFERENCIA',
    referencia: `OP-${id}`,
    estado: 'CONCILIADO',
    fechaPago: '2026-11-28',
    registradoEn: '2026-11-28T10:00:00.000Z',
    beneficiarioTipo: 'DAPLACE',
    evidencias: [],
  };
}

describe('FEEDBACK-DIEGO-04 — Agenda diaria (/agenda, estadías en curso) e Historial lateral', () => {
  beforeEach(() => {
    propertyService.reset();
    reservationService.reset();
  });

  describe('1. Agenda diaria: colección estadiasEnCurso (ingreso < fecha < salida)', () => {
    it('clasifica una reserva del 1 al 11 en llegadas (día 1), estadiasEnCurso (días 2..10) y salidas (día 11)', async () => {
      const calendar = new MockCalendarService();
      const created = await reservationService.createReservation({
        propiedadId: 'prop-01',
        huespedId: 'hue-01',
        origen: 'AIRBNB',
        ingreso: '2029-05-01',
        salida: '2029-05-11',
        montoAcordado: 2500,
        moneda: 'PEN',
      });

      const day1 = await calendar.getDailyAgenda('2029-05-01', 'prop-01');
      assert.ok(day1.llegadas.some((r) => r.reservaId === created.id));
      assert.ok(!day1.estadiasEnCurso.some((r) => r.reservaId === created.id));
      assert.ok(!day1.salidas.some((r) => r.reservaId === created.id));

      for (const midDate of ['2029-05-02', '2029-05-06', '2029-05-10']) {
        const midAgenda = await calendar.getDailyAgenda(midDate, 'prop-01');
        assert.ok(!midAgenda.llegadas.some((r) => r.reservaId === created.id));
        assert.ok(!midAgenda.salidas.some((r) => r.reservaId === created.id));
        const stay = midAgenda.estadiasEnCurso.find((r) => r.reservaId === created.id);
        assert.ok(stay, `Debe aparecer en estadiasEnCurso el ${midDate}`);
        assert.equal(stay.ingreso, '2029-05-01');
        assert.equal(stay.salida, '2029-05-11');
        assert.equal(stay.propiedadId, 'prop-01');
        assert.equal(stay.estado, 'SOLICITADA');
        assert.ok(stay.huespedNombre.length > 0);
        assert.ok(stay.propiedadNombre.length > 0);
      }

      const day11 = await calendar.getDailyAgenda('2029-05-11', 'prop-01');
      assert.ok(!day11.llegadas.some((r) => r.reservaId === created.id));
      assert.ok(!day11.estadiasEnCurso.some((r) => r.reservaId === created.id));
      assert.ok(day11.salidas.some((r) => r.reservaId === created.id));
    });

    it('conserva estados SOLICITADA vs CONFIRMADA, excluye canceladas y aplica filtro por propiedad', async () => {
      const calendar = new MockCalendarService();
      const cancelledStay = await reservationService.createReservation({
        propiedadId: 'prop-01',
        huespedId: 'hue-03',
        origen: 'BOOKING',
        ingreso: '2029-06-01',
        salida: '2029-06-06',
        montoAcordado: 1200,
        moneda: 'PEN',
      });
      await reservationService.cancelReservation(cancelledStay.id, 'Cancelación de prueba');

      const pendingStay = await reservationService.createReservation({
        propiedadId: 'prop-01',
        huespedId: 'hue-01',
        origen: 'DIRECTO',
        ingreso: '2029-06-01',
        salida: '2029-06-05',
        montoAcordado: 1000,
        moneda: 'PEN',
      });

      const confirmedStay = await reservationService.createReservation({
        propiedadId: 'prop-02',
        huespedId: 'hue-02',
        origen: 'AIRBNB',
        ingreso: '2029-06-01',
        salida: '2029-06-06',
        montoAcordado: 1500,
        moneda: 'PEN',
      });
      await reservationService.confirmReservation(confirmedStay.id);

      const allPropsAgenda = await calendar.getDailyAgenda('2029-06-03');
      const foundPending = allPropsAgenda.estadiasEnCurso.find((s) => s.reservaId === pendingStay.id);
      const foundConfirmed = allPropsAgenda.estadiasEnCurso.find((s) => s.reservaId === confirmedStay.id);
      const foundCancelled = allPropsAgenda.estadiasEnCurso.find((s) => s.reservaId === cancelledStay.id);

      assert.equal(foundPending?.estado, 'SOLICITADA');
      assert.equal(foundConfirmed?.estado, 'CONFIRMADA');
      assert.equal(foundCancelled, undefined);

      const prop1Agenda = await calendar.getDailyAgenda('2029-06-03', 'prop-01');
      assert.ok(prop1Agenda.estadiasEnCurso.some((s) => s.reservaId === pendingStay.id));
      assert.ok(!prop1Agenda.estadiasEnCurso.some((s) => s.reservaId === confirmedStay.id));
    });
  });

  describe('2. Navegación y permisos de /agenda', () => {
    it('aplica los permisos de Calendario a /agenda y lo ubica junto a Calendario', () => {
      assert.equal(canAccessPath('ADMINISTRADOR', '/agenda'), true);
      assert.equal(canAccessPath('OPERADOR', '/agenda'), true);
      assert.equal(canAccessPath('PROPIETARIO', '/agenda'), true);
      assert.equal(canAccessPath('CLIENTE', '/agenda'), false);

      const calIdx = NAVIGATION_ITEMS.findIndex((i) => i.path === '/calendario');
      const agendaIdx = NAVIGATION_ITEMS.findIndex((i) => i.path === '/agenda');
      assert.ok(calIdx >= 0 && agendaIdx === calIdx + 1);
      assert.equal(NAVIGATION_ITEMS[agendaIdx]?.group, 'Gestión Inmobiliaria');
    });
  });

  describe('3. Coordinador del historial de pagos lateral (carreras, cierre y reintento)', () => {
    it('descarta respuestas obsoletas al cambiar de reserva A -> B y conserva solo los pagos de B', async () => {
      const defA = makeDeferred<Payment[]>();
      const defB = makeDeferred<Payment[]>();
      let paymentsState: Payment[] = [];
      let loadingState = false;
      let errorState: string | null = null;

      const coordinator = createPaymentHistoryCoordinator(
        (id) => (id === 'res-A' ? defA.promise : defB.promise),
        {
          setPayments: (p) => {
            paymentsState = p;
          },
          setIsLoading: (l) => {
            loadingState = l;
          },
          setError: (e) => {
            errorState = e;
          },
        }
      );

      const loadA = coordinator.load('res-A');
      assert.equal(loadingState, true);

      const loadB = coordinator.load('res-B');
      defB.resolve([makePayment('pay-B', 'res-B', '320.00')]);
      await loadB;

      assert.equal(paymentsState.length, 1);
      assert.equal(paymentsState[0].id, 'pay-B');
      assert.equal(loadingState, false);
      assert.equal(errorState, null);

      defA.resolve([makePayment('pay-A', 'res-A', '100.00')]);
      await loadA;

      assert.equal(paymentsState.length, 1);
      assert.equal(paymentsState[0].id, 'pay-B');
      assert.equal(errorState, null);
    });

    it('descarta respuesta tardía si el usuario cierra el panel antes de que resuelva y soporta reintento', async () => {
      const slowDef = makeDeferred<Payment[]>();
      let shouldFail = true;
      let paymentsState: Payment[] = [];
      let loadingState = false;
      let errorState: string | null = null;

      const coordinator = createPaymentHistoryCoordinator(
        (id) => {
          if (id === 'res-slow') return slowDef.promise;
          if (shouldFail) return Promise.reject(new Error('Fallo temporal de red'));
          return Promise.resolve([makePayment('pay-ok', id, '450.00')]);
        },
        {
          setPayments: (p) => {
            paymentsState = p;
          },
          setIsLoading: (l) => {
            loadingState = l;
          },
          setError: (e) => {
            errorState = e;
          },
        }
      );

      const slowLoad = coordinator.load('res-slow');
      coordinator.cancel();
      assert.equal(loadingState, false);

      slowDef.resolve([makePayment('pay-late', 'res-slow', '999.00')]);
      await slowLoad;
      assert.equal(paymentsState.length, 0);
      assert.equal(errorState, null);

      await coordinator.load('res-retry');
      assert.equal(errorState, 'Fallo temporal de red');
      assert.equal(paymentsState.length, 0);
      assert.equal(loadingState, false);

      shouldFail = false;
      await coordinator.load('res-retry');
      assert.equal(errorState, null);
      assert.equal(paymentsState.length, 1);
      assert.equal(paymentsState[0].id, 'pay-ok');
    });
  });
});
