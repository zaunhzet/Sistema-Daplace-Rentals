/** La fecha de salida no ocupa una noche; la tarjeta final es el día anterior. */
export function isLastOccupiedDay(date: string, checkoutDate: string): boolean {
  const current = new Date(`${date}T00:00:00Z`);
  const checkout = new Date(`${checkoutDate}T00:00:00Z`);
  return Number.isFinite(current.getTime()) &&
    checkout.getTime() - current.getTime() === 86_400_000;
}
