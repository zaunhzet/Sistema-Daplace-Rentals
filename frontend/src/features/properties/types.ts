export type EstadoOperativo = 'OPERATIVA' | 'EN_MANTENIMIENTO' | 'INACTIVA';

/**
 * Propuesta técnica para estados de publicación de propiedades.
 * Sujeto a validación contra la documentación aprobada del negocio.
 */
export type EstadoPublicacion = 'PUBLICADA' | 'BORRADOR' | 'PAUSADA';

export interface Propietario {
  id: string;
  codigo?: string;
  nombre: string;
  email: string;
  telefono?: string;
}

export interface CreatePropietarioDto {
  nombre: string;
  email: string;
  telefono?: string;
}

export interface Property {
  id: string;
  codigo?: string;
  colorHex?: string | null;
  nombre: string;
  propietarioId: string;
  propietarioCodigo?: string;
  propietarioNombre: string;
  estadoOperativo: EstadoOperativo;
  estadoPublicacion: EstadoPublicacion;
  direccion: string;
  activa: boolean;
  capacidadHuespedes?: number;
  precioBaseNoche?: number;
  precioLimpieza?: number;
  moneda: string;
  imagenPortadaPath?: string | null;
  imagenPortadaUrl?: string | null;
  creadoEn: string;
  actualizadoEn: string;
}

export interface PropertyCoverImageUploadInput {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataBase64: string;
  previewUrl?: string;
}

export type PropertyCoverImageDraft =
  | { action: 'keep' }
  | {
      action: 'upload';
      payload: PropertyCoverImageUploadInput;
      originalBytes: number;
      compressedBytes: number;
    }
  | { action: 'remove' };

export interface CreatePropertyDto {
  nombre: string;
  colorHex?: string;
  propietarioId: string;
  direccion: string;
  estadoOperativo?: EstadoOperativo;
  estadoPublicacion?: EstadoPublicacion;
  capacidadHuespedes?: number;
  precioBaseNoche?: number;
  precioLimpieza?: number;
  moneda?: string;
}

export interface UpdatePropertyDto {
  nombre?: string;
  colorHex?: string;
  propietarioId?: string;
  direccion?: string;
  estadoOperativo?: EstadoOperativo;
  estadoPublicacion?: EstadoPublicacion;
  activa?: boolean;
  capacidadHuespedes?: number;
  precioBaseNoche?: number;
  precioLimpieza?: number;
  moneda?: string;
}

export interface PropertyFilterParams {
  search?: string;
  estadoOperativo?: EstadoOperativo | 'TODOS';
  estadoPublicacion?: EstadoPublicacion | 'TODOS';
  soloActivas?: boolean;
}

export type PropertyFilters = PropertyFilterParams;

export interface PropertyValidationResult {
  isValid: boolean;
  errors: Record<string, string>;
}
