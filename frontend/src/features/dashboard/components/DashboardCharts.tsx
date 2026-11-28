import React, { useMemo, useState } from 'react';
import { BarChart3, PieChart } from 'lucide-react';
import type { DashboardData, SupportedCurrency } from '../types';
import { formatMoney, toCents } from '../../../shared/money';

interface DashboardChartsProps {
  graficos: DashboardData['graficos'];
  mesLabel: string;
  anio: number;
}

const RESERVATION_STATE_META: Array<{
  key: keyof DashboardData['graficos']['distribucionReservas']['estados'];
  label: string;
  barClass: string;
  badgeClass: string;
}> = [
  {
    key: 'CONFIRMADA',
    label: 'Confirmadas',
    barClass: 'bg-emerald-600',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  {
    key: 'SOLICITADA',
    label: 'Solicitadas (pendientes)',
    barClass: 'bg-amber-500',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    key: 'COMPLETADA',
    label: 'Completadas',
    barClass: 'bg-blue-600',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  {
    key: 'CANCELADA',
    label: 'Canceladas',
    barClass: 'bg-stone-400',
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
  },
  {
    key: 'EXPIRADA',
    label: 'Expiradas',
    barClass: 'bg-rose-500',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
];

export const DashboardCharts: React.FC<DashboardChartsProps> = ({
  graficos,
  mesLabel,
  anio,
}) => {
  const { evolucionDiariaPagos, distribucionReservas } = graficos;

  const hasPenActivity = useMemo(
    () =>
      evolucionDiariaPagos.some(
        (d) => toCents(d.conciliados.PEN) > 0 || toCents(d.pendientes.PEN) > 0
      ),
    [evolucionDiariaPagos]
  );

  const hasUsdActivity = useMemo(
    () =>
      evolucionDiariaPagos.some(
        (d) => toCents(d.conciliados.USD) > 0 || toCents(d.pendientes.USD) > 0
      ),
    [evolucionDiariaPagos]
  );

  const [selectedCurrency, setSelectedCurrency] = useState<SupportedCurrency>(() =>
    !hasPenActivity && hasUsdActivity ? 'USD' : 'PEN'
  );

  const activeCurrency: SupportedCurrency =
    selectedCurrency === 'USD' && !hasUsdActivity && hasPenActivity
      ? 'PEN'
      : selectedCurrency === 'PEN' && !hasPenActivity && hasUsdActivity
        ? 'USD'
        : selectedCurrency;

  const chartStats = useMemo(() => {
    let maxCents = 0;
    let totalConciliadoCents = 0;
    let totalPendienteCents = 0;

    for (const point of evolucionDiariaPagos) {
      const cCents = toCents(point.conciliados[activeCurrency]);
      const pCents = toCents(point.pendientes[activeCurrency]);
      totalConciliadoCents += cCents;
      totalPendienteCents += pCents;
      if (cCents > maxCents) maxCents = cCents;
      if (pCents > maxCents) maxCents = pCents;
    }

    return {
      maxCents,
      totalConciliadoCents,
      totalPendienteCents,
      hasData: totalConciliadoCents > 0 || totalPendienteCents > 0,
    };
  }, [evolucionDiariaPagos, activeCurrency]);

  const svgWidth = 640;
  const svgHeight = 200;
  const paddingLeft = 10;
  const paddingRight = 10;
  const paddingTop = 14;
  const paddingBottom = 26;
  const plotWidth = svgWidth - paddingLeft - paddingRight;
  const plotHeight = svgHeight - paddingTop - paddingBottom;
  const dayCount = Math.max(evolucionDiariaPagos.length, 1);
  const slotWidth = plotWidth / dayCount;
  const barWidth = Math.max(3, Math.min(8, slotWidth * 0.36));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Gráfico 1: Evolución diaria de pagos */}
      <section
        className="xl:col-span-7 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs flex flex-col justify-between gap-4"
        aria-label="Evolución diaria de pagos"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="grid size-7 place-items-center rounded-lg bg-emerald-100 text-emerald-800">
                <BarChart3 size={16} aria-hidden="true" />
              </span>
              <h2 className="text-sm sm:text-base font-bold text-stone-900">
                Evolución diaria de pagos — {mesLabel} {anio}
              </h2>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Pagos conciliados frente a pendientes de conciliación por día de abono en {activeCurrency}.
            </p>
          </div>

          <div
            className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-100 p-0.5 self-start"
            role="group"
            aria-label="Moneda del gráfico de pagos"
          >
            {(['PEN', 'USD'] as const).map((cur) => (
              <button
                key={cur}
                type="button"
                onClick={() => setSelectedCurrency(cur)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  activeCurrency === cur
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {cur}
              </button>
            ))}
          </div>
        </div>

        {!chartStats.hasData ? (
          <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/60 py-12 px-4 text-center text-xs text-stone-500">
            No hay pagos conciliados ni pendientes registrados en {activeCurrency} durante {mesLabel}{' '}
            {anio}.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 font-medium text-stone-700">
                  <span className="size-2.5 rounded-xs bg-emerald-600 inline-block" />
                  Conciliados:{' '}
                  <strong className="font-mono text-stone-900">
                    {formatMoney(chartStats.totalConciliadoCents / 100, activeCurrency)}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-stone-700">
                  <span className="size-2.5 rounded-xs bg-amber-500 inline-block" />
                  Por conciliar:{' '}
                  <strong className="font-mono text-stone-900">
                    {formatMoney(chartStats.totalPendienteCents / 100, activeCurrency)}
                  </strong>
                </span>
              </div>
              <span className="text-[11px] font-mono text-stone-500">
                Pico diario: {formatMoney(chartStats.maxCents / 100, activeCurrency)}
              </span>
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full min-w-[460px] h-48"
                role="img"
                aria-label={`Gráfico diario de pagos en ${activeCurrency} para ${mesLabel} ${anio}`}
              >
                {[0, 0.5, 1].map((ratio) => {
                  const y = paddingTop + plotHeight * (1 - ratio);
                  return (
                    <line
                      key={ratio}
                      x1={paddingLeft}
                      x2={svgWidth - paddingRight}
                      y1={y}
                      y2={y}
                      stroke="#e7e5e4"
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                    />
                  );
                })}

                {evolucionDiariaPagos.map((point, idx) => {
                  const cCents = toCents(point.conciliados[activeCurrency]);
                  const pCents = toCents(point.pendientes[activeCurrency]);
                  const cHeight =
                    chartStats.maxCents > 0 ? (cCents / chartStats.maxCents) * plotHeight : 0;
                  const pHeight =
                    chartStats.maxCents > 0 ? (pCents / chartStats.maxCents) * plotHeight : 0;

                  const groupCenter = paddingLeft + idx * slotWidth + slotWidth / 2;
                  const xConc = groupCenter - barWidth - 1;
                  const xPend = groupCenter + 1;
                  const baseY = paddingTop + plotHeight;
                  const showTick =
                    point.dia === 1 ||
                    point.dia % 5 === 0 ||
                    point.dia === evolucionDiariaPagos.length;

                  const tooltip = `${point.fecha} — Conciliados: ${formatMoney(
                    point.conciliados[activeCurrency],
                    activeCurrency
                  )} (${point.cantidadConciliados}) | Pendientes: ${formatMoney(
                    point.pendientes[activeCurrency],
                    activeCurrency
                  )} (${point.cantidadPendientes})`;

                  return (
                    <g key={point.fecha}>
                      <title>{tooltip}</title>
                      {cCents > 0 && (
                        <rect
                          x={xConc}
                          y={baseY - Math.max(cHeight, 2)}
                          width={barWidth}
                          height={Math.max(cHeight, 2)}
                          rx={1.5}
                          fill="#059669"
                        />
                      )}
                      {pCents > 0 && (
                        <rect
                          x={xPend}
                          y={baseY - Math.max(pHeight, 2)}
                          width={barWidth}
                          height={Math.max(pHeight, 2)}
                          rx={1.5}
                          fill="#f59e0b"
                        />
                      )}
                      {showTick && (
                        <text
                          x={groupCenter}
                          y={svgHeight - 6}
                          textAnchor="middle"
                          fontSize="10"
                          fill="#78716c"
                          fontFamily="monospace"
                        >
                          {point.dia}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        )}
      </section>

      {/* Gráfico 2: Distribución de reservas por estado */}
      <section
        className="xl:col-span-5 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs flex flex-col justify-between gap-4"
        aria-label="Distribución de reservas por estado"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="grid size-7 place-items-center rounded-lg bg-stone-100 text-[#183b32]">
                <PieChart size={16} aria-hidden="true" />
              </span>
              <h2 className="text-sm sm:text-base font-bold text-stone-900">
                Reservas por estado
              </h2>
            </div>
            <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-700">
              {distribucionReservas.total} total
            </span>
          </div>
          <p className="mt-1 text-[11px] text-stone-500 leading-relaxed">
            Criterio: {distribucionReservas.criterioTemporal}
          </p>
        </div>

        {distribucionReservas.total === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/60 py-12 px-4 text-center text-xs text-stone-500">
            No se registraron reservas superpuestas al período {mesLabel} {anio}.
          </div>
        ) : (
          <ul className="space-y-3">
            {RESERVATION_STATE_META.map((item) => {
              const count = distribucionReservas.estados[item.key] ?? 0;
              const widthPct =
                distribucionReservas.total > 0
                  ? Math.round((count / distribucionReservas.total) * 100)
                  : 0;

              return (
                <li key={item.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${item.badgeClass}`}
                    >
                      {item.label}
                    </span>
                    <span className="font-mono font-semibold text-stone-800">
                      {count}{' '}
                      <span className="text-[11px] font-normal text-stone-500">({widthPct}%)</span>
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-stone-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${item.barClass}`}
                      style={{ width: count > 0 ? `${Math.max(widthPct, 4)}%` : '0%' }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
