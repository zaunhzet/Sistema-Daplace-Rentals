-- CreateEnum
CREATE TYPE "TipoNotificacionCorreo" AS ENUM ('RESUMEN_RESERVA');

-- CreateEnum
CREATE TYPE "EstadoEnvioCorreo" AS ENUM ('PENDIENTE', 'ENVIADO', 'FALLIDO', 'OMITIDO_SIN_CORREO');

-- CreateTable
CREATE TABLE "notificaciones_correo" (
    "id" TEXT NOT NULL,
    "reservaId" TEXT NOT NULL,
    "tipo" "TipoNotificacionCorreo" NOT NULL DEFAULT 'RESUMEN_RESERVA',
    "origen" TEXT NOT NULL DEFAULT 'AUTOMATICO',
    "claveIdempotencia" TEXT,
    "destinatario" TEXT,
    "asunto" TEXT NOT NULL,
    "estado" "EstadoEnvioCorreo" NOT NULL DEFAULT 'PENDIENTE',
    "proveedor" TEXT,
    "proveedorMensajeId" TEXT,
    "errorMensaje" TEXT,
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "enviadoEn" TIMESTAMPTZ(3),
    "creadoEn" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notificaciones_correo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notificaciones_correo_claveIdempotencia_key" ON "notificaciones_correo"("claveIdempotencia");

-- CreateIndex
CREATE INDEX "notificaciones_correo_reservaId_creadoEn_idx" ON "notificaciones_correo"("reservaId", "creadoEn");

-- CreateIndex
CREATE INDEX "notificaciones_correo_estado_idx" ON "notificaciones_correo"("estado");

-- AddForeignKey
ALTER TABLE "notificaciones_correo" ADD CONSTRAINT "notificaciones_correo_reservaId_fkey" FOREIGN KEY ("reservaId") REFERENCES "reservas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
