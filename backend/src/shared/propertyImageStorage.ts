import { randomUUID } from 'node:crypto';

export const MAX_PROPERTY_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const DEFAULT_SIGNED_URL_TTL_SECONDS = 3600;
export const DEFAULT_PROPERTY_IMAGES_BUCKET = 'property-images';

export const ALLOWED_PROPERTY_IMAGE_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedPropertyImageMime = (typeof ALLOWED_PROPERTY_IMAGE_MIMES)[number];

const MIME_TO_EXTENSION: Record<AllowedPropertyImageMime, 'jpg' | 'png' | 'webp'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface CoverImageValidationSuccess {
  ok: true;
  buffer: Buffer;
  mimeType: AllowedPropertyImageMime;
  extension: 'jpg' | 'png' | 'webp';
  sizeBytes: number;
  fileName: string;
}

export interface CoverImageValidationFailure {
  ok: false;
  code: 'VALIDATION_ERROR';
  message: string;
}

export type CoverImageValidationResult =
  | CoverImageValidationSuccess
  | CoverImageValidationFailure;

function detectImageMimeFromMagicBytes(buffer: Buffer): AllowedPropertyImageMime | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function stripDataUrlPrefix(rawBase64: string): {
  base64Body: string;
  declaredDataUrlMime: string | null;
} {
  const trimmed = rawBase64.trim();
  const match = /^data:([^;]+);base64,(.+)$/is.exec(trimmed);
  if (match) {
    return {
      declaredDataUrlMime: match[1].trim().toLowerCase(),
      base64Body: match[2].replace(/\s+/g, ''),
    };
  }
  return {
    declaredDataUrlMime: null,
    base64Body: trimmed.replace(/\s+/g, ''),
  };
}

export function validateCoverImagePayload(input: {
  fileName?: unknown;
  mimeType?: unknown;
  dataBase64?: unknown;
}): CoverImageValidationResult {
  const rawMime = typeof input.mimeType === 'string' ? input.mimeType.trim().toLowerCase() : '';
  const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

  if (!ALLOWED_PROPERTY_IMAGE_MIMES.includes(normalizedMime as AllowedPropertyImageMime)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Formato de imagen no permitido. Solo se admiten archivos JPG, PNG o WebP.',
    };
  }

  if (typeof input.dataBase64 !== 'string' || input.dataBase64.trim().length === 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'El contenido de la imagen es obligatorio.',
    };
  }

  const { base64Body, declaredDataUrlMime } = stripDataUrlPrefix(input.dataBase64);
  if (declaredDataUrlMime) {
    const normalizedDataMime =
      declaredDataUrlMime === 'image/jpg' ? 'image/jpeg' : declaredDataUrlMime;
    if (normalizedDataMime !== normalizedMime) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: 'El tipo MIME declarado no coincide con el contenido codificado de la imagen.',
      };
    }
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64Body) || base64Body.length % 4 !== 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'La imagen codificada no tiene un formato base64 válido.',
    };
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length === 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'El archivo de imagen está vacío.',
    };
  }

  if (buffer.length > MAX_PROPERTY_IMAGE_BYTES) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'La imagen supera el límite máximo permitido de 2 MB.',
    };
  }

  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'El archivo no corresponde a una imagen válida en formato JPG, PNG o WebP.',
    };
  }

  if (detectedMime !== normalizedMime) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'El contenido real de la imagen no coincide con el tipo de archivo declarado.',
    };
  }

  const safeMime = normalizedMime as AllowedPropertyImageMime;
  const rawFileName = typeof input.fileName === 'string' ? input.fileName.trim() : '';
  const extension = MIME_TO_EXTENSION[safeMime];
  const fileName = rawFileName.length > 0 ? rawFileName.slice(0, 140) : `portada.${extension}`;

  return {
    ok: true,
    buffer,
    mimeType: safeMime,
    extension,
    sizeBytes: buffer.length,
    fileName,
  };
}

export function buildPropertyCoverObjectPath(
  propiedadId: string,
  extension: 'jpg' | 'png' | 'webp'
): string {
  const safeId = propiedadId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `properties/${safeId}/${Date.now()}-${randomUUID()}.${extension}`;
}

export interface IPropertyImageStorage {
  isConfigured(): boolean;
  upload(objectPath: string, buffer: Buffer, mimeType: AllowedPropertyImageMime): Promise<void>;
  remove(objectPath: string): Promise<void>;
  createSignedUrl(objectPath: string, expiresInSeconds?: number): Promise<string | null>;
  createSignedUrls(objectPaths: string[], expiresInSeconds?: number): Promise<Map<string, string>>;
}

