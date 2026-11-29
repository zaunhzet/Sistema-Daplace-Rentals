import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ReservationFinancialSummary } from '../../payments/types';
import { paymentService } from '../../payments/services/paymentService';
import type { Guarantee } from '../../guarantees/types';
import { guaranteeService } from '../../guarantees/services/guaranteeService';
import { formatMoney, toCents } from '../../../shared/money';
import { getRentalPaymentStatus } from './financialStatus';
export { getRentalPaymentStatus } from './financialStatus';

interface ReservationFinancialSectionProps {
  reservaId: string;
}

export function ReservationFinancialSection({ reservaId }: ReservationFinancialSectionProps) {
  const [summary, setSummary] = useState<ReservationFinancialSummary | null>(null);
  const [guarantee, setGuarantee] = useState<Guarantee | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [guaranteeError, setGuaranteeError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSummaryError(false);
    setGuaranteeError(false);

    void Promise.allSettled([
      paymentService.getReservationFinancialSummary(reservaId),
      guaranteeService.getGuaranteeByReservationId(reservaId),
    ]).then(([summaryResult, guaranteeResult]) => {
      if (!active) return;
      setSummary(summaryResult.status === 'fulfilled' ? summaryResult.value : null);
      setGuarantee(guaranteeResult.status === 'fulfilled' ? guaranteeResult.value : null);
      setSummaryError(summaryResult.status === 'rejected');
      setGuaranteeError(guaranteeResult.status === 'rejected');
      setLoading(false);
    });

    return () => { active = false; };
  }, [reservaId, refreshKey]);

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5" aria-label="Estado de pagos y garantía">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-stone-700">Pagos de la reserva</h3>
          <p className="mt-1 text-xs text-stone-500">El alquiler y la garantía se controlan por separado.</p>
        </div>
        <button
          type="button"
          onClick={() => setRefreshKey((key) => key + 1)}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-50 disabled:opacity-50"
        >
          <RefreshCw size={13} aria-hidden="true" /> Actualizar
        </button>
      </div>

      {loading ? (
        <p className="mt-4 text-sm text-stone-500" role="status">Consultando pagos y garantía...</p>
      ) : (
        <div className="mt-4 space-y-4">
          {summaryError ? (
            <p className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800" role="alert">
              No se pudo consultar el estado de pagos. Intenta actualizar.
            </p>
          ) : summary && (
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl bg-stone-50 p-3">
                  <p className="text-[11px] text-stone-500">Total acordado</p>
                  <p className="mt-1 text-base font-bold text-stone-900">{formatMoney(summary.montoAcordado, summary.moneda)}</p>
                </div>
                <div className="rounded-xl bg-emerald-50 p-3">
                  <p className="text-[11px] text-emerald-800">Pagado y conciliado</p>
                  <p className="mt-1 text-base font-bold text-emerald-900">{formatMoney(summary.totalPagosConciliados, summary.moneda)}</p>
                </div>
                <div className="rounded-xl bg-amber-50 p-3">
                  <p className="text-[11px] text-amber-800">Saldo pendiente</p>
                  <p className="mt-1 text-base font-bold text-amber-900">{formatMoney(summary.saldoPendiente, summary.moneda)}</p>
                </div>
              </div>
              <p className="text-xs font-semibold text-stone-700">{getRentalPaymentStatus(summary)}</p>
              {toCents(summary.totalPagosPendientes) > 0 && (
                <p className="text-xs text-amber-800">
                  Pagos registrados por conciliar: {formatMoney(summary.totalPagosPendientes, summary.moneda)}. Aún no reducen el saldo.
                </p>
              )}
              {summary.tieneSobrepago && (
                <p className="text-xs text-rose-800">Sobrepago: {formatMoney(summary.montoSobrepago || '0.00', summary.moneda)}.</p>
              )}
            </div>
          )}

          <div className="border-t border-stone-200 pt-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-stone-700">Garantía</h4>
            {guaranteeError ? (
              <p className="mt-2 text-xs text-rose-800" role="alert">No se pudo consultar la garantía. Intenta actualizar.</p>
            ) : guarantee ? (
              <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                <p className="rounded-xl bg-emerald-50 p-3 text-emerald-900">
                  <span className="block text-[11px]">Garantía recibida</span>
                  <strong>{formatMoney(guarantee.importeRecibido, guarantee.moneda)}</strong>
                </p>
                <p className="rounded-xl bg-stone-50 p-3 text-stone-800">
                  <span className="block text-[11px]">Saldo en custodia</span>
                  <strong>{formatMoney(guarantee.saldoDisponible, guarantee.moneda)}</strong>
                </p>
                {(toCents(guarantee.totalDevuelto) > 0 || toCents(guarantee.totalRetenido) > 0) && (
                  <p className="text-xs text-stone-600 sm:col-span-2">
                    Devuelto: {formatMoney(guarantee.totalDevuelto, guarantee.moneda)} · Retenido: {formatMoney(guarantee.totalRetenido, guarantee.moneda)}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-xs text-amber-800">No hay una garantía recibida registrada para esta reserva.</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
