import React, { useState, useEffect } from 'react';
import { Image as ImageIcon, ShieldCheck } from 'lucide-react';
import type { Property, Propietario } from '../types';
import { TechnicalIdBadge } from '../../../shared/components/TechnicalIdBadge';
import { getPropertyColor } from '../../../shared/utils/propertyColor';

interface PropertyDetailModalProps {
  property: Property | null;
  propietario?: Propietario | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (property: Property) => void;
  onToggleActive: (id: string, newActive: boolean) => Promise<void>;
  canManage?: boolean;
}

export const PropertyDetailModal: React.FC<PropertyDetailModalProps> = ({
  property,
  propietario,
  isOpen,
  onClose,
  onEdit,
  onToggleActive,
  canManage = true,
}) => {
  const [imageLoadError, setImageLoadError] = useState(false);

  useEffect(() => {
    setImageLoadError(false);
  }, [property?.id, property?.imagenPortadaUrl]);

  if (!isOpen || !property) return null;

  const propertyColor = getPropertyColor(property);

  const getStatusBadge = (estado: string) => {
    switch (estado) {
      case 'OPERATIVA':
        return <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">Operativa</span>;
      case 'EN_MANTENIMIENTO':
        return <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">En Mantenimiento</span>;
      case 'INACTIVA':
        return <span className="rounded-full bg-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-700">Inactiva</span>;
      default:
        return <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-600">{estado}</span>;
    }
  };

  const getPubBadge = (estado: string) => {
    switch (estado) {
      case 'PUBLICADA':
        return <span className="rounded-full bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-800">Publicada</span>;
      case 'BORRADOR':
        return <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold text-stone-600">Borrador</span>;
      case 'PAUSADA':
        return <span className="rounded-full bg-orange-100 px-2.5 py-1 text-xs font-semibold text-orange-800">Pausada</span>;
      default:
        return <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-600">{estado}</span>;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div
        className="w-full max-w-2xl rounded-3xl border-t-4 bg-white p-6 shadow-xl sm:p-8 max-h-[90vh] overflow-y-auto"
        style={{ borderTopColor: propertyColor }}
        role="dialog"
        aria-labelledby="detail-title"
      >
        {/* Header */}
        <div
          className="flex items-start justify-between gap-3 rounded-2xl border border-l-[10px] border-stone-200 p-4"
          style={{ borderLeftColor: propertyColor, backgroundColor: `${propertyColor}26` }}
        >
          <div>
            <div className="flex items-center gap-2">
              <TechnicalIdBadge id={property.id} code={property.codigo} />
              <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${property.activa ? 'text-emerald-700' : 'text-stone-400'}`}>
                <span className={`size-2 rounded-full ${property.activa ? 'bg-emerald-500' : 'bg-stone-300'}`} />
                {property.activa ? 'Activa' : 'Desactivada'}
              </span>
            </div>
            <h2 id="detail-title" className="mt-2 text-2xl font-bold tracking-tight text-stone-900">
              {property.nombre}
            </h2>
            <p className="text-sm text-stone-600 mt-0.5">{property.direccion}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
            aria-label="Cerrar modal"
          >
            ✕
          </button>
        </div>

        {/* Content Body */}
        <div className="mt-6 space-y-6">
          {/* Cover Photo */}
          <div className="overflow-hidden rounded-2xl border border-stone-200/90 bg-stone-100 h-48 sm:h-56 w-full flex items-center justify-center">
            {property.imagenPortadaUrl && !imageLoadError ? (
              <img
                src={property.imagenPortadaUrl}
                alt={`Foto de portada de ${property.nombre}`}
                className="h-full w-full object-cover"
                onError={() => setImageLoadError(true)}
              />
            ) : (
              <div className="flex flex-col items-center gap-1.5 text-stone-400">
                <ImageIcon size={28} aria-hidden="true" />
                <span className="text-xs font-medium">Sin foto de portada</span>
              </div>
            )}
          </div>

          {/* Status & publication summary */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-stone-200 bg-stone-50/50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">Estado Operativo</p>
              <div>{getStatusBadge(property.estadoOperativo)}</div>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-stone-50/50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">
                Estado Publicación <span className="font-normal text-[10px] lowercase">(propuesta técnica)</span>
              </p>
              <div>{getPubBadge(property.estadoPublicacion)}</div>
            </div>
          </div>

          {/* Propietario Info */}
          <div className="rounded-2xl border border-stone-200 bg-white p-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-3">
              Propietario Asociado
            </h3>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-stone-900">{property.propietarioNombre}</p>
                <div className="mt-1">
                  <TechnicalIdBadge
                    id={property.propietarioId}
                    code={property.propietarioCodigo || propietario?.codigo}
                    badgeClassName="bg-stone-100 text-stone-800 border border-stone-200"
                  />
                </div>
              </div>
              {propietario && (
                <div className="text-xs text-stone-600 sm:text-right">
                  <p>📧 {propietario.email}</p>
                  {propietario.telefono && <p className="mt-0.5">📞 {propietario.telefono}</p>}
                </div>
              )}
            </div>
          </div>

          {/* Commercial / Operating details */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-stone-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">Capacidad</p>
              <p className="mt-1 text-lg font-bold text-stone-800">
                {property.capacidadHuespedes ?? '—'} <span className="text-xs font-normal text-stone-500">huéspedes</span>
              </p>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">Precio Base Noche</p>
              <p className="mt-1 text-lg font-bold text-stone-800">
                {property.moneda === 'USD' ? '$' : 'S/'} {property.precioBaseNoche ?? '—'}
              </p>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">Tarifa Limpieza</p>
              <p className="mt-1 text-lg font-bold text-stone-800">
                {property.moneda === 'USD' ? '$' : 'S/'} {property.precioLimpieza ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">Última Actualización</p>
              <p className="mt-1 text-xs text-stone-600 font-mono">
                {new Date(property.actualizadoEn).toLocaleDateString('es-PE', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </p>
            </div>
          </div>

          {/* Governance Invariant Note */}
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-4 text-xs text-emerald-950">
            <p className="font-semibold text-emerald-900 flex items-center gap-1.5 mb-1">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Conservación de historial</span>
            </p>
            <p className="leading-5 text-emerald-900/90">
              Las propiedades no se eliminan físicamente para proteger el historial de reservas, pagos y
              garantías asociadas. Si el inmueble deja de operar, utiliza la desactivación.
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-stone-200 pt-5">
          {canManage ? (
            <button
              type="button"
              onClick={async () => {
                await onToggleActive(property.id, !property.activa);
              }}
              className={`w-full sm:w-auto rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                property.activa
                  ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
              }`}
            >
              {property.activa ? 'Desactivar Propiedad' : 'Reactivar Propiedad'}
            </button>
          ) : (
            <div />
          )}

          <div className="flex w-full sm:w-auto items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
            >
              Cerrar
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(property);
                }}
                className="rounded-xl bg-[#183b32] px-5 py-2 text-sm font-semibold text-white hover:bg-[#122e27] cursor-pointer"
              >
                Editar Datos
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