function encodeStoragePath(objectPath: string): string {
  return objectPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function resolveSignedUrl(baseUrl: string, rawSignedUrl: string | null | undefined): string | null {
  if (!rawSignedUrl || typeof rawSignedUrl !== 'string') return null;
  if (/^https?:\/\//i.test(rawSignedUrl)) return rawSignedUrl;
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedRelative = rawSignedUrl.startsWith('/') ? rawSignedUrl : `/${rawSignedUrl}`;
  if (normalizedRelative.startsWith('/storage/v1')) {
    return `${normalizedBase}${normalizedRelative}`;
  }
  return `${normalizedBase}/storage/v1${normalizedRelative}`;
}

export class SupabasePropertyImageStorage implements IPropertyImageStorage {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly bucket: string;

  constructor(config: {
    supabaseUrl?: string;
    serviceRoleKey?: string;
    bucket?: string;
  }) {
    this.baseUrl = (config.supabaseUrl || '').trim().replace(/\/+$/, '');
    this.serviceRoleKey = (config.serviceRoleKey || '').trim();
    this.bucket = (config.bucket || DEFAULT_PROPERTY_IMAGES_BUCKET).trim() || DEFAULT_PROPERTY_IMAGES_BUCKET;
  }

  public isConfigured(): boolean {
    return this.baseUrl.length > 0 && this.serviceRoleKey.length > 0;
  }

  private getAuthHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
    };
  }

  public async upload(
    objectPath: string,
    buffer: Buffer,
    mimeType: AllowedPropertyImageMime
  ): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error('Supabase Storage no está configurado en el backend.');
    }

    const encodedBucket = encodeURIComponent(this.bucket);
    const encodedPath = encodeStoragePath(objectPath);
    const url = `${this.baseUrl}/storage/v1/object/${encodedBucket}/${encodedPath}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...this.getAuthHeaders(),
        'Content-Type': mimeType,
        'x-upsert': 'false',
        'cache-control': '3600',
      },
      body: new Uint8Array(buffer),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(`Error al subir imagen a Supabase Storage (${response.status}): ${details}`);
    }
  }

  public async remove(objectPath: string): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error('Supabase Storage no está configurado en el backend.');
    }

    const encodedBucket = encodeURIComponent(this.bucket);
    const url = `${this.baseUrl}/storage/v1/object/${encodedBucket}`;

    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        ...this.getAuthHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prefixes: [objectPath] }),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(`Error al eliminar imagen de Supabase Storage (${response.status}): ${details}`);
    }
  }

  public async createSignedUrl(
    objectPath: string,
    expiresInSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS
  ): Promise<string | null> {
    if (!this.isConfigured() || !objectPath) return null;

    const encodedBucket = encodeURIComponent(this.bucket);
    const encodedPath = encodeStoragePath(objectPath);
    const url = `${this.baseUrl}/storage/v1/object/sign/${encodedBucket}/${encodedPath}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...this.getAuthHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(`Error al firmar URL en Supabase Storage (${response.status}): ${details}`);
    }

    const data = (await response.json()) as { signedURL?: string; signedUrl?: string };
    return resolveSignedUrl(this.baseUrl, data.signedURL ?? data.signedUrl);
  }

  public async createSignedUrls(
    objectPaths: string[],
    expiresInSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const uniquePaths = Array.from(new Set(objectPaths.filter((p) => typeof p === 'string' && p.length > 0)));
    if (!this.isConfigured() || uniquePaths.length === 0) {
      return result;
    }

    const encodedBucket = encodeURIComponent(this.bucket);
    const url = `${this.baseUrl}/storage/v1/object/sign/${encodedBucket}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...this.getAuthHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expiresIn: expiresInSeconds,
        paths: uniquePaths,
      }),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new Error(`Error al firmar URLs en lote en Supabase Storage (${response.status}): ${details}`);
    }

    const items = (await response.json()) as Array<{
      path?: string;
      signedURL?: string | null;
      signedUrl?: string | null;
      error?: string | null;
    }>;

    if (Array.isArray(items)) {
      for (const item of items) {
        if (!item?.path) continue;
        const resolved = resolveSignedUrl(this.baseUrl, item.signedURL ?? item.signedUrl);
        if (resolved) {
          result.set(item.path, resolved);
        }
      }
    }

    return result;
  }
}

export function createSupabasePropertyImageStorageFromEnv(): IPropertyImageStorage {
  return new SupabasePropertyImageStorage({
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    bucket: process.env.SUPABASE_STORAGE_BUCKET || DEFAULT_PROPERTY_IMAGES_BUCKET,
  });
}
