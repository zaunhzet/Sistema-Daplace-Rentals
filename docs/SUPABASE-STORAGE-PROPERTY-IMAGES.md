# Configuración de Supabase Storage — Fotos de Portada de Propiedades

Este documento describe la configuración requerida para almacenar las fotos de portada de propiedades utilizando **Supabase Storage (Plan Free)** sin servicios adicionales ni transformaciones pagas.

## 1. Arquitectura y restricciones Free-Tier

- **Bucket privado:** `property-images` (sin acceso público directo).
- **Referencia en PostgreSQL:** solo se guarda el *object path* en `propiedades.imagenPortadaPath` (`String?`).
- **Compresión en navegador:** el frontend redimensiona (máx. 1280 px) y comprime la imagen en `<canvas>` antes de enviarla, apuntando a **200–300 KB** en WebP (o JPEG como respaldo).
- **Límite de archivo:** máximo **2 MB**, formatos permitidos **JPG (`image/jpeg`)**, **PNG (`image/png`)** y **WebP (`image/webp`)** validados en frontend y por *magic bytes* en backend.
- **Sin Supabase Image Transformations:** no se utilizan parámetros `transform` al generar URLs firmadas; todas las operaciones usan endpoints estándar del plan Free.
- **Credenciales solo en backend:** `SUPABASE_SERVICE_ROLE_KEY` jamás se expone al frontend (`VITE_*`). El backend firma URLs temporales (`POST /storage/v1/object/sign/...`) solo para usuarios autenticados y autorizados.

---

## 2. Creación manual del bucket en Supabase (cuando el equipo despliegue)

1. Ingresar al proyecto en Supabase Dashboard → **Storage** → **New bucket**.
2. Configurar:
   - **Name:** `property-images`
   - **Public bucket:** **Desactivado (Private)**
   - **File size limit:** `2 MB` (`2097152` bytes)
   - **Allowed MIME types:** `image/jpeg`, `image/png`, `image/webp`
3. No es necesario crear políticas RLS públicas porque toda lectura, subida y borrado se realiza exclusivamente desde el backend con `SUPABASE_SERVICE_ROLE_KEY`.

---

## 3. Variables de entorno en Backend (Vercel / Servidor API)

Configurar únicamente en el proyecto **backend** (nunca en el frontend):

| Variable | Requerida | Valor de ejemplo / descripción |
| --- | --- | --- |
| `SUPABASE_URL` | Sí | URL base del proyecto Supabase (`https://<project-ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Sí | Clave `service_role` del proyecto Supabase (secreta, solo backend) |
| `SUPABASE_STORAGE_BUCKET` | Opcional | Nombre del bucket privado. Por defecto: `property-images` |

Si `SUPABASE_URL` o `SUPABASE_SERVICE_ROLE_KEY` no están configuradas:
- El listado y detalle de propiedades continúan funcionando normalmente devolviendo `imagenPortadaUrl: null`.
- La carga o eliminación de fotos responde `503 STORAGE_NOT_CONFIGURED`.

---

## 4. Migración de base de datos

La migración `backend/prisma/migrations/20261129000000_add_property_cover_image/migration.sql` es **aditiva**:

```sql
ALTER TABLE "propiedades" ADD COLUMN "imagenPortadaPath" TEXT;
```

No modifica ni elimina datos históricos: todas las propiedades existentes conservan sus registros intactos con `imagenPortadaPath = NULL` y muestran un placeholder visual en la interfaz hasta que se les cargue una foto.
