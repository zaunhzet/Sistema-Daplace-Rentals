import type {
  CreatePropertyDto,
  CreatePropietarioDto,
  Property,
  PropertyCoverImageUploadInput,
  PropertyFilterParams,
  PropertyValidationResult,
  Propietario,
  UpdatePropertyDto,
} from '../types';
import {
  MAX_COVER_IMAGE_BYTES,
  normalizeCoverImageMime,
} from '../utils/imageCompression';
import { INITIAL_PROPERTIES_MOCK, INITIAL_PROPIETARIOS_MOCK } from './mockProperties';
import { apiClient, ApiError } from '../../../shared/api/client';
import { isMockMode } from '../../../shared/api/config';

export function validateProperty(
  dto: Partial<CreatePropertyDto>
): PropertyValidationResult {
  const errors: Record<string, string> = {};

  if (!dto.nombre || dto.nombre.trim().length < 3) {
    errors.nombre = 'El nombre de la propiedad es obligatorio (mínimo 3 caracteres).';
  }

  if (!dto.propietarioId || dto.propietarioId.trim().length === 0) {
    errors.propietarioId = 'Debe seleccionar un propietario responsable.';
  }

  if (!dto.direccion || dto.direccion.trim().length < 5) {
    errors.direccion = 'La dirección operativa es obligatoria (mínimo 5 caracteres).';
  }

  if (dto.colorHex !== undefined && !/^#[0-9a-f]{6}$/i.test(dto.colorHex)) {
    errors.colorHex = 'El color debe tener el formato #RRGGBB.';
  }

  if (dto.capacidadHuespedes !== undefined && dto.capacidadHuespedes <= 0) {
    errors.capacidadHuespedes = 'La capacidad de huéspedes debe ser mayor a 0.';
  }

  if (dto.precioBaseNoche !== undefined && dto.precioBaseNoche <= 0) {
    errors.precioBaseNoche = 'El precio base por noche debe ser mayor a 0.';
  }

  if (dto.precioLimpieza !== undefined && dto.precioLimpieza < 0) {
    errors.precioLimpieza = 'El precio de limpieza debe ser mayor o igual a 0.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export interface IPropertyService {
  getProperties(filters?: PropertyFilterParams): Promise<Property[]>;
  getPropertyById(id: string): Promise<Property | null>;
  createProperty(dto: CreatePropertyDto): Promise<Property>;
  updateProperty(id: string, dto: UpdatePropertyDto): Promise<Property>;
  togglePropertyActive(id: string, activa: boolean): Promise<Property>;
  uploadPropertyCoverImage(id: string, input: PropertyCoverImageUploadInput): Promise<Property>;
  removePropertyCoverImage(id: string): Promise<Property>;
  getPropietarios(): Promise<Propietario[]>;
  createPropietario(dto: CreatePropietarioDto): Promise<Propietario>;
  reset(): void;
}

class MockPropertyService implements IPropertyService {
  private properties: Property[] = [];
  private propietarios: Propietario[] = [];

  constructor() {
    this.reset();
  }

  public reset(): void {
    // Deep clone initial datasets to support clean test states and isolation
    this.properties = JSON.parse(JSON.stringify(INITIAL_PROPERTIES_MOCK));
    this.propietarios = JSON.parse(JSON.stringify(INITIAL_PROPIETARIOS_MOCK));
  }

  public async getPropietarios(): Promise<Propietario[]> {
    return [...this.propietarios];
  }

  public async createPropietario(dto: CreatePropietarioDto): Promise<Propietario> {
    if (!dto.nombre || dto.nombre.trim().length < 3) {
      throw new Error('El nombre del propietario es obligatorio (mínimo 3 caracteres).');
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!dto.email || !emailRegex.test(dto.email.trim())) {
      throw new Error('Debe ingresar un correo electrónico válido para el propietario.');
    }
    const cleanEmail = dto.email.trim().toLowerCase();
    if (this.propietarios.some((p) => p.email.toLowerCase() === cleanEmail)) {
      throw new Error(`Ya existe un propietario registrado con el correo "${cleanEmail}".`);
    }

    const nextOwnerNum = this.propietarios.length + 1;
    const nuevo: Propietario = {
      id: `usr-mock-${Date.now()}`,
      codigo: `PRO-${String(nextOwnerNum).padStart(6, '0')}`,
      nombre: dto.nombre.trim(),
      email: cleanEmail,
      telefono: dto.telefono?.trim() || undefined,
    };
    this.propietarios.push(nuevo);
    return nuevo;
  }

  public async getProperties(filters?: PropertyFilterParams): Promise<Property[]> {
    let result = [...this.properties];

    if (!filters) {
      return result;
    }

    if (filters.search && filters.search.trim() !== '') {
      const q = filters.search.toLowerCase().trim();
      result = result.filter(
        (p) =>
          p.nombre.toLowerCase().includes(q) ||
          p.direccion.toLowerCase().includes(q) ||
          p.propietarioNombre.toLowerCase().includes(q) ||
          (p.codigo && p.codigo.toLowerCase().includes(q)) ||
          (p.propietarioCodigo && p.propietarioCodigo.toLowerCase().includes(q)) ||
          p.id.toLowerCase().includes(q)
      );
    }

    if (filters.estadoOperativo && filters.estadoOperativo !== 'TODOS') {
      result = result.filter((p) => p.estadoOperativo === filters.estadoOperativo);
    }

    if (filters.estadoPublicacion && filters.estadoPublicacion !== 'TODOS') {
      result = result.filter((p) => p.estadoPublicacion === filters.estadoPublicacion);
    }

    if (filters.soloActivas) {
      result = result.filter((p) => p.activa);
    }

    return result;
  }

  public async getPropertyById(id: string): Promise<Property | null> {
    const prop = this.properties.find((p) => p.id === id);
    return prop ? { ...prop } : null;
  }

  public async createProperty(dto: CreatePropertyDto): Promise<Property> {
    const validation = validateProperty(dto);
    if (!validation.isValid) {
      const errorMsg = Object.values(validation.errors).join(' ');
      throw new Error(`Error de validación: ${errorMsg}`);
    }

    const propietario = this.propietarios.find((pr) => pr.id === dto.propietarioId);
    if (!propietario) {
      throw new Error(`El propietario con ID ${dto.propietarioId} no existe.`);
    }

    const nextPropNum = this.properties.length + 1;
    const newId = `prop-${String(nextPropNum).padStart(2, '0')}`;
    const now = new Date().toISOString();

    const newProperty: Property = {
      id: newId,
      codigo: `PRP-${String(nextPropNum).padStart(6, '0')}`,
      nombre: dto.nombre.trim(),
      colorHex: dto.colorHex,
      propietarioId: propietario.id,
      propietarioCodigo: propietario.codigo,
      propietarioNombre: propietario.nombre,
      direccion: dto.direccion.trim(),
      estadoOperativo: dto.estadoOperativo || 'OPERATIVA',
      estadoPublicacion: dto.estadoPublicacion || 'BORRADOR',
      activa: true,
      capacidadHuespedes: dto.capacidadHuespedes ?? 2,
      precioBaseNoche: dto.precioBaseNoche ?? 200,
      moneda: dto.moneda || 'PEN',
      creadoEn: now,
      actualizadoEn: now,
    };

    this.properties.unshift(newProperty);
    return { ...newProperty };
  }

  public async updateProperty(id: string, dto: UpdatePropertyDto): Promise<Property> {
    const index = this.properties.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new Error(`Propiedad no encontrada con ID: ${id}`);
    }

    const current = this.properties[index];

    // Validate if mandatory fields are being modified
    if (dto.nombre !== undefined && dto.nombre.trim().length < 3) {
      throw new Error('El nombre de la propiedad debe tener al menos 3 caracteres.');
    }
    if (dto.direccion !== undefined && dto.direccion.trim().length < 5) {
      throw new Error('La dirección operativa debe tener al menos 5 caracteres.');
    }

    let propietarioNombre = current.propietarioNombre;
    if (dto.propietarioId && dto.propietarioId !== current.propietarioId) {
      const propFound = this.propietarios.find((p) => p.id === dto.propietarioId);
      if (!propFound) {
        throw new Error(`El propietario con ID ${dto.propietarioId} no existe.`);
      }
      propietarioNombre = propFound.nombre;
    }

    const updated: Property = {
      ...current,
      nombre: dto.nombre !== undefined ? dto.nombre.trim() : current.nombre,
      colorHex: dto.colorHex ?? current.colorHex,
      propietarioId: dto.propietarioId ?? current.propietarioId,
      propietarioNombre,
      direccion: dto.direccion !== undefined ? dto.direccion.trim() : current.direccion,
      estadoOperativo: dto.estadoOperativo ?? current.estadoOperativo,
      estadoPublicacion: dto.estadoPublicacion ?? current.estadoPublicacion,
      activa: dto.activa !== undefined ? dto.activa : current.activa,
      capacidadHuespedes: dto.capacidadHuespedes ?? current.capacidadHuespedes,
      precioBaseNoche: dto.precioBaseNoche ?? current.precioBaseNoche,
      moneda: dto.moneda ?? current.moneda,
      actualizadoEn: new Date().toISOString(),
    };

    this.properties[index] = updated;
    return { ...updated };
  }

  /**
   * Desactiva o reactiva lógicamente una propiedad.
   * Regla de negocio: Por trazabilidad e historial financiero, no se realiza borrado físico.
   */
  public async togglePropertyActive(id: string, activa: boolean): Promise<Property> {
    const index = this.properties.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new Error(`Propiedad no encontrada con ID: ${id}`);
    }

    const current = this.properties[index];
    const updated: Property = {
      ...current,
      activa,
      estadoOperativo: activa ? 'OPERATIVA' : 'INACTIVA',
      estadoPublicacion: activa ? current.estadoPublicacion : 'PAUSADA',
      actualizadoEn: new Date().toISOString(),
    };

    this.properties[index] = updated;
    return { ...updated };
  }

  public async uploadPropertyCoverImage(
    id: string,
    input: PropertyCoverImageUploadInput
  ): Promise<Property> {
    const index = this.properties.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new Error(`Propiedad no encontrada con ID: ${id}`);
    }

    const mime = normalizeCoverImageMime(input.mimeType, input.fileName);
    if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') {
      throw new Error('Formato de imagen no permitido. Solo se admiten archivos JPG, PNG o WebP.');
    }

    const cleanBase64 = (input.dataBase64 || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    if (!cleanBase64) {
      throw new Error('El contenido de la imagen es obligatorio.');
    }

    const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (estimatedBytes > MAX_COVER_IMAGE_BYTES) {
      throw new Error('La imagen supera el límite máximo permitido de 2 MB.');
    }

    const ext = mime === 'image/webp' ? 'webp' : mime === 'image/png' ? 'png' : 'jpg';
    const current = this.properties[index];
    const objectPath = `properties/${id}/mock-${Date.now()}.${ext}`;
    const previewUrl = input.previewUrl || `data:${mime};base64,${cleanBase64}`;

    const updated: Property = {
      ...current,
      imagenPortadaPath: objectPath,
      imagenPortadaUrl: previewUrl,
      actualizadoEn: new Date().toISOString(),
    };

    this.properties[index] = updated;
    return { ...updated };
  }

  public async removePropertyCoverImage(id: string): Promise<Property> {
    const index = this.properties.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new Error(`Propiedad no encontrada con ID: ${id}`);
    }

    const current = this.properties[index];
    const updated: Property = {
      ...current,
      imagenPortadaPath: null,
      imagenPortadaUrl: null,
      actualizadoEn: new Date().toISOString(),
    };

    this.properties[index] = updated;
    return { ...updated };
  }
}

