import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BedDouble,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { DashboardData, MultiCurrencyTotals } from '../types';
import { createDashboardLoadCoordinator, dashboardService } from '../services/dashboardService';
import { DashboardCharts } from '../components/DashboardCharts';
import { getLocalCalendarDateState, getMonthName } from '../../calendar/services/calendarService';
import { formatMoney, toCents } from '../../../shared/money';
import { formatDisplayDate } from '../../../shared/utils/stayFormatters';

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, idx) => ({
  value: idx + 1,
  label: getMonthName(idx + 1),
}));

const ORDER_PRIORITY_STYLES: Record<string, string> = {
  URGENTE: 'bg-rose-100 text-rose-800 border-rose-200',
  ALTA: 'bg-orange-100 text-orange-800 border-orange-200',
  MEDIA: 'bg-stone-100 text-stone-700 border-stone-200',
  BAJA: 'bg-stone-50 text-stone-500 border-stone-200',
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROGRESO: 'En progreso',
};

const PAYMENT_CONCEPT_LABELS: Record<string, string> = {
  ADELANTO: 'Adelanto',
  SALDO: 'Saldo',
  PAGO_TOTAL: 'Pago total',
  PENALIDAD: 'Penalidad',
  OTRO: 'Otro',
};

function CurrencyLines({
  totals,
  emptyHint = 'Sin movimientos en el período',
}: {
  totals: MultiCurrencyTotals;
  emptyHint?: string;
}) {
  const hasPen = toCents(totals.PEN.monto) > 0 || totals.PEN.cantidad > 0;
  const hasUsd = toCents(totals.USD.monto) > 0 || totals.USD.cantidad > 0;

  if (!hasPen && !hasUsd) {
    return (
      <div className="space-y-0.5">
        <p className="text-lg font-bold font-mono text-stone-900">{formatMoney('0.00', 'PEN')}</p>
        <p className="text-[11px] text-stone-500">{emptyHint}</p>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-lg font-bold font-mono text-stone-900">
          {formatMoney(totals.PEN.monto, 'PEN')}
        </span>
        <span className="text-[11px] text-stone-500">
          PEN · {totals.PEN.cantidad} reg.
        </span>
      </div>
      {hasUsd && (
        <div className="flex items-baseline justify-between gap-2 border-t border-stone-100 pt-1">
          <span className="text-base font-bold font-mono text-stone-800">
            {formatMoney(totals.USD.monto, 'USD')}
          </span>
          <span className="text-[11px] text-stone-500">
            USD · {totals.USD.cantidad} reg.
          </span>
        </div>
      )}
    </div>
  );
}

export const DashboardPage: React.FC = () => {
  const initialLocalState = getLocalCalendarDateState();
  const [selectedMes, setSelectedMes] = useState<number>(initialLocalState.month);
  const [selectedAnio, setSelectedAnio] = useState<number>(initialLocalState.year);
  const [fechaHoy] = useState<string>(initialLocalState.selectedDate);

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const coordinatorRef = useRef<ReturnType<typeof createDashboardLoadCoordinator> | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = createDashboardLoadCoordinator(
      (params) => dashboardService.getDashboard(params),
      {
        setData: (nextData) => setData(nextData),
        setLoading: (nextLoading) => setLoading(nextLoading),
        setError: (nextError) => setError(nextError),
      }
    );
  }

  useEffect(() => {
    void coordinatorRef.current?.load({
      fecha: fechaHoy,
      mes: selectedMes,
      anio: selectedAnio,
    });

    return () => {
      coordinatorRef.current?.cancel();
    };
  }, [fechaHoy, selectedMes, selectedAnio]);

  const handleRetry = () => {
    void coordinatorRef.current?.load({
      fecha: fechaHoy,
      mes: selectedMes,
      anio: selectedAnio,
    });
  };

  const handleResetCurrentMonth = () => {
    const nowState = getLocalCalendarDateState();
    setSelectedMes(nowState.month);
    setSelectedAnio(nowState.year);
  };

  const yearOptions = Array.from({ length: 5 }, (_, idx) => initialLocalState.year - 2 + idx);
  const mesLabel = getMonthName(selectedMes);

  return (
    <div className="w-full space-y-6">
      {/* Encabezado y selector de período */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-stone-900">
            Dashboard Operativo y Financiero
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
            Estado operativo del {formatDisplayDate(fechaHoy)} y flujo financiero de{' '}
            <strong>
              {mesLabel} {selectedAnio}
            </strong>{' '}
            con datos reales persistidos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white p-1.5 shadow-2xs">
            <label htmlFor="dashboard-mes-select" className="sr-only">
              Mes del período financiero
            </label>
            <select
              id="dashboard-mes-select"
              value={selectedMes}
              onChange={(e) => setSelectedMes(Number(e.target.value))}
              className="rounded-lg bg-stone-50 px-2.5 py-1 text-xs font-semibold text-stone-800 focus:outline-hidden cursor-pointer"
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <label htmlFor="dashboard-anio-select" className="sr-only">
              Año del período financiero
            </label>
            <select
              id="dashboard-anio-select"
              value={selectedAnio}
              onChange={(e) => setSelectedAnio(Number(e.target.value))}
              className="rounded-lg bg-stone-50 px-2.5 py-1 text-xs font-semibold text-stone-800 focus:outline-hidden cursor-pointer"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleResetCurrentMonth}
            className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 transition-colors cursor-pointer"
          >
            Mes actual
          </button>

          <button
            type="button"
            onClick={handleRetry}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#162A2C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#183b32] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div
          role="status"
          className="rounded-2xl border border-stone-200 bg-white p-14 text-center shadow-2xs"
        >
          <div className="inline-flex items-center gap-2 text-sm font-medium text-stone-600">
            <Loader2 size={18} className="animate-spin text-[#162A2C]" aria-hidden="true" />
            <span>Cargando indicadores operativos y financieros...</span>
          </div>
        </div>
      ) : error && !data ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center shadow-2xs space-y-3">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-rose-900">
            <AlertCircle size={18} className="shrink-0 text-rose-700" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <div>
            <button
              type="button"
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              <RefreshCw size={14} aria-hidden="true" />
              Reintentar
            </button>
          </div>
        </div>
      ) : data ? (
        <>
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0 text-rose-700" aria-hidden="true" />
                <span>No se pudo actualizar el período seleccionado: {error}</span>
              </div>
              <button
                type="button"
                onClick={handleRetry}
                className="font-semibold underline cursor-pointer"
              >
                Reintentar
              </button>
            </div>
          )}

          {/* 1. Resumen operativo de hoy */}
          <section className="space-y-3" aria-label="Resumen operativo de hoy">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold uppercase tracking-wider text-stone-600">
                1. Resumen operativo de hoy ({formatDisplayDate(data.operativoHoy.fecha)})
              </h2>
              <Link
                to="/agenda"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#183b32] hover:underline"
              >
                <span>Ir a Agenda diaria</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {/* Propiedades operativas */}
              <Link
                to="/propiedades"
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs hover:border-stone-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    Propiedades operativas
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-emerald-100 text-emerald-800">
                    <Building2 size={16} aria-hidden="true" />
                  </span>
                </div>
                <p className="mt-2 text-2xl font-bold text-stone-900">
                  {data.operativoHoy.propiedadesOperativas}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Activas y habilitadas para alojamiento
                </p>
              </Link>

              {/* Reservas en curso */}
              <Link
                to="/agenda"
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs hover:border-stone-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">Reservas en curso</span>
                  <span className="grid size-8 place-items-center rounded-lg bg-teal-100 text-teal-800">
                    <BedDouble size={16} aria-hidden="true" />
                  </span>
                </div>
                <p className="mt-2 text-2xl font-bold text-stone-900">
                  {data.operativoHoy.reservasEnCurso.total}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-semibold text-emerald-800">
                    {data.operativoHoy.reservasEnCurso.confirmadas} confirmadas
                  </span>
                  <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 font-semibold text-amber-800">
                    {data.operativoHoy.reservasEnCurso.solicitadas} solicitadas
                  </span>
                </div>
              </Link>

              {/* Llegadas y salidas del día */}
              <Link
                to="/agenda"
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs hover:border-stone-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    Movimientos del día
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-stone-100 text-stone-700">
                    <CalendarClock size={16} aria-hidden="true" />
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center gap-1 text-xs text-stone-500">
                      <ArrowDownLeft size={13} className="text-emerald-700" aria-hidden="true" />
                      <span>Llegadas</span>
                    </div>
                    <p className="text-xl font-bold text-stone-900">
                      {data.operativoHoy.llegadasHoy.total}
                    </p>
                    <p className="text-[11px] text-stone-500">
                      {data.operativoHoy.llegadasHoy.confirmadas} conf. ·{' '}
                      {data.operativoHoy.llegadasHoy.solicitadas} solic.
                    </p>
                  </div>
                  <div className="border-l border-stone-100 pl-3">
                    <div className="flex items-center gap-1 text-xs text-stone-500">
                      <ArrowUpRight size={13} className="text-amber-700" aria-hidden="true" />
                      <span>Salidas</span>
                    </div>
                    <p className="text-xl font-bold text-stone-900">
                      {data.operativoHoy.salidasHoy.total}
                    </p>
                    <p className="text-[11px] text-stone-500">
                      {data.operativoHoy.salidasHoy.confirmadas} conf. ·{' '}
                      {data.operativoHoy.salidasHoy.completadas} comp.
                    </p>
                  </div>
                </div>
              </Link>

              {/* Solicitudes pendientes de confirmación */}
              <Link
                to="/reservas"
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs hover:border-stone-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    Solicitudes pendientes
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-amber-100 text-amber-800">
                    <Clock size={16} aria-hidden="true" />
                  </span>
                </div>
                <p className="mt-2 text-2xl font-bold text-stone-900">
                  {data.operativoHoy.solicitudesPendientes}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Reservas en estado SOLICITADA por confirmar
                </p>
              </Link>

              {/* Propiedades en mantenimiento */}
              <Link
                to="/mantenimiento"
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs hover:border-stone-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    Propiedades en mantenimiento
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-orange-100 text-orange-800">
                    <Wrench size={16} aria-hidden="true" />
                  </span>
                </div>
                <p className="mt-2 text-2xl font-bold text-stone-900">
                  {data.operativoHoy.propiedadesEnMantenimiento}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Estado operativo EN_MANTENIMIENTO
                </p>
              </Link>

              {/* Órdenes de trabajo abiertas */}
              <Link
                to="/mantenimiento"
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs hover:border-stone-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    Órdenes de trabajo abiertas
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-rose-100 text-rose-800">
                    <Wrench size={16} aria-hidden="true" />
                  </span>
                </div>
                <p className="mt-2 text-2xl font-bold text-stone-900">
                  {data.operativoHoy.ordenesAbiertas.total}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  {data.operativoHoy.ordenesAbiertas.pendientes} pendientes ·{' '}
                  {data.operativoHoy.ordenesAbiertas.enProgreso} en progreso
                </p>
              </Link>
            </div>
          </section>

          {/* 2. Resumen financiero */}
          <section className="space-y-3" aria-label="Resumen financiero del período">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-sm font-bold uppercase tracking-wider text-stone-600">
                2. Resumen financiero ({getMonthName(data.resumenFinanciero.periodo.mes)}{' '}
                {data.resumenFinanciero.periodo.anio})
              </h2>
              <span className="text-[11px] text-stone-500">
                Monedas PEN y USD desglosadas por separado · Los pagos son abonos cobrados (no utilidad de DaPlace).
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {/* Pagos conciliados */}
              <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">Pagos conciliados</span>
                  <span className="grid size-8 place-items-center rounded-lg bg-emerald-100 text-emerald-800">
                    <CheckCircle2 size={16} aria-hidden="true" />
                  </span>
                </div>
                <CurrencyLines
                  totals={data.resumenFinanciero.pagosConciliados}
                  emptyHint="Sin pagos conciliados en el mes"
                />
                <p className="text-[11px] text-stone-500">
                  Únicamente abonos con estado CONCILIADO
                </p>
              </div>

              {/* Pagos pendientes */}
              <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    Pagos pendientes de conciliación
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-amber-100 text-amber-800">
                    <Wallet size={16} aria-hidden="true" />
                  </span>
                </div>
                <CurrencyLines
                  totals={data.resumenFinanciero.pagosPendientes}
                  emptyHint="Sin pagos pendientes en el mes"
                />
                <p className="text-[11px] text-amber-800">
                  Pendientes de validación bancaria (no computables)
                </p>
              </div>

              {/* Gastos del período */}
              <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    Gastos registrados del período
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-stone-100 text-stone-700">
                    <Receipt size={16} aria-hidden="true" />
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-emerald-800 font-semibold">Aprobados:</span>
                    <span className="font-mono font-bold text-stone-900">
                      {formatMoney(data.resumenFinanciero.gastos.aprobados.PEN.monto, 'PEN')}
                      {toCents(data.resumenFinanciero.gastos.aprobados.USD.monto) > 0 &&
                        ` / ${formatMoney(data.resumenFinanciero.gastos.aprobados.USD.monto, 'USD')}`}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-amber-800 font-semibold">Registrados:</span>
                    <span className="font-mono font-semibold text-stone-800">
                      {formatMoney(data.resumenFinanciero.gastos.registrados.PEN.monto, 'PEN')}
                      {toCents(data.resumenFinanciero.gastos.registrados.USD.monto) > 0 &&
                        ` / ${formatMoney(data.resumenFinanciero.gastos.registrados.USD.monto, 'USD')}`}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-stone-100 pt-1">
                    <span className="text-stone-500">Anulados:</span>
                    <span className="font-mono text-stone-500">
                      {formatMoney(data.resumenFinanciero.gastos.anulados.PEN.monto, 'PEN')} (
                      {data.resumenFinanciero.gastos.anulados.PEN.cantidad +
                        data.resumenFinanciero.gastos.anulados.USD.cantidad}
                      )
                    </span>
                  </div>
                </div>
              </div>

              {/* Garantías actualmente en custodia */}
              <div className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-teal-900">
                    Garantías en custodia
                  </span>
                  <span className="grid size-8 place-items-center rounded-lg bg-teal-100 text-teal-800">
                    <ShieldCheck size={16} aria-hidden="true" />
                  </span>
                </div>
                <CurrencyLines
                  totals={{
                    PEN: data.resumenFinanciero.garantiasEnCustodia.PEN,
                    USD: data.resumenFinanciero.garantiasEnCustodia.USD,
                  }}
                  emptyHint="Sin saldo disponible en custodia"
                />
                <p className="text-[11px] font-semibold text-teal-900">
                  Fondos separados de los ingresos (depósitos reembolsables)
                </p>
              </div>
            </div>
          </section>

          {/* 3. Gráficos */}
          <DashboardCharts
            graficos={data.graficos}
            mesLabel={getMonthName(data.resumenFinanciero.periodo.mes)}
            anio={data.resumenFinanciero.periodo.anio}
          />

          {/* 4. Pendientes de atención */}
          <section className="space-y-3" aria-label="Pendientes de atención">
            <h2 className="text-sm font-bold uppercase tracking-wider text-stone-600">
              4. Pendientes de atención
            </h2>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Lista 1: Reservas solicitadas */}
              <div className="rounded-2xl border border-stone-200 bg-white shadow-2xs overflow-hidden flex flex-col">
                <div className="flex items-center justify-between border-b border-stone-200/80 bg-stone-50/70 px-4 py-3">
                  <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                    Solicitudes por confirmar
                  </h3>
                  <Link
                    to="/reservas"
                    className="text-xs font-semibold text-[#183b32] hover:underline"
                  >
                    Ver módulo
                  </Link>
                </div>

                {data.pendientesAtencion.reservasSolicitadas.length === 0 ? (
                  <p className="p-6 text-center text-xs text-stone-500">
                    No hay reservas solicitadas pendientes.
                  </p>
                ) : (
                  <ul className="divide-y divide-stone-100 flex-1">
                    {data.pendientesAtencion.reservasSolicitadas.map((res) => (
                      <li key={res.id} className="px-4 py-3 hover:bg-stone-50 transition-colors">
                        <Link to="/reservas" className="block space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-stone-900 truncate">
                              {res.propiedadNombre}
                            </span>
                            <span className="font-mono font-bold text-stone-800 shrink-0">
                              {formatMoney(res.montoAcordado, res.moneda)}
                            </span>
                          </div>
                          <p className="text-xs text-stone-600 truncate">{res.huespedNombre}</p>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500">
                            <span>
                              {formatDisplayDate(res.ingreso)} → {formatDisplayDate(res.salida)}
                            </span>
                            <span className="font-mono">{res.codigo || res.id.slice(0, 8)}</span>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Lista 2: Pagos por conciliar */}
              <div className="rounded-2xl border border-stone-200 bg-white shadow-2xs overflow-hidden flex flex-col">
                <div className="flex items-center justify-between border-b border-stone-200/80 bg-stone-50/70 px-4 py-3">
                  <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                    Pagos por conciliar
                  </h3>
                  <Link
                    to="/pagos"
                    className="text-xs font-semibold text-[#183b32] hover:underline"
                  >
                    Ver módulo
                  </Link>
                </div>

                {data.pendientesAtencion.pagosPorConciliar.length === 0 ? (
                  <p className="p-6 text-center text-xs text-stone-500">
                    No hay pagos pendientes de conciliación.
                  </p>
                ) : (
                  <ul className="divide-y divide-stone-100 flex-1">
                    {data.pendientesAtencion.pagosPorConciliar.map((pay) => (
                      <li key={pay.id} className="px-4 py-3 hover:bg-stone-50 transition-colors">
                        <Link
                          to={`/pagos?${new URLSearchParams({ reservaId: pay.reservaId }).toString()}`}
                          className="block space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-stone-900 truncate">
                              {pay.propiedadNombre}
                            </span>
                            <span className="font-mono font-bold text-amber-800 shrink-0">
                              {formatMoney(pay.importe, pay.moneda)}
                            </span>
                          </div>
                          <p className="text-xs text-stone-600 truncate">
                            {pay.huespedNombre} · {PAYMENT_CONCEPT_LABELS[pay.concepto] || pay.concepto}
                          </p>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500">
                            <span>{formatDisplayDate(pay.fechaPago)}</span>
                            <span className="font-mono truncate">
                              Ref: {pay.referencia}
                            </span>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Lista 3: Órdenes de mantenimiento abiertas */}
              <div className="rounded-2xl border border-stone-200 bg-white shadow-2xs overflow-hidden flex flex-col">
                <div className="flex items-center justify-between border-b border-stone-200/80 bg-stone-50/70 px-4 py-3">
                  <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                    Órdenes de mantenimiento
                  </h3>
                  <Link
                    to="/mantenimiento"
                    className="text-xs font-semibold text-[#183b32] hover:underline"
                  >
                    Ver módulo
                  </Link>
                </div>

                {data.pendientesAtencion.ordenesMantenimientoAbiertas.length === 0 ? (
                  <p className="p-6 text-center text-xs text-stone-500">
                    No hay órdenes de trabajo abiertas.
                  </p>
                ) : (
                  <ul className="divide-y divide-stone-100 flex-1">
                    {data.pendientesAtencion.ordenesMantenimientoAbiertas.map((order) => (
                      <li key={order.id} className="px-4 py-3 hover:bg-stone-50 transition-colors">
                        <Link
                          to={`/mantenimiento?${new URLSearchParams({ ordenId: order.id }).toString()}`}
                          className="block space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-stone-900 line-clamp-1">
                              {order.titulo}
                            </span>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                ORDER_PRIORITY_STYLES[order.prioridad] || ORDER_PRIORITY_STYLES.MEDIA
                              }`}
                            >
                              {order.prioridad}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500">
                            <span className="truncate">{order.propiedadNombre}</span>
                            <span className="font-semibold text-stone-700 shrink-0">
                              {ORDER_STATUS_LABELS[order.estado] || order.estado}
                            </span>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
};
