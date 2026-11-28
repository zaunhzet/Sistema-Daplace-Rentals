import type { FastifyPluginAsync } from 'fastify';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { requireAuth } from '../shared/auth.js';
import { computeGuaranteeBalances } from './guarantees.js';

export type SupportedCurrency = 'PEN' | 'USD';

export interface CurrencySummaryBucket {
  monto: string;
  cantidad: number;
}

export type MultiCurrencyTotals = Record<SupportedCurrency, CurrencySummaryBucket>;

interface MutableCurrencyTotals {
  PEN: { monto: Prisma.Decimal; cantidad: number };
  USD: { monto: Prisma.Decimal; cantidad: number };
}

function createMutableCurrencyTotals(): MutableCurrencyTotals {
  return {
    PEN: { monto: new Prisma.Decimal(0), cantidad: 0 },
    USD: { monto: new Prisma.Decimal(0), cantidad: 0 },
  };
}

function parseSupportedCurrency(rawCurrency: string | null | undefined): SupportedCurrency | null {
  if (typeof rawCurrency !== 'string') return null;
  const normalized = rawCurrency.toUpperCase().trim();
  if (normalized === 'PEN' || normalized === 'USD') {
    return normalized;
  }
  return null;
}

function formatIncompatibleCurrencyLabel(rawCurrency: string | null | undefined): string {
  if (typeof rawCurrency !== 'string') return 'DESCONOCIDA';
  const normalized = rawCurrency.toUpperCase().trim();
  return normalized || 'VACÍA';
}

function addDecimalToCurrency(
  totals: MutableCurrencyTotals,
  currency: SupportedCurrency,
  rawAmount: Prisma.Decimal | number | string | null | undefined,
  countIncrement = 1
): void {
  const amount =
    rawAmount === null || rawAmount === undefined
      ? new Prisma.Decimal(0)
      : new Prisma.Decimal(rawAmount);

  totals[currency].monto = totals[currency].monto.add(amount);
  totals[currency].cantidad += countIncrement;
}

export function serializeCurrencyTotals(totals: MutableCurrencyTotals): MultiCurrencyTotals {
  return {
    PEN: {
      monto: totals.PEN.monto.toFixed(2),
      cantidad: totals.PEN.cantidad,
    },
    USD: {
      monto: totals.USD.monto.toFixed(2),
      cantidad: totals.USD.cantidad,
    },
  };
}

export function createEmptyMultiCurrencyTotals(): MultiCurrencyTotals {
  return serializeCurrencyTotals(createMutableCurrencyTotals());
}

function parseCivilDate(rawFecha?: string): {
  year: number;
  month: number;
  day: number;
  fecha: string;
} | null {
  if (typeof rawFecha !== 'string') return null;
  const fecha = rawFecha.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day, fecha };
}

function parseStrictIntParam(raw: unknown, min: number, max: number): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= min && raw <= max ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
  }
  return null;
}

function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const PENDING_LIST_LIMIT = 6;

