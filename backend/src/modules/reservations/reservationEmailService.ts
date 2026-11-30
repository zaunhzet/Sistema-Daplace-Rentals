import type {
  EstadoEnvioCorreo,
  NotificacionCorreo,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../shared/audit.js';
import type { EmailService } from '../../shared/email/emailService.js';
import {
  buildReservationSummaryEmail,
  type ReservationSummaryEmailInput,
} from '../../shared/email/templates/reservationSummaryTemplate.js';

export interface SerializedEmailNotification {
  id: string;
  reservaId: string;
  tipo: 'RESUMEN_RESERVA';
  origen: string;
  destinatario: string | null;
  asunto: string;
  estado: EstadoEnvioCorreo;
  proveedor: string | null;
  proveedorMensajeId: string | null;
  errorMensaje: string | null;
  intentos: number;
  enviadoEn: string | null;
  creadoEn: string;
}

export function serializeEmailNotification(
  row: NotificacionCorreo
): SerializedEmailNotification {
  return {
    id: row.id,
    reservaId: row.reservaId,
    tipo: row.tipo,
    origen: row.origen,
    destinatario: row.destinatario ?? null,
    asunto: row.asunto,
    estado: row.estado,
    proveedor: row.proveedor ?? null,
    proveedorMensajeId: row.proveedorMensajeId ?? null,
    errorMensaje: row.errorMensaje ?? null,
    intentos: row.intentos,
    enviadoEn: row.enviadoEn ? row.enviadoEn.toISOString() : null,
    creadoEn: row.creadoEn.toISOString(),
  };
}

export function buildAutomaticEmailIdempotencyKey(reservaId: string): string {
  return `reserva-resumen-creacion-${reservaId}`;
}

export class ReservationEmailService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly emailService: EmailService
  ) {}

  private async loadReservationForEmail(reservaId: string): Promise<{
    recipientEmail: string | null;
    emailInput: ReservationSummaryEmailInput;
  } | null> {
    const reserva = await this.prisma.reserva.findUnique({
      where: { id: reservaId },
      include: {
        propiedad: {
          select: { id: true, nombre: true, direccion: true },
        },
        huesped: {
          select: { id: true, nombreCompleto: true, email: true },
        },
        pagos: {
          where: { estado: { not: 'RECHAZADO' } },
          orderBy: [{ fechaPago: 'asc' }, { creadoEn: 'asc' }],
          select: {
            monto: true,
            moneda: true,
            concepto: true,
            metodoPago: true,
            estado: true,
            fechaPago: true,
          },
        },
      },
    });

    if (!reserva) {
      return null;
    }

    const rawEmail = reserva.huesped.email?.trim() || '';
    const recipientEmail = rawEmail.length > 0 ? rawEmail : null;

    return {
      recipientEmail,
      emailInput: {
        id: reserva.id,
        codigo: reserva.codigo,
        estado: reserva.estado,
        origen: reserva.origen,
        propiedadNombre: reserva.propiedad.nombre,
        propiedadDireccion: reserva.propiedad.direccion,
        huespedNombre: reserva.huesped.nombreCompleto,
        ingreso: reserva.ingreso.toISOString().slice(0, 10),
        salida: reserva.salida.toISOString().slice(0, 10),
        noches: reserva.noches,
        cantidadHuespedes: reserva.cantidadHuespedes,
        horaCheckIn: reserva.horaCheckIn,
        horaCheckOut: reserva.horaCheckOut,
        montoAcordado: Number(reserva.montoAcordado),
        moneda: reserva.moneda,
        pagos: reserva.pagos.map((p) => ({
          monto: Number(p.monto),
          moneda: p.moneda,
          concepto: p.concepto,
          metodoPago: p.metodoPago,
          estado: p.estado,
          fechaPago: p.fechaPago.toISOString().slice(0, 10),
        })),
      },
    };
  }

  public async getLatestNotification(
    reservaId: string
  ): Promise<SerializedEmailNotification | null> {
    const latest = await this.prisma.notificacionCorreo.findFirst({
      where: { reservaId },
      orderBy: [{ creadoEn: 'desc' }],
    });
    return latest ? serializeEmailNotification(latest) : null;
  }

  /**
   * Envía automáticamente el resumen tras crear la reserva.
   * Garantiza idempotencia con `claveIdempotencia` para evitar envíos automáticos duplicados.
   * Nunca lanza error por fallos de correo o ausencia de correo del huésped.
   */
  public async sendCreationSummary(
    reservaId: string
  ): Promise<{ notification: SerializedEmailNotification; duplicateSkipped: boolean } | null> {
    const claveIdempotencia = buildAutomaticEmailIdempotencyKey(reservaId);

    const existing = await this.prisma.notificacionCorreo.findUnique({
      where: { claveIdempotencia },
    });
    if (existing) {
      return {
        notification: serializeEmailNotification(existing),
        duplicateSkipped: true,
      };
    }

    const loaded = await this.loadReservationForEmail(reservaId);
    if (!loaded) {
      return null;
    }

    const { recipientEmail, emailInput } = loaded;
    const built = buildReservationSummaryEmail(emailInput);

    let record: NotificacionCorreo;
    try {
      record = await this.prisma.notificacionCorreo.create({
        data: {
          reservaId,
          tipo: 'RESUMEN_RESERVA',
          origen: 'AUTOMATICO',
          claveIdempotencia,
          destinatario: recipientEmail,
          asunto: built.subject,
          estado: recipientEmail ? 'PENDIENTE' : 'OMITIDO_SIN_CORREO',
          proveedor: recipientEmail ? this.emailService.getProviderName() : null,
          intentos: 0,
          errorMensaje: recipientEmail
            ? null
            : 'El huésped no tiene correo electrónico registrado.',
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const raced = await this.prisma.notificacionCorreo.findUnique({
          where: { claveIdempotencia },
        });
        if (raced) {
          return {
            notification: serializeEmailNotification(raced),
            duplicateSkipped: true,
          };
        }
      }
      throw err;
    }

    if (!recipientEmail) {
      return {
        notification: serializeEmailNotification(record),
        duplicateSkipped: false,
      };
    }

    try {
      const sent = await this.emailService.send({
        to: recipientEmail,
        subject: built.subject,
        html: built.html,
        text: built.text,
        tags: [
          { name: 'type', value: 'reservation_summary' },
          { name: 'origin', value: 'automatic' },
        ],
      });

      const updated = await this.prisma.notificacionCorreo.update({
        where: { id: record.id },
        data: {
          estado: 'ENVIADO',
          destinatario: sent.deliveredTo ?? recipientEmail,
          proveedor: sent.provider,
          proveedorMensajeId: sent.messageId,
          intentos: 1,
          enviadoEn: new Date(),
          errorMensaje: null,
        },
      });

      return {
        notification: serializeEmailNotification(updated),
        duplicateSkipped: false,
      };
    } catch (err: any) {
      const errorMsg =
        err instanceof Error ? err.message.slice(0, 500) : 'Error al enviar correo al huésped.';

      const failed = await this.prisma.notificacionCorreo.update({
        where: { id: record.id },
        data: {
          estado: 'FALLIDO',
          proveedor: this.emailService.getProviderName(),
          intentos: 1,
          errorMensaje: errorMsg,
        },
      });

      return {
        notification: serializeEmailNotification(failed),
        duplicateSkipped: false,
      };
    }
  }

  /**
   * Reenvía manualmente el resumen actualizado desde el detalle de la reserva.
   */
  public async resendSummary(
    reservaId: string,
    actorEmail: string,
    requestId?: string
  ): Promise<
    | { ok: true; notification: SerializedEmailNotification }
    | {
        ok: false;
        reason: 'NOT_FOUND' | 'NO_EMAIL' | 'SEND_FAILED';
        message: string;
        notification?: SerializedEmailNotification;
      }
  > {
    const loaded = await this.loadReservationForEmail(reservaId);
    if (!loaded) {
      return {
        ok: false,
        reason: 'NOT_FOUND',
        message: `Reserva no encontrada con ID "${reservaId}".`,
      };
    }

    const { recipientEmail, emailInput } = loaded;
    const built = buildReservationSummaryEmail(emailInput);

    if (!recipientEmail) {
      const omitted = await this.prisma.$transaction(async (tx) => {
        const created = await tx.notificacionCorreo.create({
          data: {
            reservaId,
            tipo: 'RESUMEN_RESERVA',
            origen: 'MANUAL',
            claveIdempotencia: null,
            destinatario: null,
            asunto: built.subject,
            estado: 'OMITIDO_SIN_CORREO',
            intentos: 0,
            errorMensaje: 'El huésped no tiene correo electrónico registrado.',
          },
        });

        await recordAuditEvent(tx, {
          entidad: 'Reserva',
          entidadId: reservaId,
          accion: 'REENVIAR_RESUMEN_RESERVA',
          actor: actorEmail,
          motivo: 'Intento de reenvío omitido: huésped sin correo electrónico registrado',
          detalles: { estado: 'OMITIDO_SIN_CORREO' },
          requestId,
        });

        return created;
      });

      return {
        ok: false,
        reason: 'NO_EMAIL',
        message:
          'El huésped no tiene un correo electrónico registrado. Actualiza su ficha para poder enviarle el resumen.',
        notification: serializeEmailNotification(omitted),
      };
    }

    try {
      const sent = await this.emailService.send({
        to: recipientEmail,
        subject: built.subject,
        html: built.html,
        text: built.text,
        tags: [
          { name: 'type', value: 'reservation_summary' },
          { name: 'origin', value: 'manual' },
        ],
      });

      const saved = await this.prisma.$transaction(async (tx) => {
        const effectiveRecipient = sent.deliveredTo ?? recipientEmail;
        const created = await tx.notificacionCorreo.create({
          data: {
            reservaId,
            tipo: 'RESUMEN_RESERVA',
            origen: 'MANUAL',
            claveIdempotencia: null,
            destinatario: effectiveRecipient,
            asunto: built.subject,
            estado: 'ENVIADO',
            proveedor: sent.provider,
            proveedorMensajeId: sent.messageId,
            intentos: 1,
            enviadoEn: new Date(),
            errorMensaje: null,
          },
        });

        await recordAuditEvent(tx, {
          entidad: 'Reserva',
          entidadId: reservaId,
          accion: 'REENVIAR_RESUMEN_RESERVA',
          actor: actorEmail,
          motivo: sent.redirectedFrom
            ? `Resumen de reserva redirigido por prueba a ${effectiveRecipient} (original: ${sent.redirectedFrom})`
            : `Resumen de reserva enviado por correo a ${effectiveRecipient}`,
          detalles: {
            estado: 'ENVIADO',
            destinatario: effectiveRecipient,
            destinatarioOriginal: sent.redirectedFrom ?? recipientEmail,
            redirigidoPrueba: Boolean(sent.redirectedFrom),
            proveedor: sent.provider,
            proveedorMensajeId: sent.messageId,
          },
          requestId,
        });

        return created;
      });

      return {
        ok: true,
        notification: serializeEmailNotification(saved),
      };
    } catch (err: any) {
      const errorMsg =
        err instanceof Error ? err.message.slice(0, 500) : 'Error al reenviar correo al huésped.';

      const failed = await this.prisma.$transaction(async (tx) => {
        const created = await tx.notificacionCorreo.create({
          data: {
            reservaId,
            tipo: 'RESUMEN_RESERVA',
            origen: 'MANUAL',
            claveIdempotencia: null,
            destinatario: recipientEmail,
            asunto: built.subject,
            estado: 'FALLIDO',
            proveedor: this.emailService.getProviderName(),
            intentos: 1,
            errorMensaje: errorMsg,
          },
        });

        await recordAuditEvent(tx, {
          entidad: 'Reserva',
          entidadId: reservaId,
          accion: 'REENVIAR_RESUMEN_RESERVA',
          actor: actorEmail,
          motivo: 'Fallo al reenviar resumen de reserva por correo',
          detalles: {
            estado: 'FALLIDO',
            destinatario: recipientEmail,
            errorMensaje: errorMsg,
          },
          requestId,
        });

        return created;
      });

      return {
        ok: false,
        reason: 'SEND_FAILED',
        message: `No se pudo enviar el correo al huésped: ${errorMsg}`,
        notification: serializeEmailNotification(failed),
      };
    }
  }
}
