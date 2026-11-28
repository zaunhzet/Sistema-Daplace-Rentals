import type {
  DashboardDailyPaymentPoint,
  DashboardData,
  DashboardPendingOrder,
  DashboardQueryParams,
  MultiCurrencyTotals,
  SupportedCurrency,
} from '../types';
import { propertyService } from '../../properties/services/propertyService';
import { reservationService } from '../../reservations/services/reservationService';
import { paymentService } from '../../payments/services/paymentService';
import { guaranteeService } from '../../guarantees/services/guaranteeService';
import { expenseService } from '../../expenses/services/expenseService';
import { maintenanceService } from '../../maintenance/services/maintenanceService';
import { formatDateKey, getLocalCalendarDateState } from '../../calendar/services/calendarService';
import { fromCents, toCents } from '../../../shared/money';
import { apiClient } from '../../../shared/api/client';
import { isMockMode } from '../../../shared/api/config';

export interface IDashboardService {
  getDashboard(params?: DashboardQueryParams): Promise<DashboardData>;
}

export interface DashboardLoadHandlers {
  setData: (data: DashboardData) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

export function createDashboardLoadCoordinator(
  fetchDashboard: (params: DashboardQueryParams) => Promise<DashboardData>,
  handlers: DashboardLoadHandlers
) {
  let activeGeneration = 0;

  return {
    async load(params: DashboardQueryParams) {
      const generation = ++activeGeneration;
      handlers.setLoading(true);
      handlers.setError(null);

      try {
        const result = await fetchDashboard(params);
        if (activeGeneration === generation) {
          handlers.setData(result);
          handlers.setError(null);
        }
      } catch (err: unknown) {
        if (activeGeneration === generation) {
          const msg =
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el tablero administrativo.';
          handlers.setError(msg);
        }
      } finally {
        if (activeGeneration === generation) {
          handlers.setLoading(false);
        }
      }
    },
    cancel() {
      activeGeneration++;
      handlers.setLoading(false);
    },
    getActiveGeneration: () => activeGeneration,
  };
}

interface MutableCentsTotals {
  PEN: { cents: number; cantidad: number };
  USD: { cents: number; cantidad: number };
}

function createMutableCentsTotals(): MutableCentsTotals {
  return {
    PEN: { cents: 0, cantidad: 0 },
    USD: { cents: 0, cantidad: 0 },
  };
}

function parseSupportedCurrency(rawCurrency: string | undefined): SupportedCurrency | null {
  if (typeof rawCurrency !== 'string') return null;
  const normalized = rawCurrency.toUpperCase().trim();
  if (normalized === 'PEN' || normalized === 'USD') {
    return normalized;
  }
  return null;
}

function formatIncompatibleCurrencyLabel(rawCurrency: string | undefined): string {
  if (typeof rawCurrency !== 'string') return 'DESCONOCIDA';
  const normalized = rawCurrency.toUpperCase().trim();
  return normalized || 'VACÍA';
}

function addCents(
  totals: MutableCentsTotals,
  currency: SupportedCurrency,
  rawAmount: string | number
): void {
  totals[currency].cents += toCents(rawAmount);
  totals[currency].cantidad += 1;
}

function serializeCentsTotals(totals: MutableCentsTotals): MultiCurrencyTotals {
  return {
    PEN: { monto: fromCents(totals.PEN.cents), cantidad: totals.PEN.cantidad },
    USD: { monto: fromCents(totals.USD.cents), cantidad: totals.USD.cantidad },
  };
}

const PRIORITY_RANK: Record<string, number> = {
  URGENTE: 0,
  ALTA: 1,
  MEDIA: 2,
  BAJA: 3,
};

const ORDER_STATUS_RANK: Record<string, number> = {
  EN_PROGRESO: 0,
  PENDIENTE: 1,
};

const PENDING_LIST_LIMIT = 6;

export class MockDashboardService implements IDashboardService {
  public async getDashboard(params?: DashboardQueryParams): Promise<DashboardData> {
    const localNow = getLocalCalendarDateState();
    const fecha = params?.fecha || localNow.selectedDate;
    const mes = params?.mes ?? Number(fecha.split('-')[1]);
    const anio = params?.anio ?? Number(fecha.split('-')[0]);

    const [properties, reservations, payments, guarantees, expenses, orders] = await Promise.all([
      propertyService.getProperties(),
      reservationService.getReservations(),
      paymentService.getPayments(),
      guaranteeService.getGuarantees(),
      expenseService.getExpenses({ mes, anio }),
      maintenanceService.getOrders(),
    ]);

    const propiedadesOperativas = properties.filter(
      (p) => p.activa && p.estadoOperativo === 'OPERATIVA'
    ).length;
    const propiedadesEnMantenimiento = properties.filter(
      (p) => p.estadoOperativo === 'EN_MANTENIMIENTO'
    ).length;

    const reservasEnCurso = { total: 0, confirmadas: 0, solicitadas: 0 };
    const llegadasHoy = { total: 0, confirmadas: 0, solicitadas: 0 };
    const salidasHoy = { total: 0, confirmadas: 0, solicitadas: 0, completadas: 0 };

    const monthStartStr = formatDateKey(anio, mes, 1);
    const daysInMonth = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    const nextMonthDate = new Date(Date.UTC(anio, mes, 1));
    const nextMonthStartStr = formatDateKey(
      nextMonthDate.getUTCFullYear(),
      nextMonthDate.getUTCMonth() + 1,
      1
    );

    const estadosDistribucion = {
      SOLICITADA: 0,
      CONFIRMADA: 0,
      COMPLETADA: 0,
      CANCELADA: 0,
      EXPIRADA: 0,
    };
    let totalDistribucion = 0;

    for (const r of reservations) {
      if (!['CANCELADA', 'EXPIRADA'].includes(r.estado)) {
        if (r.ingreso === fecha) {
          llegadasHoy.total += 1;
          if (r.estado === 'CONFIRMADA') llegadasHoy.confirmadas += 1;
          else if (r.estado === 'SOLICITADA') llegadasHoy.solicitadas += 1;
        }
        if (r.salida === fecha) {
          salidasHoy.total += 1;
          if (r.estado === 'CONFIRMADA') salidasHoy.confirmadas += 1;
          else if (r.estado === 'SOLICITADA') salidasHoy.solicitadas += 1;
          else if (r.estado === 'COMPLETADA') salidasHoy.completadas += 1;
        }
        if (
          r.ingreso < fecha &&
          fecha < r.salida &&
          (r.estado === 'CONFIRMADA' || r.estado === 'SOLICITADA')
        ) {
          reservasEnCurso.total += 1;
          if (r.estado === 'CONFIRMADA') reservasEnCurso.confirmadas += 1;
          else reservasEnCurso.solicitadas += 1;
        }
      }

      if (r.ingreso < nextMonthStartStr && r.salida > monthStartStr) {
        totalDistribucion += 1;
        if (r.estado in estadosDistribucion) {
          estadosDistribucion[r.estado as keyof typeof estadosDistribucion] += 1;
        }
      }
    }

    const pendingReservationsAll = reservations
      .filter((r) => r.estado === 'SOLICITADA')
      .sort((a, b) => a.ingreso.localeCompare(b.ingreso) || a.creadaEn.localeCompare(b.creadaEn));

    const openOrdersAll = orders.filter(
      (o) => o.estado === 'PENDIENTE' || o.estado === 'EN_PROGRESO'
    );
    const ordenesAbiertas = {
      total: openOrdersAll.length,
      pendientes: openOrdersAll.filter((o) => o.estado === 'PENDIENTE').length,
      enProgreso: openOrdersAll.filter((o) => o.estado === 'EN_PROGRESO').length,
    };

    const incompatibleCurrencies = new Set<string>();
    const pagosConciliadosMut = createMutableCentsTotals();
    const pagosPendientesMut = createMutableCentsTotals();
    const dailyMap = new Map<
      string,
      {
        conciliados: MutableCentsTotals;
        pendientes: MutableCentsTotals;
        cantidadConciliados: number;
        cantidadPendientes: number;
      }
    >();

    for (let day = 1; day <= daysInMonth; day++) {
      dailyMap.set(formatDateKey(anio, mes, day), {
        conciliados: createMutableCentsTotals(),
        pendientes: createMutableCentsTotals(),
        cantidadConciliados: 0,
        cantidadPendientes: 0,
      });
    }

    for (const p of payments) {
      if (p.fechaPago < monthStartStr || p.fechaPago >= nextMonthStartStr) continue;
      if (p.estado !== 'CONCILIADO' && p.estado !== 'PENDIENTE_CONCILIACION') continue;

      const currency = parseSupportedCurrency(p.moneda);
      if (!currency) {
        incompatibleCurrencies.add(formatIncompatibleCurrencyLabel(p.moneda));
        continue;
      }

      const bucket = dailyMap.get(p.fechaPago);
      if (p.estado === 'CONCILIADO') {
        addCents(pagosConciliadosMut, currency, p.importe);
        if (bucket) {
          addCents(bucket.conciliados, currency, p.importe);
          bucket.cantidadConciliados += 1;
        }
      } else if (p.estado === 'PENDIENTE_CONCILIACION') {
        addCents(pagosPendientesMut, currency, p.importe);
        if (bucket) {
          addCents(bucket.pendientes, currency, p.importe);
          bucket.cantidadPendientes += 1;
        }
      }
    }

    const evolucionDiariaPagos: DashboardDailyPaymentPoint[] = Array.from(dailyMap.entries()).map(
      ([dayKey, bucket], index) => ({
        fecha: dayKey,
        dia: index + 1,
        conciliados: {
          PEN: fromCents(bucket.conciliados.PEN.cents),
          USD: fromCents(bucket.conciliados.USD.cents),
        },
        pendientes: {
          PEN: fromCents(bucket.pendientes.PEN.cents),
          USD: fromCents(bucket.pendientes.USD.cents),
        },
        cantidadConciliados: bucket.cantidadConciliados,
        cantidadPendientes: bucket.cantidadPendientes,
      })
    );

    const gastosRegistradosMut = createMutableCentsTotals();
    const gastosAprobadosMut = createMutableCentsTotals();
    const gastosAnuladosMut = createMutableCentsTotals();

    for (const g of expenses) {
      const currency = parseSupportedCurrency(g.moneda);
      if (!currency) {
        incompatibleCurrencies.add(formatIncompatibleCurrencyLabel(g.moneda));
        continue;
      }

      if (g.estado === 'REGISTRADO') addCents(gastosRegistradosMut, currency, g.monto);
      else if (g.estado === 'APROBADO') addCents(gastosAprobadosMut, currency, g.monto);
      else if (g.estado === 'ANULADO') addCents(gastosAnuladosMut, currency, g.monto);
    }

    const garantiasCustodiaMut = createMutableCentsTotals();
    for (const gar of guarantees) {
      if (
        (gar.estado === 'EN_CUSTODIA' || gar.estado === 'PARCIALMENTE_RETENIDA') &&
        toCents(gar.saldoDisponible) > 0
      ) {
        const currency = parseSupportedCurrency(gar.moneda);
        if (!currency) {
          incompatibleCurrencies.add(formatIncompatibleCurrencyLabel(gar.moneda));
          continue;
        }
        addCents(garantiasCustodiaMut, currency, gar.saldoDisponible);
      }
    }

    if (incompatibleCurrencies.size > 0) {
      throw new Error(
        `Existe un dato financiero con moneda incompatible (${Array.from(incompatibleCurrencies)
          .sort()
          .join(', ')}). El dashboard administrativo admite únicamente PEN y USD.`
      );
    }

    const reservationCodeMap = new Map(reservations.map((r) => [r.id, r.codigo]));

    const pagosPorConciliar = payments
      .filter((p) => p.estado === 'PENDIENTE_CONCILIACION')
      .sort((a, b) => a.fechaPago.localeCompare(b.fechaPago) || a.registradoEn.localeCompare(b.registradoEn))
      .slice(0, PENDING_LIST_LIMIT)
      .map((p) => ({
        id: p.id,
        reservaId: p.reservaId,
        reservaCodigo: reservationCodeMap.get(p.reservaId),
        propiedadNombre: p.propiedadNombre,
        huespedNombre: p.huespedNombre,
        fechaPago: p.fechaPago,
        concepto: p.concepto,
        metodoPago: p.metodoPago,
        importe: fromCents(toCents(p.importe)),
        moneda: p.moneda,
        referencia: p.referencia,
      }));

    const ordenesMantenimientoAbiertas: DashboardPendingOrder[] = [...openOrdersAll]
      .sort(
        (a, b) =>
          (PRIORITY_RANK[a.prioridad] ?? 99) - (PRIORITY_RANK[b.prioridad] ?? 99) ||
          (ORDER_STATUS_RANK[a.estado] ?? 99) - (ORDER_STATUS_RANK[b.estado] ?? 99) ||
          a.creadoEn.localeCompare(b.creadoEn) ||
          a.id.localeCompare(b.id)
      )
      .slice(0, PENDING_LIST_LIMIT)
      .map((o) => ({
        id: o.id,
        propiedadId: o.propiedadId,
        propiedadNombre: o.propiedadNombre,
        titulo: o.titulo,
        tipo: o.tipo,
        prioridad: o.prioridad,
        estado: o.estado as DashboardPendingOrder['estado'],
        creadoEn: o.creadoEn,
      }));

    return {
      contexto: { fecha, mes, anio },
      operativoHoy: {
        fecha,
        propiedadesOperativas,
        propiedadesEnMantenimiento,
        reservasEnCurso,
        llegadasHoy,
        salidasHoy,
        solicitudesPendientes: pendingReservationsAll.length,
        ordenesAbiertas,
      },
      resumenFinanciero: {
        periodo: { mes, anio },
        pagosConciliados: serializeCentsTotals(pagosConciliadosMut),
        pagosPendientes: serializeCentsTotals(pagosPendientesMut),
        gastos: {
          registrados: serializeCentsTotals(gastosRegistradosMut),
          aprobados: serializeCentsTotals(gastosAprobadosMut),
          anulados: serializeCentsTotals(gastosAnuladosMut),
        },
        garantiasEnCustodia: {
          esFondoSeparadoDeIngresos: true,
          ...serializeCentsTotals(garantiasCustodiaMut),
        },
      },
      graficos: {
        evolucionDiariaPagos,
        distribucionReservas: {
          criterioTemporal:
            'Reservas cuya estancia [ingreso, salida) se superpone con algún día del mes seleccionado.',
          total: totalDistribucion,
          estados: estadosDistribucion,
        },
      },
      pendientesAtencion: {
        limitePorLista: PENDING_LIST_LIMIT,
        reservasSolicitadas: pendingReservationsAll.slice(0, PENDING_LIST_LIMIT).map((r) => ({
          id: r.id,
          codigo: r.codigo,
          propiedadId: r.propiedadId,
          propiedadNombre: r.propiedadNombre,
          huespedNombre: r.huespedNombre,
          ingreso: r.ingreso,
          salida: r.salida,
          montoAcordado: fromCents(toCents(r.montoAcordado)),
          moneda: r.moneda,
          venceEn: r.venceEn ?? null,
        })),
        pagosPorConciliar,
        ordenesMantenimientoAbiertas,
      },
    };
  }
}

export class ApiDashboardService implements IDashboardService {
  public async getDashboard(params?: DashboardQueryParams): Promise<DashboardData> {
    const query = new URLSearchParams();
    if (params?.fecha) query.set('fecha', params.fecha);
    if (params?.mes !== undefined) query.set('mes', String(params.mes));
    if (params?.anio !== undefined) query.set('anio', String(params.anio));

    const qs = query.toString();
    const res = await apiClient<{ data: DashboardData }>(
      qs ? `/api/dashboard?${qs}` : '/api/dashboard'
    );
    return res.data;
  }
}

export const dashboardService: IDashboardService = isMockMode()
  ? new MockDashboardService()
  : new ApiDashboardService();