export function registerDashboardRoutes(prisma: PrismaClient): FastifyPluginAsync {
  return async (app) => {
    app.get<{
      Querystring: {
        fecha?: string;
        mes?: string | number;
        anio?: string | number;
      };
    }>(
      '/api/dashboard',
      { preHandler: requireAuth(['ADMIN']) },
      async (request, reply) => {
        const now = new Date();
        const defaultFecha = formatDateKey(
          now.getUTCFullYear(),
          now.getUTCMonth() + 1,
          now.getUTCDate()
        );

        const rawFecha = request.query.fecha;
        const parsedFecha =
          rawFecha !== undefined && String(rawFecha).trim() !== ''
            ? parseCivilDate(String(rawFecha))
            : parseCivilDate(defaultFecha);

        if (!parsedFecha) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El parámetro "fecha" debe tener formato válido YYYY-MM-DD.',
              requestId: request.id,
            },
          });
        }

        const rawMes = request.query.mes;
        const mes =
          rawMes !== undefined && String(rawMes).trim() !== ''
            ? parseStrictIntParam(rawMes, 1, 12)
            : parsedFecha.month;

        if (mes === null) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El parámetro "mes" debe ser un número entero entre 1 y 12.',
              requestId: request.id,
            },
          });
        }

        const rawAnio = request.query.anio;
        const anio =
          rawAnio !== undefined && String(rawAnio).trim() !== ''
            ? parseStrictIntParam(rawAnio, 2000, 2100)
            : parsedFecha.year;

        if (anio === null) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El parámetro "anio" debe ser un año entero entre 2000 y 2100.',
              requestId: request.id,
            },
          });
        }

        const targetDate = new Date(
          Date.UTC(parsedFecha.year, parsedFecha.month - 1, parsedFecha.day)
        );
        const nextDate = new Date(
          Date.UTC(parsedFecha.year, parsedFecha.month - 1, parsedFecha.day + 1)
        );

        const startOfMonth = new Date(Date.UTC(anio, mes - 1, 1));
        const nextMonthStart = new Date(Date.UTC(anio, mes, 1));
        const daysInMonth = new Date(Date.UTC(anio, mes, 0)).getUTCDate();

        const [
          propertyGroups,
          todayReservations,
          pendingRequestsCount,
          openOrderGroups,
          periodPayments,
          expenseGroups,
          activeGuarantees,
          reservationStatusGroups,
          pendingReservationsList,
          pendingPaymentsList,
          openOrdersList,
        ] = await Promise.all([
          // 1. Propiedades operativas y en mantenimiento agrupadas
          prisma.propiedad.groupBy({
            by: ['estadoOperativo', 'activa'],
            _count: { _all: true },
          }),

          // 2. Reservas activas que tocan el día operativo (misma regla civil de Agenda diaria)
          prisma.reserva.findMany({
            where: {
              estado: { notIn: ['CANCELADA', 'EXPIRADA'] },
              OR: [
                { ingreso: { gte: targetDate, lt: nextDate } },
                { salida: { gte: targetDate, lt: nextDate } },
                { AND: [{ ingreso: { lt: targetDate } }, { salida: { gte: nextDate } }] },
              ],
            },
            select: {
              id: true,
              ingreso: true,
              salida: true,
              estado: true,
            },
          }),

          // 3. Total de solicitudes pendientes de confirmación
          prisma.reserva.count({
            where: { estado: 'SOLICITADA' },
          }),

          // 4. Órdenes abiertas agrupadas por estado
          prisma.ordenTrabajo.groupBy({
            by: ['estado'],
            where: { estado: { in: ['PENDIENTE', 'EN_PROGRESO'] } },
            _count: { _all: true },
          }),

          // 5. Pagos conciliados y pendientes del período mensual
          prisma.pago.findMany({
            where: {
              fechaPago: { gte: startOfMonth, lt: nextMonthStart },
              estado: { in: ['CONCILIADO', 'PENDIENTE_CONCILIACION'] },
            },
            select: {
              fechaPago: true,
              monto: true,
              moneda: true,
              estado: true,
            },
          }),

          // 6. Gastos del período agrupados por estado y moneda
          prisma.gasto.groupBy({
            by: ['estado', 'moneda'],
            where: {
              periodoMes: mes,
              periodoAnio: anio,
            },
            _sum: { monto: true },
            _count: { _all: true },
          }),

          // 7. Garantías actualmente en custodia (fondos separados de ingresos)
          prisma.garantia.findMany({
            where: {
              estado: { in: ['EN_CUSTODIA', 'PARCIALMENTE_RETENIDA'] },
            },
            select: {
              id: true,
              moneda: true,
              movimientos: {
                select: {
                  tipo: true,
                  monto: true,
                },
              },
            },
          }),

          // 8. Distribución de reservas del período agrupadas por estado
          prisma.reserva.groupBy({
            by: ['estado'],
            where: {
              ingreso: { lt: nextMonthStart },
              salida: { gt: startOfMonth },
            },
            _count: { _all: true },
          }),

          // 9. Listas breves: solicitudes pendientes
          prisma.reserva.findMany({
            where: { estado: 'SOLICITADA' },
            orderBy: [{ ingreso: 'asc' }, { creadaEn: 'asc' }],
            take: PENDING_LIST_LIMIT,
            select: {
              id: true,
              codigo: true,
              propiedadId: true,
              ingreso: true,
              salida: true,
              montoAcordado: true,
              moneda: true,
              venceEn: true,
              propiedad: { select: { nombre: true } },
              huesped: { select: { nombreCompleto: true } },
            },
          }),

          // 10. Listas breves: pagos por conciliar
          prisma.pago.findMany({
            where: { estado: 'PENDIENTE_CONCILIACION' },
            orderBy: [{ fechaPago: 'asc' }, { creadoEn: 'asc' }],
            take: PENDING_LIST_LIMIT,
            select: {
              id: true,
              reservaId: true,
              fechaPago: true,
              concepto: true,
              metodoPago: true,
              monto: true,
              moneda: true,
              referenciaOperacion: true,
              reserva: {
                select: {
                  codigo: true,
                  propiedad: { select: { nombre: true } },
                  huesped: { select: { nombreCompleto: true } },
                },
              },
            },
          }),

          // 11. Listas breves: órdenes abiertas de mantenimiento ordenadas por enum Prisma (prioridad, estado) y desempate estable
          prisma.ordenTrabajo.findMany({
            where: { estado: { in: ['PENDIENTE', 'EN_PROGRESO'] } },
            orderBy: [
              { prioridad: 'desc' },
              { estado: 'desc' },
              { creadoEn: 'asc' },
              { id: 'asc' },
            ],
            take: PENDING_LIST_LIMIT,
            select: {
              id: true,
              propiedadId: true,
              titulo: true,
              tipo: true,
              prioridad: true,
              estado: true,
              creadoEn: true,
              propiedad: { select: { nombre: true } },
            },
          }),
        ]);

        // --- Procesamiento operativo de hoy ---
        let propiedadesOperativas = 0;
        let propiedadesEnMantenimiento = 0;
        for (const group of propertyGroups) {
          if (group.activa && group.estadoOperativo === 'OPERATIVA') {
            propiedadesOperativas += group._count._all;
          }
          if (group.estadoOperativo === 'EN_MANTENIMIENTO') {
            propiedadesEnMantenimiento += group._count._all;
          }
        }

        const reservasEnCurso = { total: 0, confirmadas: 0, solicitadas: 0 };
        const llegadasHoy = { total: 0, confirmadas: 0, solicitadas: 0 };
        const salidasHoy = { total: 0, confirmadas: 0, solicitadas: 0, completadas: 0 };

        for (const r of todayReservations) {
          const ingresoKey = r.ingreso.toISOString().slice(0, 10);
          const salidaKey = r.salida.toISOString().slice(0, 10);

          if (ingresoKey === parsedFecha.fecha) {
            llegadasHoy.total += 1;
            if (r.estado === 'CONFIRMADA') llegadasHoy.confirmadas += 1;
            else if (r.estado === 'SOLICITADA') llegadasHoy.solicitadas += 1;
          }
          if (salidaKey === parsedFecha.fecha) {
            salidasHoy.total += 1;
            if (r.estado === 'CONFIRMADA') salidasHoy.confirmadas += 1;
            else if (r.estado === 'SOLICITADA') salidasHoy.solicitadas += 1;
            else if (r.estado === 'COMPLETADA') salidasHoy.completadas += 1;
          }
          if (
            ingresoKey < parsedFecha.fecha &&
            parsedFecha.fecha < salidaKey &&
            (r.estado === 'CONFIRMADA' || r.estado === 'SOLICITADA')
          ) {
            reservasEnCurso.total += 1;
            if (r.estado === 'CONFIRMADA') reservasEnCurso.confirmadas += 1;
            else reservasEnCurso.solicitadas += 1;
          }
        }

        const ordenesAbiertas = { total: 0, pendientes: 0, enProgreso: 0 };
        for (const og of openOrderGroups) {
          ordenesAbiertas.total += og._count._all;
          if (og.estado === 'PENDIENTE') ordenesAbiertas.pendientes += og._count._all;
          if (og.estado === 'EN_PROGRESO') ordenesAbiertas.enProgreso += og._count._all;
        }

        // --- Procesamiento financiero del período ---
        const incompatibleCurrencies = new Set<string>();
        const pagosConciliadosMut = createMutableCurrencyTotals();
        const pagosPendientesMut = createMutableCurrencyTotals();

        const dailyBuckets = new Map<
          string,
          {
            conciliados: MutableCurrencyTotals;
            pendientes: MutableCurrencyTotals;
            cantidadConciliados: number;
            cantidadPendientes: number;
          }
        >();

        for (let day = 1; day <= daysInMonth; day++) {
          const dayKey = formatDateKey(anio, mes, day);
          dailyBuckets.set(dayKey, {
            conciliados: createMutableCurrencyTotals(),
            pendientes: createMutableCurrencyTotals(),
            cantidadConciliados: 0,
            cantidadPendientes: 0,
          });
        }

        for (const p of periodPayments) {
          const currency = parseSupportedCurrency(p.moneda);
          if (!currency) {
            incompatibleCurrencies.add(formatIncompatibleCurrencyLabel(p.moneda));
            continue;
          }

          const dayKey = p.fechaPago.toISOString().slice(0, 10);
          const bucket = dailyBuckets.get(dayKey);

          if (p.estado === 'CONCILIADO') {
            addDecimalToCurrency(pagosConciliadosMut, currency, p.monto, 1);
            if (bucket) {
              addDecimalToCurrency(bucket.conciliados, currency, p.monto, 1);
              bucket.cantidadConciliados += 1;
            }
          } else if (p.estado === 'PENDIENTE_CONCILIACION') {
            addDecimalToCurrency(pagosPendientesMut, currency, p.monto, 1);
            if (bucket) {
              addDecimalToCurrency(bucket.pendientes, currency, p.monto, 1);
              bucket.cantidadPendientes += 1;
            }
          }
        }

        const evolucionDiariaPagos = Array.from(dailyBuckets.entries()).map(([fechaKey, b], idx) => ({
          fecha: fechaKey,
          dia: idx + 1,
          conciliados: {
            PEN: b.conciliados.PEN.monto.toFixed(2),
            USD: b.conciliados.USD.monto.toFixed(2),
          },
          pendientes: {
            PEN: b.pendientes.PEN.monto.toFixed(2),
            USD: b.pendientes.USD.monto.toFixed(2),
          },
          cantidadConciliados: b.cantidadConciliados,
          cantidadPendientes: b.cantidadPendientes,
        }));

        const gastosRegistradosMut = createMutableCurrencyTotals();
        const gastosAprobadosMut = createMutableCurrencyTotals();
        const gastosAnuladosMut = createMutableCurrencyTotals();

        for (const eg of expenseGroups) {
          const currency = parseSupportedCurrency(eg.moneda);
          if (!currency) {
            incompatibleCurrencies.add(formatIncompatibleCurrencyLabel(eg.moneda));
            continue;
          }

          const amount = eg._sum.monto ?? new Prisma.Decimal(0);
          const count = eg._count._all;
          if (eg.estado === 'REGISTRADO') {
            addDecimalToCurrency(gastosRegistradosMut, currency, amount, count);
          } else if (eg.estado === 'APROBADO') {
            addDecimalToCurrency(gastosAprobadosMut, currency, amount, count);
          } else if (eg.estado === 'ANULADO') {
            addDecimalToCurrency(gastosAnuladosMut, currency, amount, count);
          }
        }

        const garantiasCustodiaMut = createMutableCurrencyTotals();
        for (const gar of activeGuarantees) {
          const currency = parseSupportedCurrency(gar.moneda);
          if (!currency) {
            incompatibleCurrencies.add(formatIncompatibleCurrencyLabel(gar.moneda));
            continue;
          }

          const balances = computeGuaranteeBalances(gar.movimientos);
          if (balances.saldoDisponible.greaterThan(0)) {
            addDecimalToCurrency(garantiasCustodiaMut, currency, balances.saldoDisponible, 1);
          }
        }

        if (incompatibleCurrencies.size > 0) {
          const detectedList = Array.from(incompatibleCurrencies).sort();
          return reply.status(409).send({
            error: {
              code: 'INCOMPATIBLE_CURRENCY_DATA',
              message: `Existe un dato financiero con moneda incompatible (${detectedList.join(', ')}). El dashboard administrativo admite únicamente PEN y USD y no suma monedas distintas ni no soportadas.`,
              detalles: {
                monedasSoportadas: ['PEN', 'USD'],
                monedasIncompatibles: detectedList,
              },
              requestId: request.id,
            },
          });
        }

        // --- Distribución de reservas por estado ---
        const estadosReservas = {
          SOLICITADA: 0,
          CONFIRMADA: 0,
          COMPLETADA: 0,
          CANCELADA: 0,
          EXPIRADA: 0,
        };
        let totalReservasPeriodo = 0;

        for (const rg of reservationStatusGroups) {
          totalReservasPeriodo += rg._count._all;
          if (rg.estado in estadosReservas) {
            estadosReservas[rg.estado as keyof typeof estadosReservas] = rg._count._all;
          }
        }

        // --- Pendientes de atención ya ordenados desde Prisma ---
        const ordenesMantenimientoAbiertas = openOrdersList.map((o) => ({
          id: o.id,
          propiedadId: o.propiedadId,
          propiedadNombre: o.propiedad?.nombre || '',
          titulo: o.titulo,
          tipo: o.tipo,
          prioridad: o.prioridad,
          estado: o.estado,
          creadoEn: o.creadoEn.toISOString(),
        }));

        return {
          data: {
            contexto: {
              fecha: parsedFecha.fecha,
              mes,
              anio,
            },
            operativoHoy: {
              fecha: parsedFecha.fecha,
              propiedadesOperativas,
              propiedadesEnMantenimiento,
              reservasEnCurso,
              llegadasHoy,
              salidasHoy,
              solicitudesPendientes: pendingRequestsCount,
              ordenesAbiertas,
            },
            resumenFinanciero: {
              periodo: { mes, anio },
              pagosConciliados: serializeCurrencyTotals(pagosConciliadosMut),
              pagosPendientes: serializeCurrencyTotals(pagosPendientesMut),
              gastos: {
                registrados: serializeCurrencyTotals(gastosRegistradosMut),
                aprobados: serializeCurrencyTotals(gastosAprobadosMut),
                anulados: serializeCurrencyTotals(gastosAnuladosMut),
              },
              garantiasEnCustodia: {
                esFondoSeparadoDeIngresos: true,
                ...serializeCurrencyTotals(garantiasCustodiaMut),
              },
            },
            graficos: {
              evolucionDiariaPagos,
              distribucionReservas: {
                criterioTemporal:
                  'Reservas cuya estancia [ingreso, salida) se superpone con algún día del mes seleccionado.',
                total: totalReservasPeriodo,
                estados: estadosReservas,
              },
            },
            pendientesAtencion: {
              limitePorLista: PENDING_LIST_LIMIT,
              reservasSolicitadas: pendingReservationsList.map((r) => ({
                id: r.id,
                codigo: r.codigo || undefined,
                propiedadId: r.propiedadId,
                propiedadNombre: r.propiedad?.nombre || '',
                huespedNombre: r.huesped?.nombreCompleto || 'Huésped',
                ingreso: r.ingreso.toISOString().slice(0, 10),
                salida: r.salida.toISOString().slice(0, 10),
                montoAcordado: new Prisma.Decimal(r.montoAcordado).toFixed(2),
                moneda: r.moneda,
                venceEn: r.venceEn ? r.venceEn.toISOString() : null,
              })),
              pagosPorConciliar: pendingPaymentsList.map((p) => ({
                id: p.id,
                reservaId: p.reservaId,
                reservaCodigo: p.reserva?.codigo || undefined,
                propiedadNombre: p.reserva?.propiedad?.nombre || '',
                huespedNombre: p.reserva?.huesped?.nombreCompleto || 'Huésped',
                fechaPago: p.fechaPago.toISOString().slice(0, 10),
                concepto: p.concepto,
                metodoPago: p.metodoPago,
                importe: new Prisma.Decimal(p.monto).toFixed(2),
                moneda: p.moneda,
                referencia: p.referenciaOperacion,
              })),
              ordenesMantenimientoAbiertas,
            },
          },
        };
      }
    );
  };
}
