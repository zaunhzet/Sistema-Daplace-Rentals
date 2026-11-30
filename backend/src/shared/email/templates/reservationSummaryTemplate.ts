export interface ReservationEmailPaymentItem {
  monto: number;
  moneda: string;
  concepto: string;
  metodoPago: string;
  estado: string;
  fechaPago: string; // YYYY-MM-DD
}

export interface ReservationSummaryEmailInput {
  id: string;
  codigo?: string | null;
  estado: 'SOLICITADA' | 'CONFIRMADA' | 'COMPLETADA' | 'CANCELADA' | 'EXPIRADA' | string;
  origen: string;
  propiedadNombre: string;
  propiedadDireccion?: string | null;
  huespedNombre: string;
  ingreso: string; // YYYY-MM-DD
  salida: string; // YYYY-MM-DD
  noches: number;
  cantidadHuespedes?: number | null;
  horaCheckIn?: string | null;
  horaCheckOut?: string | null;
  montoAcordado: number;
  moneda: string;
  pagos: ReservationEmailPaymentItem[];
}

export interface BuiltReservationEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amount: number, currency: string): string {
  const safeCurrency = currency === 'USD' ? 'USD' : 'PEN';
  const symbol = safeCurrency === 'USD' ? '$' : 'S/';
  const formatted = Number.isFinite(amount)
    ? amount.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '0.00';
  return `${symbol} ${formatted} (${safeCurrency})`;
}

