import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { buildApp } from '../src/app/app.js';
import { PrismaAuthRepository } from '../src/modules/auth/auth.repository.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { ReservationEmailService } from '../src/modules/reservations/reservationEmailService.js';
import { EmailService } from '../src/shared/email/emailService.js';
import { GmailSmtpEmailProvider } from '../src/shared/email/gmailSmtpEmailProvider.js';
import { MockEmailProvider } from '../src/shared/email/mockEmailProvider.js';
import { buildReservationSummaryEmail } from '../src/shared/email/templates/reservationSummaryTemplate.js';
import {
  createDatabase,
  getRequiredTestDatabaseUrl,
  safeResetTestDatabase,
} from './test-helpers.js';

const testDbUrl = getRequiredTestDatabaseUrl();
const TEST_JWT_SECRET = 'secreto_jwt_super_seguro_para_pruebas_email_notifications_test!';

describe('Notificaciones por Correo de Reservas — Plantilla, Envío Automático, Idempotencia y Reenvío', () => {
  describe('buildReservationSummaryEmail (plantilla HTML responsive)', () => {
    it('diferencia claramente SOLICITADA de CONFIRMADA e incluye todos los datos financieros y de estadía', () => {
      const solicitud = buildReservationSummaryEmail({
        id: 'res-sol-1',
        codigo: 'RSV-000101',
        estado: 'SOLICITADA',
        origen: 'WEB',
        propiedadNombre: 'Departamento Miraflores Vista Mar',
        propiedadDireccion: 'Malecón Balta 740, Miraflores',
        huespedNombre: 'Lucía <script>alert(1)</script> Torres',
        ingreso: '2027-07-10',
        salida: '2027-07-13',
        noches: 3,
        cantidadHuespedes: 4,
        horaCheckIn: '15:00',
        horaCheckOut: '11:00',
        montoAcordado: 900,
        moneda: 'PEN',
        pagos: [],
      });

      assert.match(solicitud.subject, /Solicitud de reserva RSV-000101/);
      assert.match(solicitud.html, /SOLICITUD PENDIENTE DE CONFIRMACIÓN/);
      assert.match(solicitud.html, /aún NO constituye una reserva confirmada/);
      assert.ok(!solicitud.html.includes('<script>alert(1)</script>'), 'Debe escapar HTML dinámico');
      assert.match(solicitud.html, /Departamento Miraflores Vista Mar/);
      assert.match(solicitud.html, /10\/07\/2027/);
      assert.match(solicitud.html, /13\/07\/2027/);
      assert.match(solicitud.html, /15:00/);
      assert.match(solicitud.html, /11:00/);
      assert.match(solicitud.html, /4 huéspedes/);
      assert.match(solicitud.html, /900\.00 \(PEN\)/);

      const confirmada = buildReservationSummaryEmail({
        id: 'res-conf-1',
        codigo: 'RSV-000102',
        estado: 'CONFIRMADA',
        origen: 'DIRECTO',
        propiedadNombre: 'Loft Barranco',
        huespedNombre: 'Carlos Vega',
        ingreso: '2027-08-01',
        salida: '2027-08-04',
        noches: 3,
        cantidadHuespedes: 2,
        horaCheckIn: '14:00',
        horaCheckOut: '12:00',
        montoAcordado: 600,
        moneda: 'USD',
        pagos: [
          {
            monto: 250,
            moneda: 'USD',
            concepto: 'ADELANTO',
            metodoPago: 'TRANSFERENCIA',
            estado: 'CONCILIADO',
            fechaPago: '2027-07-20',
          },
          {
            monto: 100,
            moneda: 'USD',
            concepto: 'SALDO',
            metodoPago: 'TARJETA',
            estado: 'RECHAZADO',
            fechaPago: '2027-07-21',
          },
        ],
      });

      assert.match(confirmada.subject, /Reserva confirmada RSV-000102/);
      assert.match(confirmada.html, /RESERVA CONFIRMADA/);
      assert.ok(!confirmada.html.includes('SOLICITUD PENDIENTE DE CONFIRMACIÓN'));
      assert.match(confirmada.html, /250\.00 \(USD\)/);
      assert.match(confirmada.html, /350\.00 \(USD\)/);
      assert.match(confirmada.text, /Saldo pendiente: \$ 350\.00 \(USD\)/);
    });
  });

  describe('GmailSmtpEmailProvider y redirección EMAIL_TEST_RECIPIENT', () => {
    it('valida credenciales requeridas en GmailSmtpEmailProvider y envía vía transporter SMTP sin sockets reales', async () => {
      const unconfigured = new GmailSmtpEmailProvider({});
      assert.equal(unconfigured.isConfigured(), false);
      await assert.rejects(
        () =>
          unconfigured.send({
            to: 'huesped@example.com',
            subject: 'Prueba',
            html: '<p>Hola</p>',
            text: 'Hola',
          }),
        /Gmail SMTP no está configurado/
      );

      const capturedMailOptions: Array<Record<string, unknown>> = [];
      const gmailProvider = new GmailSmtpEmailProvider({
        user: 'notificaciones.daplace@gmail.com',
        appPassword: 'abcd efgh ijkl mnop',
        from: 'Daplace Rentals <notificaciones.daplace@gmail.com>',
        replyTo: 'soporte@daplace.pe',
        transporter: {
          sendMail: async (mailOptions) => {
            capturedMailOptions.push(mailOptions);
            return { messageId: '<gmail-smtp-001@smtp.gmail.com>' };
          },
        },
      });

      assert.equal(gmailProvider.isConfigured(), true);
      const serviceWithRedirect = new EmailService(gmailProvider, {
        testRecipient: 'zaunhzet@gmail.com',
      });
      assert.equal(serviceWithRedirect.getTestRecipient(), 'zaunhzet@gmail.com');

      const sent = await serviceWithRedirect.send({
        to: 'huesped.real@example.com',
        subject: 'Reserva confirmada RSV-000102',
        html: '<p>Resumen</p>',
        text: 'Resumen',
      });

      assert.equal(sent.provider, 'gmail');
      assert.equal(sent.messageId, '<gmail-smtp-001@smtp.gmail.com>');
      assert.equal(sent.deliveredTo, 'zaunhzet@gmail.com');
      assert.equal(sent.redirectedFrom, 'huesped.real@example.com');
      assert.equal(capturedMailOptions.length, 1);
      assert.equal(capturedMailOptions[0].to, 'zaunhzet@gmail.com');
      assert.equal(capturedMailOptions[0].from, 'Daplace Rentals <notificaciones.daplace@gmail.com>');
      assert.equal(capturedMailOptions[0].replyTo, 'soporte@daplace.pe');
      assert.equal(
        capturedMailOptions[0].subject,
        '[PRUEBA -> huesped.real@example.com] Reserva confirmada RSV-000102'
      );
    });
  });

  describe('Integración Fastify + PostgreSQL (daplace_test)', () => {
    let db: ReturnType<typeof createDatabase>;
    let authRepo: PrismaAuthRepository;
    let mockProvider: MockEmailProvider;
    let emailService: EmailService;
    let app: ReturnType<typeof buildApp>;

    let adminToken: string;
    let operadorToken: string;
    let ownerToken: string;
    let clienteToken: string;

    const propId = 'prop-email-01';
    const guestWithEmailId = 'hue-email-01';
    const guestWithoutEmailId = 'hue-noemail-02';

    before(async () => {
      process.env.ENABLE_DEMO_AUTH_BYPASS = 'false';
      db = createDatabase(testDbUrl);
      authRepo = new PrismaAuthRepository(db.prisma);
      mockProvider = new MockEmailProvider();
      emailService = new EmailService(mockProvider);

      app = buildApp({
        prisma: db.prisma,
        authRepository: authRepo,
        emailService,
        jwtSecret: TEST_JWT_SECRET,
        allowedOrigins: ['http://127.0.0.1:5173', 'http://localhost:5173'],
        secureCookies: false,
        enableRateLimit: false,
      });
      await app.ready();
    });

    after(async () => {
      await app.close();
      await db.close();
    });

    beforeEach(async () => {
      await safeResetTestDatabase(testDbUrl);
      mockProvider.reset();

      const passwordHash = await AuthService.hashPassword('PassEmail2026!');

      const usrAdmin = await db.prisma.usuario.create({
        data: {
          id: 'usr-admin-email',
          nombre: 'Admin Email',
          email: 'admin.email@daplace.pe',
          rol: 'ADMIN',
          activo: true,
        },
      });
      await authRepo.createUser({
        email: 'admin.email@daplace.pe',
        passwordHash,
        nombre: 'Admin Email',
        rol: 'ADMINISTRADOR',
        usuarioId: usrAdmin.id,
      });

      const usrOp = await db.prisma.usuario.create({
        data: {
          id: 'usr-op-email',
          nombre: 'Operador Email',
          email: 'operador.email@daplace.pe',
          rol: 'OPERADOR',
          activo: true,
        },
      });
      await authRepo.createUser({
        email: 'operador.email@daplace.pe',
        passwordHash,
        nombre: 'Operador Email',
        rol: 'OPERADOR',
        usuarioId: usrOp.id,
      });

      const usrOwner = await db.prisma.usuario.create({
        data: {
          id: 'usr-owner-email',
          nombre: 'Propietario Email',
          email: 'owner.email@daplace.pe',
          rol: 'PROPIETARIO',
          activo: true,
        },
      });
      await authRepo.createUser({
        email: 'owner.email@daplace.pe',
        passwordHash,
        nombre: 'Propietario Email',
        rol: 'PROPIETARIO',
        usuarioId: usrOwner.id,
      });

      await authRepo.createUser({
        email: 'cliente.email@daplace.pe',
        passwordHash,
        nombre: 'Cliente Email',
        rol: 'CLIENTE',
      });

      await db.prisma.propiedad.create({
        data: {
          id: propId,
          codigo: 'PRP-000901',
          nombre: 'Suite Ejecutiva Miraflores',
          propietarioId: usrOwner.id,
          direccion: 'Av. Larco 850, Miraflores',
          estadoOperativo: 'OPERATIVA',
          estadoPublicacion: 'PUBLICADA',
          activa: true,
          capacidadHuespedes: 4,
          precioBaseNoche: 300,
          precioLimpieza: 50,
          moneda: 'PEN',
        },
      });

      await db.prisma.huesped.create({
        data: {
          id: guestWithEmailId,
          codigo: 'HSP-000901',
          nombreCompleto: 'Mateo Fernández',
          email: 'mateo.fernandez@example.com',
          telefono: '+51 987 654 321',
        },
      });

      await db.prisma.huesped.create({
        data: {
          id: guestWithoutEmailId,
          codigo: 'HSP-000902',
          nombreCompleto: 'Elena Sin Correo',
          email: null,
          telefono: '+51 911 222 333',
        },
      });

      const login = async (email: string) => {
        const res = await app.inject({
          method: 'POST',
          url: '/auth/login',
          payload: { email, password: 'PassEmail2026!' },
        });
        return JSON.parse(res.body).accessToken as string;
      };

      adminToken = await login('admin.email@daplace.pe');
      operadorToken = await login('operador.email@daplace.pe');
      ownerToken = await login('owner.email@daplace.pe');
      clienteToken = await login('cliente.email@daplace.pe');
    });

    it('1. Envía el resumen automáticamente al crear la reserva y previene envíos automáticos duplicados', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/reservas',
        headers: { authorization: `Bearer ${operadorToken}` },
        payload: {
          propiedadId: propId,
          huespedId: guestWithEmailId,
          ingreso: '2027-09-10',
          salida: '2027-09-13',
          cantidadHuespedes: 3,
          horaCheckIn: '15:00',
          horaCheckOut: '11:00',
          montoAcordado: 950,
          moneda: 'PEN',
          origen: 'WEB',
        },
      });

      assert.equal(createRes.statusCode, 201);
      const created = createRes.json();
      assert.equal(created.huespedEmail, 'mateo.fernandez@example.com');
      assert.ok(created.notificacionCorreo);
      assert.equal(created.notificacionCorreo.estado, 'ENVIADO');
      assert.equal(created.notificacionCorreo.origen, 'AUTOMATICO');
      assert.equal(created.notificacionCorreo.destinatario, 'mateo.fernandez@example.com');

      const sentEmails = mockProvider.getSentEmails();
      assert.equal(sentEmails.length, 1);
      assert.equal(sentEmails[0].to, 'mateo.fernandez@example.com');
      assert.match(sentEmails[0].html, /SOLICITUD PENDIENTE DE CONFIRMACIÓN/);
      assert.match(sentEmails[0].html, /Suite Ejecutiva Miraflores/);
      assert.match(sentEmails[0].html, /950\.00 \(PEN\)/);

      // Reintentar la rutina automática no debe duplicar correos
      const orchestrator = new ReservationEmailService(db.prisma, emailService);
      const [dup1, dup2] = await Promise.all([
        orchestrator.sendCreationSummary(created.id),
        orchestrator.sendCreationSummary(created.id),
      ]);
      assert.equal(dup1?.duplicateSkipped, true);
      assert.equal(dup2?.duplicateSkipped, true);
      assert.equal(mockProvider.getSentEmails().length, 1);

      // Consultar detalle devuelve el estado del último envío
      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/reservas/${created.id}`,
        headers: { authorization: `Bearer ${operadorToken}` },
      });
      assert.equal(detailRes.statusCode, 200);
      assert.equal(detailRes.json().notificacionCorreo.estado, 'ENVIADO');
    });

    it('2. Conserva la reserva ante fallo del proveedor de correo y permite reenviar con saldo y estado confirmados', async () => {
      mockProvider.setFailNext('Resend API 503 temporal');

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/reservas',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          propiedadId: propId,
          huespedId: guestWithEmailId,
          ingreso: '2027-10-05',
          salida: '2027-10-08',
          cantidadHuespedes: 2,
          horaCheckIn: '15:00',
          horaCheckOut: '11:00',
          montoAcordado: 950,
          moneda: 'PEN',
          origen: 'WEB',
        },
      });

      // La reserva NO se pierde si falla el correo
      assert.equal(createRes.statusCode, 201);
      const created = createRes.json();
      assert.equal(created.notificacionCorreo.estado, 'FALLIDO');
      assert.match(created.notificacionCorreo.errorMensaje, /Resend API 503 temporal/);
      assert.equal(mockProvider.getSentEmails().length, 0);

      // Registrar pago y confirmar reserva antes del reenvío manual
      await db.prisma.pago.create({
        data: {
          reservaId: created.id,
          monto: 400,
          moneda: 'PEN',
          concepto: 'ADELANTO',
          metodoPago: 'TRANSFERENCIA',
          referenciaOperacion: 'OP-998877',
          fechaPago: new Date('2027-10-01'),
          estado: 'CONCILIADO',
        },
      });

      const confirmRes = await app.inject({
        method: 'POST',
        url: `/api/reservas/${created.id}/confirmar`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {},
      });
      assert.equal(confirmRes.statusCode, 200);

      // Reenvío manual recupera y refleja estado CONFIRMADA + pagos + saldo
      const resendRes = await app.inject({
        method: 'POST',
        url: `/api/reservas/${created.id}/reenviar-resumen`,
        headers: { authorization: `Bearer ${operadorToken}` },
        payload: {},
      });
      assert.equal(resendRes.statusCode, 200);
      assert.equal(resendRes.json().data.notificacionCorreo.estado, 'ENVIADO');
      assert.equal(resendRes.json().data.notificacionCorreo.origen, 'MANUAL');

      const emails = mockProvider.getSentEmails();
      assert.equal(emails.length, 1);
      assert.match(emails[0].html, /RESERVA CONFIRMADA/);
      assert.match(emails[0].html, /400\.00 \(PEN\)/);
      assert.match(emails[0].html, /550\.00 \(PEN\)/);
    });

    it('3. Si el huésped no tiene correo registra OMITIDO_SIN_CORREO sin bloquear el alta y rechaza reenvío manual con 422', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/reservas',
        headers: { authorization: `Bearer ${operadorToken}` },
        payload: {
          propiedadId: propId,
          huespedId: guestWithoutEmailId,
          ingreso: '2027-11-10',
          salida: '2027-11-12',
          montoAcordado: 650,
          moneda: 'PEN',
          origen: 'WEB',
        },
      });

      assert.equal(createRes.statusCode, 201);
      const created = createRes.json();
      assert.equal(created.notificacionCorreo.estado, 'OMITIDO_SIN_CORREO');
      assert.equal(mockProvider.getSentEmails().length, 0);

      const resendRes = await app.inject({
        method: 'POST',
        url: `/api/reservas/${created.id}/reenviar-resumen`,
        headers: { authorization: `Bearer ${operadorToken}` },
        payload: {},
      });
      assert.equal(resendRes.statusCode, 422);
      assert.equal(resendRes.json().error.code, 'GUEST_EMAIL_MISSING');
      assert.equal(resendRes.json().error.notificacionCorreo.estado, 'OMITIDO_SIN_CORREO');
    });

    it('4. Aplica RBAC en reenvío manual y devuelve 404 para reservas inexistentes', async () => {
      const ownerRes = await app.inject({
        method: 'POST',
        url: '/api/reservas/cualquier-id/reenviar-resumen',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {},
      });
      assert.equal(ownerRes.statusCode, 403);

      const clientRes = await app.inject({
        method: 'POST',
        url: '/api/reservas/cualquier-id/reenviar-resumen',
        headers: { authorization: `Bearer ${clienteToken}` },
        payload: {},
      });
      assert.equal(clientRes.statusCode, 403);

      const notFoundRes = await app.inject({
        method: 'POST',
        url: '/api/reservas/res-inexistente-999/reenviar-resumen',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {},
      });
      assert.equal(notFoundRes.statusCode, 404);
    });

    it('5. Redirige correos hacia EMAIL_TEST_RECIPIENT (zaunhzet@gmail.com) en el flujo de reservas manteniendo idempotencia y auditoría', async () => {
      const redirectedProvider = new MockEmailProvider();
      const redirectedEmailService = new EmailService(redirectedProvider, {
        testRecipient: 'zaunhzet@gmail.com',
      });
      const redirectedApp = buildApp({
        prisma: db.prisma,
        authRepository: authRepo,
        emailService: redirectedEmailService,
        jwtSecret: TEST_JWT_SECRET,
        allowedOrigins: ['http://127.0.0.1:5173', 'http://localhost:5173'],
        secureCookies: false,
        enableRateLimit: false,
      });
      await redirectedApp.ready();

      try {
        const createRes = await redirectedApp.inject({
          method: 'POST',
          url: '/api/reservas',
          headers: { authorization: `Bearer ${operadorToken}` },
          payload: {
            propiedadId: propId,
            huespedId: guestWithEmailId,
            ingreso: '2027-12-01',
            salida: '2027-12-04',
            montoAcordado: 900,
            moneda: 'PEN',
            origen: 'WEB',
          },
        });
        assert.equal(createRes.statusCode, 201);
        const created = createRes.json();
        assert.equal(created.huespedEmail, 'mateo.fernandez@example.com');
        assert.equal(created.notificacionCorreo.estado, 'ENVIADO');
        assert.equal(created.notificacionCorreo.destinatario, 'zaunhzet@gmail.com');

        const sentAuto = redirectedProvider.getSentEmails();
        assert.equal(sentAuto.length, 1);
        assert.equal(sentAuto[0].to, 'zaunhzet@gmail.com');
        assert.match(sentAuto[0].subject, /^\[PRUEBA -> mateo\.fernandez@example\.com\] /);

        // Idempotencia preservada ante reintento automático
        const orchestrator = new ReservationEmailService(db.prisma, redirectedEmailService);
        const dup = await orchestrator.sendCreationSummary(created.id);
        assert.equal(dup?.duplicateSkipped, true);
        assert.equal(redirectedProvider.getSentEmails().length, 1);

        // Reenvío manual también redirige a zaunhzet@gmail.com y audita destinatarioOriginal
        const resendRes = await redirectedApp.inject({
          method: 'POST',
          url: `/api/reservas/${created.id}/reenviar-resumen`,
          headers: { authorization: `Bearer ${operadorToken}` },
          payload: {},
        });
        assert.equal(resendRes.statusCode, 200);
        assert.equal(resendRes.json().data.notificacionCorreo.destinatario, 'zaunhzet@gmail.com');
        assert.equal(redirectedProvider.getSentEmails().length, 2);
        assert.equal(redirectedProvider.getSentEmails()[1].to, 'zaunhzet@gmail.com');

        const auditEvent = await db.prisma.auditoriaEvento.findFirst({
          where: { entidadId: created.id, accion: 'REENVIAR_RESUMEN_RESERVA' },
          orderBy: { creadoEn: 'desc' },
        });
        assert.ok(auditEvent);
        assert.equal((auditEvent.detalles as any).destinatarioOriginal, 'mateo.fernandez@example.com');
        assert.equal((auditEvent.detalles as any).destinatario, 'zaunhzet@gmail.com');
        assert.equal((auditEvent.detalles as any).redirigidoPrueba, true);
      } finally {
        await redirectedApp.close();
      }
    });
  });
});
