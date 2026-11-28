import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MockDashboardService,
  createDashboardLoadCoordinator,
} from '../src/features/dashboard/services/dashboardService';
import type { DashboardData } from '../src/features/dashboard/types';
import { propertyService } from '../src/features/properties/services/propertyService';
import { reservationService } from '../src/features/reservations/services/reservationService';
import { paymentService } from '../src/features/payments/services/paymentService';
import { guaranteeService } from '../src/features/guarantees/services/guaranteeService';
import { expenseService } from '../src/features/expenses/services/expenseService';
import { maintenanceService } from '../src/features/maintenance/services/maintenanceService';
import { canAccessPath } from '../src/shared/auth/permissions';

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Dashboard Operativo y Financiero — Frontend Tests', () => {
  beforeEach(() => {
    propertyService.reset();
    reservationService.reset();
    paymentService.reset();
    guaranteeService.reset();
    expenseService.reset();
  });

  it('1. Respeta RBAC existente: solo ADMINISTRADOR accede a /dashboard', () => {
    assert.equal(canAccessPath('ADMINISTRADOR', '/dashboard'), true);
    assert.equal(canAccessPath('OPERADOR', '/dashboard'), false);
    assert.equal(canAccessPath('PROPIETARIO', '/dashboard'), false);
    assert.equal(canAccessPath('CLIENTE', '/dashboard'), false);
    assert.equal(canAccessPath(null, '/dashboard'), false);
  });

  it('2. MockDashboardService mantiene monedas separadas, garantías como fondo separado y soporta período vacío', async () => {
    const service = new MockDashboardService();
    const emptyMonth = await service.getDashboard({ fecha: '2029-01-15', mes: 1, anio: 2029 });

    assert.equal(emptyMonth.contexto.mes, 1);
    assert.equal(emptyMonth.contexto.anio, 2029);
    assert.equal(emptyMonth.resumenFinanciero.pagosConciliados.PEN.monto, '0.00');
    assert.equal(emptyMonth.resumenFinanciero.pagosConciliados.USD.monto, '0.00');
    assert.equal(emptyMonth.resumenFinanciero.pagosPendientes.PEN.monto, '0.00');
    assert.equal(emptyMonth.resumenFinanciero.gastos.aprobados.PEN.monto, '0.00');
    assert.equal(emptyMonth.resumenFinanciero.garantiasEnCustodia.esFondoSeparadoDeIngresos, true);
    assert.equal(emptyMonth.graficos.evolucionDiariaPagos.length, 31);
    assert.equal(emptyMonth.graficos.distribucionReservas.total, 0);
  });

  it('3. Coordinador descarta respuestas obsoletas al cambiar de período A -> B y soporta reintento tras error', async () => {
    const service = new MockDashboardService();
    const snapA = await service.getDashboard({ fecha: '2026-07-05', mes: 7, anio: 2026 });
    const snapB = await service.getDashboard({ fecha: '2026-08-05', mes: 8, anio: 2026 });

    const defA = makeDeferred<DashboardData>();
    const defB = makeDeferred<DashboardData>();

    let dataState: DashboardData | null = null;
    let loadingState = false;
    let errorState: string | null = null;
    let shouldFailRetry = true;

    const coordinator = createDashboardLoadCoordinator(
      (params) => {
        if (params.mes === 7) return defA.promise;
        if (params.mes === 8) return defB.promise;
        if (shouldFailRetry) return Promise.reject(new Error('Fallo temporal de servidor'));
        return Promise.resolve(snapB);
      },
      {
        setData: (d) => {
          dataState = d;
        },
        setLoading: (l) => {
          loadingState = l;
        },
        setError: (e) => {
          errorState = e;
        },
      }
    );

    const loadA = coordinator.load({ fecha: '2026-07-05', mes: 7, anio: 2026 });
    assert.equal(loadingState, true);

    const loadB = coordinator.load({ fecha: '2026-08-05', mes: 8, anio: 2026 });
    defB.resolve(snapB);
    await loadB;

    assert.equal(dataState?.contexto.mes, 8);
    assert.equal(loadingState, false);
    assert.equal(errorState, null);

    // Respuesta tardía de A no sobrescribe B
    defA.resolve(snapA);
    await loadA;
    assert.equal(dataState?.contexto.mes, 8);

    // Error y reintento posterior exitoso
    await coordinator.load({ fecha: '2026-09-05', mes: 9, anio: 2026 });
    assert.equal(errorState, 'Fallo temporal de servidor');
    assert.equal(loadingState, false);

    shouldFailRetry = false;
    await coordinator.load({ fecha: '2026-09-05', mes: 9, anio: 2026 });
    assert.equal(errorState, null);
    assert.equal(dataState?.contexto.mes, 8);
  });

  it('4. Regresión moneda incompatible: MockDashboardService rechaza monedas distintas a PEN/USD sin sumarlas', async () => {
    const service = new MockDashboardService();
    const originalGetExpenses = expenseService.getExpenses.bind(expenseService);
    (expenseService as any).getExpenses = async () => [
      {
        id: 'exp-eur-1',
        propiedadId: 'prop-01',
        fechaGasto: '2029-02-10',
        periodoMes: 2,
        periodoAnio: 2029,
        titulo: 'Compra externa',
        categoria: 'OTROS',
        monto: '100.00',
        moneda: 'EUR',
        pagadoPor: 'DAPLACE',
        usoRucDaplace: false,
        estado: 'APROBADO',
        sustentos: [],
        creadoEn: '2029-02-10T10:00:00.000Z',
        actualizadoEn: '2029-02-10T10:00:00.000Z',
      },
    ];

    try {
      await assert.rejects(
        () => service.getDashboard({ fecha: '2029-02-10', mes: 2, anio: 2029 }),
        /moneda incompatible.*EUR/i
      );
    } finally {
      (expenseService as any).getExpenses = originalGetExpenses;
    }
  });

  it('5. Regresión reservas en curso y órdenes abiertas en MockDashboardService', async () => {
    const service = new MockDashboardService();
    const originalGetReservations = reservationService.getReservations.bind(reservationService);
    const originalGetOrders = maintenanceService.getOrders.bind(maintenanceService);

    (reservationService as any).getReservations = async () => [
      {
        id: 'res-comp-mid',
        propiedadId: 'prop-01',
        propiedadNombre: 'Propiedad 1',
        huespedId: 'hue-01',
        huespedNombre: 'Huésped 1',
        origen: 'AIRBNB',
        ingreso: '2029-03-01',
        salida: '2029-03-10',
        noches: 9,
        estado: 'COMPLETADA',
        montoAcordado: 900,
        moneda: 'PEN',
        creadaEn: '2029-02-01T10:00:00.000Z',
        actualizadaEn: '2029-03-05T10:00:00.000Z',
      },
      {
        id: 'res-comp-exit',
        propiedadId: 'prop-02',
        propiedadNombre: 'Propiedad 2',
        huespedId: 'hue-02',
        huespedNombre: 'Huésped 2',
        origen: 'DIRECTO',
        ingreso: '2029-03-01',
        salida: '2029-03-05',
        noches: 4,
        estado: 'COMPLETADA',
        montoAcordado: 400,
        moneda: 'PEN',
        creadaEn: '2029-02-01T10:00:00.000Z',
        actualizadaEn: '2029-03-05T10:00:00.000Z',
      },
      {
        id: 'res-conf-mid',
        propiedadId: 'prop-01',
        propiedadNombre: 'Propiedad 1',
        huespedId: 'hue-03',
        huespedNombre: 'Huésped 3',
        origen: 'AIRBNB',
        ingreso: '2029-03-02',
        salida: '2029-03-08',
        noches: 6,
        estado: 'CONFIRMADA',
        montoAcordado: 600,
        moneda: 'PEN',
        creadaEn: '2029-02-02T10:00:00.000Z',
        actualizadaEn: '2029-02-02T10:00:00.000Z',
      },
    ];

    (maintenanceService as any).getOrders = async () => [
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `ord-baja-${i}`,
        propiedadId: 'prop-01',
        propiedadNombre: 'Propiedad 1',
        titulo: `Baja ${i}`,
        descripcion: 'Menor',
        tipo: 'OTRO',
        prioridad: 'BAJA',
        estado: 'PENDIENTE',
        asignadoA: null,
        creadoPor: { id: 'u1', nombre: 'Admin', email: 'a@d.pe' },
        creadoEn: `2029-03-01T0${i}:00:00.000Z`,
        actualizadoEn: `2029-03-01T0${i}:00:00.000Z`,
      })),
      {
        id: 'ord-urg-prog',
        propiedadId: 'prop-01',
        propiedadNombre: 'Propiedad 1',
        titulo: 'Urgente En Progreso',
        descripcion: 'Crítico',
        tipo: 'REPARACION',
        prioridad: 'URGENTE',
        estado: 'EN_PROGRESO',
        asignadoA: null,
        creadoPor: { id: 'u1', nombre: 'Admin', email: 'a@d.pe' },
        creadoEn: '2029-03-04T12:00:00.000Z',
        actualizadoEn: '2029-03-04T12:00:00.000Z',
      },
    ];

    try {
      const snap = await service.getDashboard({ fecha: '2029-03-05', mes: 3, anio: 2029 });
      assert.equal(snap.operativoHoy.reservasEnCurso.total, 1);
      assert.equal(snap.operativoHoy.reservasEnCurso.confirmadas, 1);
      assert.equal(snap.operativoHoy.salidasHoy.total, 1);
      assert.equal(snap.operativoHoy.salidasHoy.completadas, 1);
      assert.equal(snap.graficos.distribucionReservas.estados.COMPLETADA, 2);
      assert.equal(snap.pendientesAtencion.ordenesMantenimientoAbiertas.length, 6);
      assert.equal(snap.pendientesAtencion.ordenesMantenimientoAbiertas[0].id, 'ord-urg-prog');
    } finally {
      (reservationService as any).getReservations = originalGetReservations;
      (maintenanceService as any).getOrders = originalGetOrders;
    }
  });
});
