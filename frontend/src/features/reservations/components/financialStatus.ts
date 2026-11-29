import type { ReservationFinancialSummary } from '../../payments/types';
import { toCents } from '../../../shared/money';

export function getRentalPaymentStatus(summary: ReservationFinancialSummary): string {
  if (summary.tieneSobrepago || toCents(summary.montoSobrepago || '0.00') > 0) {
    return 'Sobrepago registrado';
  }
  if (toCents(summary.saldoPendiente) === 0) {
    return 'Alquiler pagado completo';
  }
  if (toCents(summary.totalPagosConciliados) > 0) {
    return 'Alquiler pagado parcialmente';
  }
  if (toCents(summary.totalPagosPendientes) > 0) {
    return 'Pago registrado, por conciliar';
  }
  return 'Sin pagos conciliados';
}
