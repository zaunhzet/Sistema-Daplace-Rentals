import type { BeneficiarioPago } from '../types';

interface PaymentRecipientBadgeProps {
  beneficiarioTipo?: BeneficiarioPago | null;
  beneficiarioNombre?: string | null;
}

export function PaymentRecipientBadge({ beneficiarioTipo, beneficiarioNombre }: PaymentRecipientBadgeProps) {
  let label = 'No indicado';
  let color = 'bg-stone-100 text-stone-600';

  if (beneficiarioTipo === 'DAPLACE') {
    label = 'Daplace';
    color = 'bg-blue-100 text-blue-800';
  } else if (beneficiarioTipo === 'PROPIETARIO') {
    label = beneficiarioNombre || 'Propietario';
    color = 'bg-red-100 text-red-800';
  } else if (beneficiarioTipo === 'OTRO') {
    label = beneficiarioNombre || 'Tercero';
    color = 'bg-stone-100 text-stone-700';
  }

  return (
    <span className={`inline-block max-w-[150px] truncate rounded-md px-1.5 py-0.5 text-[11px] font-semibold align-bottom ${color}`} title={label}>
      {label}
    </span>
  );
}
