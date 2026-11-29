export const MAX_COVER_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const TARGET_COVER_IMAGE_MIN_BYTES = 200 * 1024;
export const TARGET_COVER_IMAGE_MAX_BYTES = 300 * 1024;
export const MAX_COVER_IMAGE_DIMENSION = 1280;

export const ALLOWED_COVER_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedCoverImageType = (typeof ALLOWED_COVER_IMAGE_TYPES)[number];

export interface CoverImageFileValidation {
  ok: true;
  mimeType: AllowedCoverImageType;
}

export interface CoverImageFileValidationError {
  ok: false;
  message: string;
}

export function normalizeCoverImageMime(type: string, fileName?: string): string {
  const cleanType = (type || '').trim().toLowerCase();
  if (cleanType === 'image/jpg') return 'image/jpeg';
  if (cleanType.length > 0) return cleanType;

  const lowerName = (fileName || '').trim().toLowerCase();
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  return '';
}

export function validateCoverImageFile(file: {
  type: string;
  size: number;
  name?: string;
}): CoverImageFileValidation | CoverImageFileValidationError {
  const mimeType = normalizeCoverImageMime(file.type, file.name);
  if (!ALLOWED_COVER_IMAGE_TYPES.includes(mimeType as AllowedCoverImageType)) {
    return {
      ok: false,
      message: 'Formato no válido. Selecciona una imagen JPG, PNG o WebP.',
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      message: 'El archivo seleccionado está vacío.',
    };
  }

  if (file.size > MAX_COVER_IMAGE_BYTES) {
    return {
      ok: false,
      message: 'La imagen supera el máximo permitido de 2 MB.',
    };
  }

  return {
    ok: true,
    mimeType: mimeType as AllowedCoverImageType,
  };
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension: number = MAX_COVER_IMAGE_DIMENSION
): { width: number; height: number } {
  if (width <= 0 || height <= 0 || maxDimension <= 0) {
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }
  const longestSide = Math.max(width, height);
  if (longestSide <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / longestSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function selectCompressionQualitySteps(): number[] {
  return [0.84, 0.74, 0.64, 0.54, 0.44, 0.36];
}

export function formatFileSizeKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export interface CompressedCoverImageResult {
  fileName: string;
  mimeType: AllowedCoverImageType;
  dataBase64: string;
  previewUrl: string;
  originalBytes: number;
  compressedBytes: number;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer la imagen procesada.'));
      }
    };
    reader.onerror = () => reject(new Error('No se pudo leer la imagen procesada.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: AllowedCoverImageType,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function loadHtmlImage(srcUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo decodificar la imagen seleccionada.'));
    img.src = srcUrl;
  });
}

function buildOutputFileName(originalName: string, mimeType: AllowedCoverImageType): string {
  const baseName = originalName.replace(/\.[^.]+$/, '').trim() || 'portada';
  const ext = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/png' ? 'png' : 'jpg';
  return `${baseName}.${ext}`;
}

export async function compressCoverImageForUpload(
  file: File
): Promise<CompressedCoverImageResult> {
  const validation = validateCoverImageFile({
    type: file.type,
    size: file.size,
    name: file.name,
  });

  if (!validation.ok) {
    throw new Error(validation.message);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const { width, height } = computeScaledDimensions(img.naturalWidth, img.naturalHeight);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('El navegador no pudo preparar el lienzo para optimizar la imagen.');
    }

    ctx.drawImage(img, 0, 0, width, height);

    const qualitySteps = selectCompressionQualitySteps();
    let bestBlob: Blob | null = null;
    let outputMime: AllowedCoverImageType = 'image/webp';

    // Preferir WebP (compatible con navegadores modernos y reduce peso a 200-300 KB sin pérdida visual notoria)
    for (const quality of qualitySteps) {
      const candidate = await canvasToBlob(canvas, 'image/webp', quality);
      if (!candidate || candidate.type !== 'image/webp') {
        break;
      }
      bestBlob = candidate;
      outputMime = 'image/webp';
      if (candidate.size <= TARGET_COVER_IMAGE_MAX_BYTES) {
        break;
      }
    }

    // Fallback a JPEG si WebP no está soportado por canvas.toBlob o quedó demasiado grande
    if (!bestBlob || bestBlob.size > TARGET_COVER_IMAGE_MAX_BYTES) {
      for (const quality of qualitySteps) {
        const jpegCandidate = await canvasToBlob(canvas, 'image/jpeg', quality);
        if (!jpegCandidate) break;
        if (!bestBlob || jpegCandidate.size < bestBlob.size) {
          bestBlob = jpegCandidate;
          outputMime = 'image/jpeg';
        }
        if (jpegCandidate.size <= TARGET_COVER_IMAGE_MAX_BYTES) {
          break;
        }
      }
    }

    // Si el archivo original ya es más liviano que el recomprimido y cumple el límite objetivo, conservar el original
    const chosenBlob =
      !bestBlob || (file.size <= TARGET_COVER_IMAGE_MAX_BYTES && file.size <= bestBlob.size)
        ? file
        : bestBlob;

    if (chosenBlob.size > MAX_COVER_IMAGE_BYTES) {
      throw new Error('No se pudo reducir la imagen por debajo del límite de 2 MB.');
    }

    const finalMime =
      chosenBlob === file
        ? validation.mimeType
        : ((normalizeCoverImageMime(chosenBlob.type) || outputMime) as AllowedCoverImageType);

    const dataUrl = await readBlobAsDataUrl(chosenBlob);
    const commaIdx = dataUrl.indexOf(',');
    const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

    return {
      fileName: buildOutputFileName(file.name || 'portada', finalMime),
      mimeType: finalMime,
      dataBase64,
      previewUrl: dataUrl,
      originalBytes: file.size,
      compressedBytes: chosenBlob.size,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