function formatDateEs(yyyyMmDd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(yyyyMmDd);
  if (!match) return yyyyMmDd;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function formatPaymentConcept(concepto: string): string {
  const map: Record<string, string> = {
    ADELANTO: 'Adelanto',
    SALDO: 'Saldo',
    PAGO_TOTAL: 'Pago total',
    PENALIDAD: 'Penalidad',
    OTRO: 'Otro',
  };
  return map[concepto] || concepto;
}

function formatPaymentMethod(metodo: string): string {
  const map: Record<string, string> = {
    TRANSFERENCIA: 'Transferencia',
    TARJETA: 'Tarjeta',
    EFECTIVO: 'Efectivo',
    BILLETERA_DIGITAL: 'Billetera digital',
    DEPOSITO: 'Depósito',
    OTRO: 'Otro',
  };
  return map[metodo] || metodo;
}

function formatPaymentStatus(estado: string): string {
  const map: Record<string, string> = {
    CONCILIADO: 'Conciliado',
    PENDIENTE_CONCILIACION: 'Pendiente de conciliación',
    RECHAZADO: 'Rechazado',
  };
  return map[estado] || estado;
}

function resolveReservationStatusCopy(estado: string): {
  badgeLabel: string;
  headline: string;
  explanation: string;
  subjectPrefix: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  noticeBg: string;
  noticeBorder: string;
  noticeText: string;
} {
  switch (estado) {
    case 'CONFIRMADA':
      return {
        badgeLabel: 'RESERVA CONFIRMADA',
        headline: 'Tu reserva está confirmada',
        explanation:
          'Tu estadía ha sido confirmada y la propiedad quedó reservada exclusivamente para ti en las fechas indicadas.',
        subjectPrefix: 'Reserva confirmada',
        badgeBg: '#dcfce7',
        badgeText: '#14532d',
        badgeBorder: '#86efac',
        noticeBg: '#ecfdf5',
        noticeBorder: '#a7f3d0',
        noticeText: '#065f46',
      };
    case 'COMPLETADA':
      return {
        badgeLabel: 'ESTADÍA COMPLETADA',
        headline: 'Resumen de tu estadía completada',
        explanation:
          'Gracias por hospedarte con Daplace Rentals. A continuación encontrarás el detalle final de tu estadía.',
        subjectPrefix: 'Resumen de estadía',
        badgeBg: '#e0f2fe',
        badgeText: '#0c4a6e',
        badgeBorder: '#7dd3fc',
        noticeBg: '#f0f9ff',
        noticeBorder: '#bae6fd',
        noticeText: '#075985',
      };
    case 'CANCELADA':
      return {
        badgeLabel: 'RESERVA CANCELADA',
        headline: 'Esta reserva se encuentra cancelada',
        explanation:
          'La reserva fue cancelada en nuestro sistema. Si necesitas reprogramar o realizar una nueva solicitud, contáctanos.',
        subjectPrefix: 'Reserva cancelada',
        badgeBg: '#ffe4e6',
        badgeText: '#881337',
        badgeBorder: '#fda4af',
        noticeBg: '#fff1f2',
        noticeBorder: '#fecdd3',
        noticeText: '#9f1239',
      };
    case 'EXPIRADA':
      return {
        badgeLabel: 'SOLICITUD EXPIRADA',
        headline: 'Tu solicitud de reserva ha expirado',
        explanation:
          'El plazo de confirmación venció sin completarse. Si la propiedad sigue disponible, podemos generar una nueva solicitud.',
        subjectPrefix: 'Solicitud expirada',
        badgeBg: '#f5f5f4',
        badgeText: '#44403c',
        badgeBorder: '#d6d3d1',
        noticeBg: '#fafaf9',
        noticeBorder: '#e7e5e4',
        noticeText: '#57534e',
      };
    case 'SOLICITADA':
    default:
      return {
        badgeLabel: 'SOLICITUD PENDIENTE DE CONFIRMACIÓN',
        headline: 'Recibimos tu solicitud de reserva',
        explanation:
          'Esta comunicación corresponde a una solicitud en trámite y aún NO constituye una reserva confirmada. Te confirmaremos una vez validado el adelanto o los requisitos acordados.',
        subjectPrefix: 'Solicitud de reserva',
        badgeBg: '#fef3c7',
        badgeText: '#92400e',
        badgeBorder: '#fcd34d',
        noticeBg: '#fffbeb',
        noticeBorder: '#fde68a',
        noticeText: '#78350f',
      };
  }
}

export function buildReservationSummaryEmail(
  input: ReservationSummaryEmailInput
): BuiltReservationEmail {
  const displayCode = input.codigo?.trim() || input.id.slice(0, 8).toUpperCase();
  const statusCopy = resolveReservationStatusCopy(input.estado);

  const activePayments = input.pagos.filter((p) => p.estado !== 'RECHAZADO');
  const totalAcordadoCents = Math.round((Number(input.montoAcordado) || 0) * 100);
  const totalPagadoSameCurrencyCents = activePayments.reduce((acc, p) => {
    if (p.moneda === input.moneda) {
      return acc + Math.round((Number(p.monto) || 0) * 100);
    }
    return acc;
  }, 0);
  const saldoPendienteCents = Math.max(0, totalAcordadoCents - totalPagadoSameCurrencyCents);

  const totalPagado = totalPagadoSameCurrencyCents / 100;
  const saldoPendiente = saldoPendienteCents / 100;

  const checkInHour = input.horaCheckIn?.trim() || 'Por confirmar';
  const checkOutHour = input.horaCheckOut?.trim() || 'Por confirmar';
  const guestsLabel =
    typeof input.cantidadHuespedes === 'number' && input.cantidadHuespedes > 0
      ? `${input.cantidadHuespedes} ${input.cantidadHuespedes === 1 ? 'huésped' : 'huéspedes'}`
      : 'Por confirmar';
  const nightsLabel = `${input.noches} ${input.noches === 1 ? 'noche' : 'noches'}`;

  const subject = `${statusCopy.subjectPrefix} ${displayCode} — ${input.propiedadNombre} | Daplace`;

  const paymentsHtmlRows =
    activePayments.length > 0
      ? activePayments
          .map(
            (p) => `
          <tr>
            <td style="padding:10px 8px;border-bottom:1px solid #e7e5e4;font-size:13px;color:#1c1917;">
              ${escapeHtml(formatPaymentConcept(p.concepto))} · ${escapeHtml(formatPaymentMethod(p.metodoPago))}
              <div style="font-size:11px;color:#78716c;margin-top:2px;">${escapeHtml(formatDateEs(p.fechaPago))} · ${escapeHtml(formatPaymentStatus(p.estado))}</div>
            </td>
            <td align="right" style="padding:10px 8px;border-bottom:1px solid #e7e5e4;font-size:13px;font-weight:700;color:#1c1917;white-space:nowrap;">
              ${escapeHtml(formatMoney(p.monto, p.moneda))}
            </td>
          </tr>`
          )
          .join('')
      : `
          <tr>
            <td colspan="2" style="padding:12px 8px;font-size:13px;color:#78716c;text-align:center;">
              Aún no hay pagos registrados para esta reserva.
            </td>
          </tr>`;

  const addressHtml = input.propiedadDireccion
    ? `<div style="font-size:13px;color:#57534e;margin-top:4px;">${escapeHtml(input.propiedadDireccion)}</div>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1c1917;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f5f5f4;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e7e5e4;">
          <!-- Header Daplace -->
          <tr>
            <td style="background-color:#183b32;padding:24px 28px;color:#ffffff;">
              <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#a7f3d0;font-weight:700;">DAPLACE RENTALS</div>
              <h1 style="margin:8px 0 0 0;font-size:21px;line-height:1.3;font-weight:700;color:#ffffff;">
                ${escapeHtml(statusCopy.headline)}
              </h1>
              <div style="margin-top:12px;display:inline-block;background-color:${statusCopy.badgeBg};color:${statusCopy.badgeText};border:1px solid ${statusCopy.badgeBorder};border-radius:999px;padding:4px 12px;font-size:11px;font-weight:700;letter-spacing:0.5px;">
                ${escapeHtml(statusCopy.badgeLabel)}
              </div>
            </td>
          </tr>

          <!-- Saludo y estado -->
          <tr>
            <td style="padding:24px 28px 8px 28px;">
              <p style="margin:0;font-size:15px;line-height:1.5;color:#1c1917;">
                Hola <strong>${escapeHtml(input.huespedNombre)}</strong>,
              </p>
              <div style="margin-top:14px;padding:12px 14px;background-color:${statusCopy.noticeBg};border:1px solid ${statusCopy.noticeBorder};border-radius:10px;font-size:13px;line-height:1.5;color:${statusCopy.noticeText};">
                ${escapeHtml(statusCopy.explanation)}
              </div>
            </td>
          </tr>

          <!-- Tarjeta de Propiedad y Código -->
          <tr>
            <td style="padding:16px 28px 8px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#fafaf9;border:1px solid #e7e5e4;border-radius:12px;">
                <tr>
                  <td style="padding:16px;">
                    <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.8px;color:#78716c;font-weight:700;">Propiedad</div>
                    <div style="font-size:17px;font-weight:700;color:#183b32;margin-top:4px;">${escapeHtml(input.propiedadNombre)}</div>
                    ${addressHtml}
                    <div style="margin-top:12px;padding-top:10px;border-top:1px solid #e7e5e4;font-size:12px;color:#57534e;">
                      Código de reserva: <strong style="color:#1c1917;font-family:monospace;font-size:13px;">${escapeHtml(displayCode)}</strong>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Fechas, Horarios y Huéspedes -->
          <tr>
            <td style="padding:12px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                <tr>
                  <td width="50%" valign="top" style="padding:8px 8px 8px 0;">
                    <div style="background-color:#fafaf9;border:1px solid #e7e5e4;border-radius:10px;padding:12px;">
                      <div style="font-size:11px;text-transform:uppercase;color:#78716c;font-weight:700;">Check-in</div>
                      <div style="font-size:15px;font-weight:700;color:#1c1917;margin-top:4px;">${escapeHtml(formatDateEs(input.ingreso))}</div>
                      <div style="font-size:12px;color:#57534e;margin-top:2px;">Hora: ${escapeHtml(checkInHour)}</div>
                    </div>
                  </td>
                  <td width="50%" valign="top" style="padding:8px 0 8px 8px;">
                    <div style="background-color:#fafaf9;border:1px solid #e7e5e4;border-radius:10px;padding:12px;">
                      <div style="font-size:11px;text-transform:uppercase;color:#78716c;font-weight:700;">Check-out</div>
                      <div style="font-size:15px;font-weight:700;color:#1c1917;margin-top:4px;">${escapeHtml(formatDateEs(input.salida))}</div>
                      <div style="font-size:12px;color:#57534e;margin-top:2px;">Hora: ${escapeHtml(checkOutHour)}</div>
                    </div>
                  </td>
                </tr>
                <tr>
                  <td width="50%" valign="top" style="padding:4px 8px 8px 0;">
                    <div style="background-color:#fafaf9;border:1px solid #e7e5e4;border-radius:10px;padding:12px;">
                      <div style="font-size:11px;text-transform:uppercase;color:#78716c;font-weight:700;">Estadía</div>
                      <div style="font-size:14px;font-weight:700;color:#1c1917;margin-top:4px;">${escapeHtml(nightsLabel)}</div>
                    </div>
                  </td>
                  <td width="50%" valign="top" style="padding:4px 0 8px 8px;">
                    <div style="background-color:#fafaf9;border:1px solid #e7e5e4;border-radius:10px;padding:12px;">
                      <div style="font-size:11px;text-transform:uppercase;color:#78716c;font-weight:700;">Huéspedes</div>
                      <div style="font-size:14px;font-weight:700;color:#1c1917;margin-top:4px;">${escapeHtml(guestsLabel)}</div>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Resumen económico y pagos -->
          <tr>
            <td style="padding:8px 28px 20px 28px;">
              <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.8px;color:#57534e;font-weight:700;margin-bottom:8px;">
                Resumen financiero y pagos registrados
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e7e5e4;border-radius:12px;overflow:hidden;">
                ${paymentsHtmlRows}
                <tr style="background-color:#fafaf9;">
                  <td style="padding:10px 12px;font-size:13px;color:#57534e;border-top:1px solid #e7e5e4;">Importe total acordado (${escapeHtml(input.moneda)})</td>
                  <td align="right" style="padding:10px 12px;font-size:13px;font-weight:700;color:#1c1917;border-top:1px solid #e7e5e4;">${escapeHtml(formatMoney(input.montoAcordado, input.moneda))}</td>
                </tr>
                <tr style="background-color:#fafaf9;">
                  <td style="padding:8px 12px;font-size:13px;color:#57534e;">Total pagos registrados</td>
                  <td align="right" style="padding:8px 12px;font-size:13px;font-weight:700;color:#065f46;">${escapeHtml(formatMoney(totalPagado, input.moneda))}</td>
                </tr>
                <tr style="background-color:#183b32;color:#ffffff;">
                  <td style="padding:12px;font-size:14px;font-weight:700;">Saldo pendiente</td>
                  <td align="right" style="padding:12px;font-size:15px;font-weight:700;">${escapeHtml(formatMoney(saldoPendiente, input.moneda))}</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#fafaf9;border-top:1px solid #e7e5e4;padding:16px 28px;font-size:12px;line-height:1.5;color:#78716c;text-align:center;">
              Correo informativo generado por <strong>Daplace Rentals</strong>.<br />
              Si tienes alguna consulta sobre tu estadía o pagos, responde a nuestro equipo de atención.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textPayments =
    activePayments.length > 0
      ? activePayments
          .map(
            (p) =>
              `- ${formatPaymentConcept(p.concepto)} (${formatPaymentMethod(p.metodoPago)}) | ${formatDateEs(p.fechaPago)} | ${formatPaymentStatus(p.estado)}: ${formatMoney(p.monto, p.moneda)}`
          )
          .join('\n')
      : '- Sin pagos registrados.';

  const text = [
    'DAPLACE RENTALS',
    `${statusCopy.badgeLabel}: ${statusCopy.headline}`,
    '',
    `Hola ${input.huespedNombre},`,
    statusCopy.explanation,
    '',
    `Código de reserva: ${displayCode}`,
    `Propiedad: ${input.propiedadNombre}${input.propiedadDireccion ? ` (${input.propiedadDireccion})` : ''}`,
    `Check-in: ${formatDateEs(input.ingreso)} (${checkInHour})`,
    `Check-out: ${formatDateEs(input.salida)} (${checkOutHour})`,
    `Estadía: ${nightsLabel}`,
    `Huéspedes: ${guestsLabel}`,
    '',
    `Importe total: ${formatMoney(input.montoAcordado, input.moneda)}`,
    'Pagos registrados:',
    textPayments,
    `Total pagado: ${formatMoney(totalPagado, input.moneda)}`,
    `Saldo pendiente: ${formatMoney(saldoPendiente, input.moneda)}`,
  ].join('\n');

  return { subject, html, text };
}