export { MockPropertyService };

export class ApiPropertyService implements IPropertyService {
  public async getProperties(filters?: PropertyFilterParams): Promise<Property[]> {
    const params = new URLSearchParams();
    if (filters?.search) params.set('search', filters.search);
    if (filters?.estadoOperativo && filters.estadoOperativo !== 'TODOS') {
      params.set('estadoOperativo', filters.estadoOperativo);
    }
    if (filters?.estadoPublicacion && filters.estadoPublicacion !== 'TODOS') {
      params.set('estadoPublicacion', filters.estadoPublicacion);
    }
    if (filters?.soloActivas) {
      params.set('soloActivas', 'true');
    }
    const qs = params.toString();
    return apiClient<Property[]>(`/api/propiedades${qs ? `?${qs}` : ''}`);
  }

  public async getPropertyById(id: string): Promise<Property | null> {
    try {
      return await apiClient<Property>(`/api/propiedades/${encodeURIComponent(id)}`);
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  public async createProperty(dto: CreatePropertyDto): Promise<Property> {
    const validation = validateProperty(dto);
    if (!validation.isValid) {
      const errorMsg = Object.values(validation.errors).join(' ');
      throw new Error(`Error de validación: ${errorMsg}`);
    }

    return apiClient<Property>('/api/propiedades', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  }

  public async updateProperty(id: string, dto: UpdatePropertyDto): Promise<Property> {
    return apiClient<Property>(`/api/propiedades/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(dto),
    });
  }

  public async togglePropertyActive(id: string, activa: boolean): Promise<Property> {
    return apiClient<Property>(`/api/propiedades/${encodeURIComponent(id)}/activa`, {
      method: 'PATCH',
      body: JSON.stringify({ activa }),
    });
  }

  public async uploadPropertyCoverImage(
    id: string,
    input: PropertyCoverImageUploadInput
  ): Promise<Property> {
    return apiClient<Property>(`/api/propiedades/${encodeURIComponent(id)}/imagen-portada`, {
      method: 'PUT',
      body: JSON.stringify({
        fileName: input.fileName,
        mimeType: input.mimeType,
        dataBase64: input.dataBase64,
      }),
    });
  }

  public async removePropertyCoverImage(id: string): Promise<Property> {
    return apiClient<Property>(`/api/propiedades/${encodeURIComponent(id)}/imagen-portada`, {
      method: 'DELETE',
    });
  }

  public async getPropietarios(): Promise<Propietario[]> {
    return apiClient<Propietario[]>('/api/propietarios');
  }

  public async createPropietario(dto: CreatePropietarioDto): Promise<Propietario> {
    return apiClient<Propietario>('/api/propietarios', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  }

  public reset(): void {
    // En modo API, el reset del cliente no altera la base de datos sin autorización
  }
}

export const propertyService: IPropertyService = isMockMode()
  ? new MockPropertyService()
  : new ApiPropertyService();
