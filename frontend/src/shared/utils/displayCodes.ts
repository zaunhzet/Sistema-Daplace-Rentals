export function reservationDisplayCode(reservation: { id: string; codigo?: string }): string {
  return reservation.codigo || `RSV-${reservation.id.replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

export function guaranteeDisplayCode(guarantee: {
  id: string;
  codigo?: string;
  reservaCodigo?: string;
}): string {
  if (guarantee.codigo) return guarantee.codigo;
  const suffix = /^RSV-(.+)$/i.exec(guarantee.reservaCodigo || '')?.[1];
  return suffix
    ? `GAR-${suffix}`
    : `GAR-${guarantee.id.replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

export function paymentDisplayCode(payment: { id: string }): string {
  return `ABN-${payment.id.replace(/-/g, '').slice(0, 12).toUpperCase()}`;
}
