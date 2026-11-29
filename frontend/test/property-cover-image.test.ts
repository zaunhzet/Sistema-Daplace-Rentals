import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { propertyService } from '../src/features/properties/services/propertyService';
import {
  MAX_COVER_IMAGE_BYTES,
  computeScaledDimensions,
  formatFileSizeKb,
  selectCompressionQualitySteps,
  validateCoverImageFile,
} from '../src/features/properties/utils/imageCompression';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Property Cover Image — Frontend Compression Helpers & Mock Service', () => {
  beforeEach(() => {
    propertyService.reset();
  });

  describe('validateCoverImageFile', () => {
    it('acepta JPG, PNG y WebP dentro del límite de 2 MB', () => {
      assert.deepEqual(
        validateCoverImageFile({ type: 'image/jpeg', size: 150_000, name: 'sala.jpg' }),
        { ok: true, mimeType: 'image/jpeg' }
      );
      assert.deepEqual(
        validateCoverImageFile({ type: 'image/png', size: 400_000, name: 'fachada.png' }),
        { ok: true, mimeType: 'image/png' }
      );
      assert.deepEqual(
        validateCoverImageFile({ type: 'image/webp', size: MAX_COVER_IMAGE_BYTES, name: 'vista.webp' }),
        { ok: true, mimeType: 'image/webp' }
      );
    });

    it('rechaza formatos distintos de JPG/PNG/WebP', () => {
      const gifResult = validateCoverImageFile({ type: 'image/gif', size: 10_000, name: 'anim.gif' });
      assert.equal(gifResult.ok, false);

      const svgResult = validateCoverImageFile({ type: 'image/svg+xml', size: 5_000, name: 'logo.svg' });
      assert.equal(svgResult.ok, false);
    });

    it('rechaza archivos mayores a 2 MB o vacíos', () => {
      const tooBig = validateCoverImageFile({
        type: 'image/jpeg',
        size: MAX_COVER_IMAGE_BYTES + 1,
        name: 'pesada.jpg',
      });
      assert.equal(tooBig.ok, false);

      const empty = validateCoverImageFile({
        type: 'image/png',
        size: 0,
        name: 'vacia.png',
      });
      assert.equal(empty.ok, false);
    });
  });

  describe('computeScaledDimensions & helpers', () => {
    it('mantiene dimensiones menores o iguales al máximo', () => {
      assert.deepEqual(computeScaledDimensions(800, 600, 1280), { width: 800, height: 600 });
    });

    it('escala proporcionalmente imágenes horizontales y verticales al máximo permitido', () => {
      assert.deepEqual(computeScaledDimensions(2560, 1280, 1280), { width: 1280, height: 640 });
      assert.deepEqual(computeScaledDimensions(1000, 2000, 1280), { width: 640, height: 1280 });
    });

    it('provee pasos decrecientes de calidad y formato legible de tamaño', () => {
      const steps = selectCompressionQualitySteps();
      assert.ok(steps.length >= 4);
      assert.ok(steps[0] > steps[steps.length - 1]);
      assert.equal(formatFileSizeKb(245 * 1024), '245 KB');
    });
  });

  describe('MockPropertyService cover photo lifecycle', () => {
    it('carga, reemplaza y elimina la foto de portada en modo mock', async () => {
      const uploaded = await propertyService.uploadPropertyCoverImage('prop-01', {
        fileName: 'sala.png',
        mimeType: 'image/png',
        dataBase64: TINY_PNG_BASE64,
      });

      assert.ok(uploaded.imagenPortadaPath?.includes('prop-01'));
      assert.ok(uploaded.imagenPortadaUrl?.startsWith('data:image/png;base64,'));

      const replaced = await propertyService.uploadPropertyCoverImage('prop-01', {
        fileName: 'terraza.webp',
        mimeType: 'image/webp',
        dataBase64: TINY_PNG_BASE64,
        previewUrl: 'data:image/webp;base64,' + TINY_PNG_BASE64,
      });

      assert.ok(replaced.imagenPortadaPath?.endsWith('.webp'));
      assert.notEqual(replaced.imagenPortadaPath, uploaded.imagenPortadaPath);
      assert.ok(replaced.imagenPortadaUrl?.startsWith('data:image/webp;base64,'));

      const removed = await propertyService.removePropertyCoverImage('prop-01');
      assert.equal(removed.imagenPortadaPath, null);
      assert.equal(removed.imagenPortadaUrl, null);
    });

    it('rechaza formato inválido en uploadPropertyCoverImage', async () => {
      await assert.rejects(
        propertyService.uploadPropertyCoverImage('prop-01', {
          fileName: 'malicioso.svg',
          mimeType: 'image/svg+xml' as any,
          dataBase64: TINY_PNG_BASE64,
        }),
        /JPG, PNG o WebP/i
      );
    });
  });
});
