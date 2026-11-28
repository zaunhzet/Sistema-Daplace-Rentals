import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { getRequiredTestDatabaseUrl, safeResetTestDatabase, createDatabase } from './test-helpers.js';
import { buildApp } from '../src/app/app.js';
import { PrismaAuthRepository } from '../src/modules/auth/auth.repository.js';
import { AuthService } from '../src/modules/auth/auth.service.js';

const testDbUrl = getRequiredTestDatabaseUrl();
const TEST_JWT_SECRET = 'secreto_jwt_super_seguro_para_pruebas_dashboard_04!';

describe('Dashboard Operativo y Financiero — GET /api/dashboard', () => {
  let db: ReturnType<typeof createDatabase>;
  let repository: PrismaAuthRepository;
  let app: ReturnType<typeof buildApp>;

  let adminToken: string;
  let operadorToken: string;
  let propietarioToken: string;
  let clienteToken: string;
  let ownerUsuarioId: string;
  let adminUsuarioId: string;

  before(async () => {
    db = createDatabase(testDbUrl);
    repository = new PrismaAuthRepository(db.prisma);
    app = buildApp({
      prisma: db.prisma,
      authRepository: repository,
      jwtSecret: TEST_JWT_SECRET,
      allowedOrigins: ['http://127.0.0.1:5173', 'http://localhost:5173'],
      secureCookies: false,
      enableRateLimit: false,
    });
    await app.ready();
  });

  after(async () => {
    await app.close();
    await db.prisma.$disconnect();
  });

  beforeEach(async () => {
    await safeResetTestDatabase(testDbUrl);
    const passwordHash = await AuthService.hashPassword('PassSecure2026!');

    const usrAdmin = await db.prisma.usuario.create({
      data: {
        id: 'usr-admin-dash',
        nombre: 'Admin Dashboard',
        email: 'admin@daplace.pe',
        rol: 'ADMIN',
        activo: true,
      },
    });
    adminUsuarioId = usrAdmin.id;
    await repository.createUser({
      email: 'admin@daplace.pe',
      passwordHash,
      nombre: 'Admin Dashboard',
      rol: 'ADMINISTRADOR',
      usuarioId: usrAdmin.id,
    });

    const usrOp = await db.prisma.usuario.create({
      data: {
        id: 'usr-op-dash',
        nombre: 'Operador Dashboard',
        email: 'operador@daplace.pe',
        rol: 'OPERADOR',
        activo: true,
      },
    });
    await repository.createUser({
      email: 'operador@daplace.pe',
      passwordHash,
      nombre: 'Operador Dashboard',
      rol: 'OPERADOR',
      usuarioId: usrOp.id,
    });

    const usrProp = await db.prisma.usuario.create({
      data: {
        id: 'usr-prop-dash',
        nombre: 'Propietario Dashboard',
        email: 'propietario@daplace.pe',
        rol: 'PROPIETARIO',
        activo: true,
      },
    });
    ownerUsuarioId = usrProp.id;
    await repository.createUser({
      email: 'propietario@daplace.pe',
      passwordHash,
      nombre: 'Propietario Dashboard',
      rol: 'PROPIETARIO',
      usuarioId: usrProp.id,
    });

    await repository.createUser({
      email: 'cliente@daplace.pe',
      passwordHash,
      nombre: 'Cliente Dashboard',
      rol: 'CLIENTE',
    });

    const login = async (email: string) => {
      const resp = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email, password: 'PassSecure2026!' },
      });
      return JSON.parse(resp.body).accessToken as string;
    };

    adminToken = await login('admin@daplace.pe');
    operadorToken = await login('operador@daplace.pe');
    propietarioToken = await login('propietario@daplace.pe');
    clienteToken = await login('cliente@daplace.pe');
  });

  it('1. RBAC estricto: solo ADMIN accede a GET /api/dashboard; los demás roles reciben 401/403', async () => {
    const anonRes = await app.inject({ method: 'GET', url: '/api/dashboard' });
    assert.equal(anonRes.statusCode, 401);

    for (const token of [operadorToken, propietarioToken, clienteToken]) {
      const deniedRes = await app.inject({
        method: 'GET',
        url: '/api/dashboard',
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(deniedRes.statusCode, 403);
    }

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/dashboard',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRes.statusCode, 200);
  });

  it('2. Valida fecha, mes y anio y maneja base vacía sin errores', async () => {
    const badFecha = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-02-30',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badFecha.statusCode, 400);

    const badMes = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-07-05&mes=13&anio=2026',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badMes.statusCode, 400);

    const badAnio = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-07-05&mes=7&anio=1998',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badAnio.statusCode, 400);

    const emptyRes = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-07-05&mes=7&anio=2026',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(emptyRes.statusCode, 200);
    const body = JSON.parse(emptyRes.body).data;

    assert.equal(body.operativoHoy.propiedadesOperativas, 0);
    assert.equal(body.operativoHoy.reservasEnCurso.total, 0);
    assert.equal(body.resumenFinanciero.pagosConciliados.PEN.monto, '0.00');
    assert.equal(body.resumenFinanciero.pagosConciliados.USD.monto, '0.00');
    assert.equal(body.resumenFinanciero.garantiasEnCustodia.esFondoSeparadoDeIngresos, true);
    assert.equal(body.graficos.evolucionDiariaPagos.length, 31);
    assert.equal(body.graficos.distribucionReservas.total, 0);
    assert.deepEqual(body.pendientesAtencion.reservasSolicitadas, []);
    assert.deepEqual(body.pendientesAtencion.pagosPorConciliar, []);
    assert.deepEqual(body.pendientesAtencion.ordenesMantenimientoAbiertas, []);
  });

  it('3. Agrega datos reales con separación PEN/USD, garantías en custodia separadas y precisión decimal', async () => {
    const propOp = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-op',
        nombre: 'Casa Barranco Operativa',
        propietarioId: ownerUsuarioId,
        direccion: 'Jr. Lima 100',
        estadoOperativo: 'OPERATIVA',
        activa: true,
        estadoPublicacion: 'PUBLICADA',
      },
    });
    const propOp2 = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-op-2',
        nombre: 'Suite San Isidro Operativa',
        propietarioId: ownerUsuarioId,
        direccion: 'Av. Conquistadores 150',
        estadoOperativo: 'OPERATIVA',
        activa: true,
        estadoPublicacion: 'PUBLICADA',
      },
    });
    const propMaint = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-maint',
        nombre: 'Loft Miraflores Mantenimiento',
        propietarioId: ownerUsuarioId,
        direccion: 'Av. Pardo 200',
        estadoOperativo: 'EN_MANTENIMIENTO',
        activa: true,
        estadoPublicacion: 'PAUSADA',
      },
    });
    await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-inact',
        nombre: 'Depa Inactivo',
        propietarioId: ownerUsuarioId,
        direccion: 'Av. Arequipa 300',
        estadoOperativo: 'INACTIVA',
        activa: false,
      },
    });

    const guest = await db.prisma.huesped.create({
      data: {
        id: 'guest-dash-01',
        nombreCompleto: 'Valeria Mendoza',
        email: 'valeria@example.com',
      },
    });

    // Llegada hoy (2026-07-05)
    const resLlegada = await db.prisma.reserva.create({
      data: {
        id: 'res-dash-llegada',
        codigo: 'RSV-100001',
        propiedadId: propOp.id,
        huespedId: guest.id,
        ingreso: new Date('2026-07-05'),
        salida: new Date('2026-07-08'),
        noches: 3,
        estado: 'CONFIRMADA',
        montoAcordado: '1500.00',
        moneda: 'PEN',
      },
    });

    // Salida hoy (2026-07-05)
    await db.prisma.reserva.create({
      data: {
        id: 'res-dash-salida',
        codigo: 'RSV-100002',
        propiedadId: propOp.id,
        huespedId: guest.id,
        ingreso: new Date('2026-07-01'),
        salida: new Date('2026-07-05'),
        noches: 4,
        estado: 'CONFIRMADA',
        montoAcordado: '900.00',
        moneda: 'PEN',
      },
    });

    // En curso confirmada (2026-07-02 .. 2026-07-10)
    const resCursoConf = await db.prisma.reserva.create({
      data: {
        id: 'res-dash-curso-conf',
        codigo: 'RSV-100003',
        propiedadId: propOp2.id,
        huespedId: guest.id,
        ingreso: new Date('2026-07-02'),
        salida: new Date('2026-07-10'),
        noches: 8,
        estado: 'CONFIRMADA',
        montoAcordado: '800.00',
        moneda: 'USD',
      },
    });

    // En curso solicitada (pendiente)
    await db.prisma.reserva.create({
      data: {
        id: 'res-dash-curso-sol',
        codigo: 'RSV-100004',
        propiedadId: propMaint.id,
        huespedId: guest.id,
        ingreso: new Date('2026-07-03'),
        salida: new Date('2026-07-09'),
        noches: 6,
        estado: 'SOLICITADA',
        montoAcordado: '1200.00',
        moneda: 'PEN',
      },
    });

    // Cancelada dentro del período (excluida de operatividad, contada en distribución)
    await db.prisma.reserva.create({
      data: {
        id: 'res-dash-cancel',
        codigo: 'RSV-100005',
        propiedadId: propOp.id,
        huespedId: guest.id,
        ingreso: new Date('2026-07-02'),
        salida: new Date('2026-07-07'),
        noches: 5,
        estado: 'CANCELADA',
        montoAcordado: '500.00',
        moneda: 'PEN',
      },
    });

    // Pagos del período 2026-07
    await db.prisma.pago.createMany({
      data: [
        {
          id: 'pay-dash-1',
          reservaId: resLlegada.id,
          monto: '1200.50',
          moneda: 'PEN',
          concepto: 'ADELANTO',
          metodoPago: 'TRANSFERENCIA',
          referenciaOperacion: 'OP-CONC-PEN',
          fechaPago: new Date('2026-07-05'),
          estado: 'CONCILIADO',
        },
        {
          id: 'pay-dash-2',
          reservaId: resCursoConf.id,
          monto: '300.25',
          moneda: 'USD',
          concepto: 'PAGO_TOTAL',
          metodoPago: 'TARJETA',
          referenciaOperacion: 'OP-CONC-USD',
          fechaPago: new Date('2026-07-05'),
          estado: 'CONCILIADO',
        },
        {
          id: 'pay-dash-3',
          reservaId: resLlegada.id,
          monto: '450.75',
          moneda: 'PEN',
          concepto: 'SALDO',
          metodoPago: 'BILLETERA_DIGITAL',
          referenciaOperacion: 'OP-PEND-PEN',
          fechaPago: new Date('2026-07-06'),
          estado: 'PENDIENTE_CONCILIACION',
        },
        {
          id: 'pay-dash-4',
          reservaId: resLlegada.id,
          monto: '999.00',
          moneda: 'PEN',
          concepto: 'OTRO',
          metodoPago: 'EFECTIVO',
          referenciaOperacion: 'OP-RECH-PEN',
          fechaPago: new Date('2026-07-05'),
          estado: 'RECHAZADO',
        },
        {
          id: 'pay-dash-prev-month',
          reservaId: resLlegada.id,
          monto: '500.00',
          moneda: 'PEN',
          concepto: 'ADELANTO',
          metodoPago: 'TRANSFERENCIA',
          referenciaOperacion: 'OP-JUNIO',
          fechaPago: new Date('2026-06-30'),
          estado: 'CONCILIADO',
        },
      ],
    });

    // Gastos del período 2026-07
    await db.prisma.gasto.createMany({
      data: [
        {
          id: 'gas-dash-1',
          propiedadId: propOp.id,
          fechaGasto: new Date('2026-07-04'),
          periodoMes: 7,
          periodoAnio: 2026,
          titulo: 'Limpieza profunda',
          categoria: 'LIMPIEZA',
          monto: '180.00',
          moneda: 'PEN',
          pagadoPor: 'DAPLACE',
          estado: 'APROBADO',
        },
        {
          id: 'gas-dash-2',
          propiedadId: propOp.id,
          fechaGasto: new Date('2026-07-05'),
          periodoMes: 7,
          periodoAnio: 2026,
          titulo: 'Reposición menaje',
          categoria: 'INSUMOS',
          monto: '95.50',
          moneda: 'PEN',
          pagadoPor: 'PROPIETARIO',
          estado: 'REGISTRADO',
        },
        {
          id: 'gas-dash-3',
          propiedadId: propOp.id,
          fechaGasto: new Date('2026-07-05'),
          periodoMes: 7,
          periodoAnio: 2026,
          titulo: 'Gasto duplicado',
          categoria: 'OTROS',
          monto: '50.00',
          moneda: 'PEN',
          pagadoPor: 'DAPLACE',
          estado: 'ANULADO',
        },
      ],
    });

    // Garantías (custodia separada de ingresos)
    await db.prisma.garantia.create({
      data: {
        id: 'gar-dash-pen',
        reservaId: resLlegada.id,
        moneda: 'PEN',
        montoTotal: '800.00',
        estado: 'EN_CUSTODIA',
        movimientos: {
          create: {
            id: 'mov-gar-1',
            tipo: 'RECEPCION',
            monto: '800.00',
            motivo: 'Depósito inicial',
          },
        },
      },
    });
    await db.prisma.garantia.create({
      data: {
        id: 'gar-dash-usd',
        reservaId: resCursoConf.id,
        moneda: 'USD',
        montoTotal: '400.00',
        estado: 'PARCIALMENTE_RETENIDA',
        movimientos: {
          create: [
            {
              id: 'mov-gar-2',
              tipo: 'RECEPCION',
              monto: '400.00',
              motivo: 'Depósito inicial USD',
            },
            {
              id: 'mov-gar-3',
              tipo: 'RETENCION',
              monto: '150.00',
              motivo: 'Daño menor en mobiliario',
            },
          ],
        },
      },
    });

    // Órdenes de trabajo
    await db.prisma.ordenTrabajo.createMany({
      data: [
        {
          id: 'ord-dash-1',
          propiedadId: propMaint.id,
          titulo: 'Reparación aire acondicionado',
          descripcion: 'Revisar compresor',
          tipo: 'REPARACION',
          prioridad: 'URGENTE',
          estado: 'PENDIENTE',
          creadoPorId: adminUsuarioId,
        },
        {
          id: 'ord-dash-2',
          propiedadId: propOp.id,
          titulo: 'Pintura terraza',
          descripcion: 'Retoque humedad',
          tipo: 'PINTURA',
          prioridad: 'MEDIA',
          estado: 'EN_PROGRESO',
          creadoPorId: adminUsuarioId,
        },
        {
          id: 'ord-dash-3',
          propiedadId: propOp.id,
          titulo: 'Limpieza cerrada',
          descripcion: 'Finalizada',
          tipo: 'LIMPIEZA',
          prioridad: 'BAJA',
          estado: 'COMPLETADA',
          creadoPorId: adminUsuarioId,
        },
      ],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-07-05&mes=7&anio=2026',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body).data;

    // Operativo
    assert.equal(data.operativoHoy.propiedadesOperativas, 2);
    assert.equal(data.operativoHoy.propiedadesEnMantenimiento, 1);
    assert.equal(data.operativoHoy.llegadasHoy.total, 1);
    assert.equal(data.operativoHoy.salidasHoy.total, 1);
    assert.equal(data.operativoHoy.reservasEnCurso.total, 2);
    assert.equal(data.operativoHoy.reservasEnCurso.confirmadas, 1);
    assert.equal(data.operativoHoy.reservasEnCurso.solicitadas, 1);
    assert.equal(data.operativoHoy.solicitudesPendientes, 1);
    assert.equal(data.operativoHoy.ordenesAbiertas.total, 2);
    assert.equal(data.operativoHoy.ordenesAbiertas.pendientes, 1);
    assert.equal(data.operativoHoy.ordenesAbiertas.enProgreso, 1);

    // Financiero (monedas separadas, precisión decimal, garantías separadas)
    assert.equal(data.resumenFinanciero.pagosConciliados.PEN.monto, '1200.50');
    assert.equal(data.resumenFinanciero.pagosConciliados.PEN.cantidad, 1);
    assert.equal(data.resumenFinanciero.pagosConciliados.USD.monto, '300.25');
    assert.equal(data.resumenFinanciero.pagosConciliados.USD.cantidad, 1);
    assert.equal(data.resumenFinanciero.pagosPendientes.PEN.monto, '450.75');
    assert.equal(data.resumenFinanciero.pagosPendientes.USD.monto, '0.00');

    assert.equal(data.resumenFinanciero.gastos.aprobados.PEN.monto, '180.00');
    assert.equal(data.resumenFinanciero.gastos.registrados.PEN.monto, '95.50');
    assert.equal(data.resumenFinanciero.gastos.anulados.PEN.monto, '50.00');

    assert.equal(data.resumenFinanciero.garantiasEnCustodia.esFondoSeparadoDeIngresos, true);
    assert.equal(data.resumenFinanciero.garantiasEnCustodia.PEN.monto, '800.00');
    assert.equal(data.resumenFinanciero.garantiasEnCustodia.USD.monto, '250.00');

    // Gráficos
    const dia5 = data.graficos.evolucionDiariaPagos.find((d: any) => d.fecha === '2026-07-05');
    const dia6 = data.graficos.evolucionDiariaPagos.find((d: any) => d.fecha === '2026-07-06');
    assert.equal(dia5.conciliados.PEN, '1200.50');
    assert.equal(dia5.conciliados.USD, '300.25');
    assert.equal(dia6.pendientes.PEN, '450.75');

    assert.equal(data.graficos.distribucionReservas.total, 5);
    assert.equal(data.graficos.distribucionReservas.estados.CONFIRMADA, 3);
    assert.equal(data.graficos.distribucionReservas.estados.SOLICITADA, 1);
    assert.equal(data.graficos.distribucionReservas.estados.CANCELADA, 1);

    // Listas pendientes
    assert.equal(data.pendientesAtencion.reservasSolicitadas.length, 1);
    assert.equal(data.pendientesAtencion.reservasSolicitadas[0].id, 'res-dash-curso-sol');
    assert.equal(data.pendientesAtencion.pagosPorConciliar.length, 1);
    assert.equal(data.pendientesAtencion.pagosPorConciliar[0].id, 'pay-dash-3');
    assert.equal(data.pendientesAtencion.ordenesMantenimientoAbiertas.length, 2);
    assert.equal(data.pendientesAtencion.ordenesMantenimientoAbiertas[0].prioridad, 'URGENTE');
  });

  it('4. Regresión moneda incompatible: rechaza con 409 INCOMPATIBLE_CURRENCY_DATA sin sumar a PEN ni USD', async () => {
    const prop = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-eur',
        nombre: 'Suite Moneda Externa',
        propietarioId: ownerUsuarioId,
        direccion: 'Calle Sol 10',
        estadoOperativo: 'OPERATIVA',
        activa: true,
      },
    });
    const guest = await db.prisma.huesped.create({
      data: {
        id: 'guest-dash-eur',
        nombreCompleto: 'Cliente Europa',
        email: 'eur@example.com',
      },
    });
    const res = await db.prisma.reserva.create({
      data: {
        id: 'res-dash-eur',
        propiedadId: prop.id,
        huespedId: guest.id,
        ingreso: new Date('2026-09-10'),
        salida: new Date('2026-09-15'),
        noches: 5,
        estado: 'CONFIRMADA',
        montoAcordado: '500.00',
        moneda: 'PEN',
      },
    });

    await db.prisma.pago.create({
      data: {
        id: 'pay-dash-eur',
        reservaId: res.id,
        monto: '250.00',
        moneda: 'EUR',
        concepto: 'ADELANTO',
        metodoPago: 'TRANSFERENCIA',
        referenciaOperacion: 'OP-EUR-1',
        fechaPago: new Date('2026-09-12'),
        estado: 'CONCILIADO',
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-09-12&mes=9&anio=2026',
      headers: { authorization: `Bearer ${adminToken}` },
    });

    assert.equal(response.statusCode, 409);
    const body = JSON.parse(response.body);
    assert.equal(body.error.code, 'INCOMPATIBLE_CURRENCY_DATA');
    assert.match(body.error.message, /EUR/);
    assert.deepEqual(body.error.detalles.monedasIncompatibles, ['EUR']);
  });

  it('5. Regresión órdenes abiertas: ordena en Prisma por prioridad, estado y desempate estable antes del límite de 6', async () => {
    const prop = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-orders',
        nombre: 'Edificio Central',
        propietarioId: ownerUsuarioId,
        direccion: 'Av. Principal 500',
        estadoOperativo: 'EN_MANTENIMIENTO',
        activa: true,
      },
    });

    // Crear 7 órdenes más antiguas con prioridad BAJA / MEDIA
    const baseTime = new Date('2026-08-01T08:00:00.000Z').getTime();
    for (let i = 1; i <= 7; i++) {
      await db.prisma.ordenTrabajo.create({
        data: {
          id: `ord-low-${String(i).padStart(2, '0')}`,
          propiedadId: prop.id,
          titulo: `Orden baja ${i}`,
          descripcion: 'Mantenimiento menor',
          tipo: 'OTRO',
          prioridad: i % 2 === 0 ? 'MEDIA' : 'BAJA',
          estado: 'PENDIENTE',
          creadoEn: new Date(baseTime + i * 60_000),
          creadoPorId: adminUsuarioId,
        },
      });
    }

    // Crear 3 órdenes más recientes con mayor prioridad/estado
    const sameUrgentTime = new Date('2026-08-05T10:00:00.000Z');
    await db.prisma.ordenTrabajo.create({
      data: {
        id: 'ord-urg-b',
        propiedadId: prop.id,
        titulo: 'Urgente Pendiente B',
        descripcion: 'Fuga',
        tipo: 'REPARACION',
        prioridad: 'URGENTE',
        estado: 'PENDIENTE',
        creadoEn: sameUrgentTime,
        creadoPorId: adminUsuarioId,
      },
    });
    await db.prisma.ordenTrabajo.create({
      data: {
        id: 'ord-urg-a',
        propiedadId: prop.id,
        titulo: 'Urgente En Progreso',
        descripcion: 'Cortocircuito',
        tipo: 'REPARACION',
        prioridad: 'URGENTE',
        estado: 'EN_PROGRESO',
        creadoEn: new Date('2026-08-05T12:00:00.000Z'),
        creadoPorId: adminUsuarioId,
      },
    });
    await db.prisma.ordenTrabajo.create({
      data: {
        id: 'ord-urg-pend-a',
        propiedadId: prop.id,
        titulo: 'Urgente Pendiente A',
        descripcion: 'Cerradura',
        tipo: 'REPARACION',
        prioridad: 'URGENTE',
        estado: 'PENDIENTE',
        creadoEn: sameUrgentTime,
        creadoPorId: adminUsuarioId,
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-08-06&mes=8&anio=2026',
      headers: { authorization: `Bearer ${adminToken}` },
    });

    assert.equal(response.statusCode, 200);
    const data = JSON.parse(response.body).data;

    assert.equal(data.operativoHoy.ordenesAbiertas.total, 10);
    assert.equal(data.pendientesAtencion.ordenesMantenimientoAbiertas.length, 6);
    assert.deepEqual(
      data.pendientesAtencion.ordenesMantenimientoAbiertas.slice(0, 3).map((o: any) => o.id),
      ['ord-urg-a', 'ord-urg-b', 'ord-urg-pend-a']
    );
  });

  it('6. Regresión reservas en curso: excluye COMPLETADA de reservasEnCurso pero la conserva en salidasHoy y distribución', async () => {
    const prop1 = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-comp-1',
        nombre: 'Propiedad Estadía 1',
        propietarioId: ownerUsuarioId,
        direccion: 'Calle A 1',
        estadoOperativo: 'OPERATIVA',
        activa: true,
      },
    });
    const prop2 = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-comp-2',
        nombre: 'Propiedad Estadía 2',
        propietarioId: ownerUsuarioId,
        direccion: 'Calle B 2',
        estadoOperativo: 'OPERATIVA',
        activa: true,
      },
    });
    const prop3 = await db.prisma.propiedad.create({
      data: {
        id: 'prop-dash-comp-3',
        nombre: 'Propiedad Estadía 3',
        propietarioId: ownerUsuarioId,
        direccion: 'Calle C 3',
        estadoOperativo: 'OPERATIVA',
        activa: true,
      },
    });

    const guest = await db.prisma.huesped.create({
      data: {
        id: 'guest-dash-comp',
        nombreCompleto: 'Andrea Torres',
        email: 'andrea@example.com',
      },
    });

    // Reserva COMPLETADA dentro del intervalo [08-01, 08-10) evaluada el 08-05 -> NO debe contar en reservasEnCurso
    await db.prisma.reserva.create({
      data: {
        id: 'res-comp-mid',
        propiedadId: prop1.id,
        huespedId: guest.id,
        ingreso: new Date('2026-08-01'),
        salida: new Date('2026-08-10'),
        noches: 9,
        estado: 'COMPLETADA',
        montoAcordado: '900.00',
        moneda: 'PEN',
      },
    });

    // Reserva COMPLETADA con salida exactamente el 08-05 -> SÍ debe contar en salidasHoy.completadas
    await db.prisma.reserva.create({
      data: {
        id: 'res-comp-exit',
        propiedadId: prop2.id,
        huespedId: guest.id,
        ingreso: new Date('2026-08-01'),
        salida: new Date('2026-08-05'),
        noches: 4,
        estado: 'COMPLETADA',
        montoAcordado: '400.00',
        moneda: 'PEN',
      },
    });

    // Reserva CONFIRMADA en curso el 08-05
    await db.prisma.reserva.create({
      data: {
        id: 'res-conf-mid',
        propiedadId: prop3.id,
        huespedId: guest.id,
        ingreso: new Date('2026-08-02'),
        salida: new Date('2026-08-09'),
        noches: 7,
        estado: 'CONFIRMADA',
        montoAcordado: '700.00',
        moneda: 'PEN',
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/dashboard?fecha=2026-08-05&mes=8&anio=2026',
      headers: { authorization: `Bearer ${adminToken}` },
    });

    assert.equal(response.statusCode, 200);
    const data = JSON.parse(response.body).data;

    assert.equal(data.operativoHoy.reservasEnCurso.total, 1);
    assert.equal(data.operativoHoy.reservasEnCurso.confirmadas, 1);
    assert.equal(data.operativoHoy.reservasEnCurso.solicitadas, 0);

    assert.equal(data.operativoHoy.salidasHoy.total, 1);
    assert.equal(data.operativoHoy.salidasHoy.completadas, 1);

    assert.equal(data.graficos.distribucionReservas.total, 3);
    assert.equal(data.graficos.distribucionReservas.estados.COMPLETADA, 2);
    assert.equal(data.graficos.distribucionReservas.estados.CONFIRMADA, 1);
  });
});
