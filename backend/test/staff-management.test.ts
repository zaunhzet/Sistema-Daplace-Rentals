import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { getRequiredTestDatabaseUrl, safeResetTestDatabase, createDatabase } from './test-helpers.js';
import { buildApp } from '../src/app/app.js';
import { PrismaAuthRepository } from '../src/modules/auth/auth.repository.js';
import { AuthService } from '../src/modules/auth/auth.service.js';

const testDbUrl = getRequiredTestDatabaseUrl();
const TEST_JWT_SECRET = 'secreto_jwt_super_seguro_para_pruebas_staff_management_test!';

describe('HU-19 — Administración de Personal y Cuentas Internas', () => {
  let db: ReturnType<typeof createDatabase>;
  let repository: PrismaAuthRepository;
  let app: ReturnType<typeof buildApp>;

  let adminToken: string;
  let operadorToken: string;
  let adminUserId: string;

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

    // Admin con vínculo explícito a Usuario
    const usrAdmin = await db.prisma.usuario.create({
      data: { id: 'usr-admin-staff', nombre: 'Admin Staff Master', email: 'admin@daplace.pe', rol: 'ADMIN', activo: true },
    });
    const createdAdmin = await repository.createUser({
      email: 'admin@daplace.pe',
      passwordHash,
      nombre: 'Admin Staff Master',
      rol: 'ADMINISTRADOR',
      usuarioId: usrAdmin.id,
    });
    adminUserId = createdAdmin.id;

    // Operador con vínculo explícito a Usuario
    const usrOp = await db.prisma.usuario.create({
      data: { id: 'usr-op-staff', nombre: 'Operador Turno Staff', email: 'operador@daplace.pe', rol: 'OPERADOR', activo: true },
    });
    await repository.createUser({
      email: 'operador@daplace.pe',
      passwordHash,
      nombre: 'Operador Turno Staff',
      rol: 'OPERADOR',
      usuarioId: usrOp.id,
    });

    const login = async (email: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email, password: 'PassSecure2026!' },
      });
      return JSON.parse(res.body).accessToken as string;
    };

    adminToken = await login('admin@daplace.pe');
    operadorToken = await login('operador@daplace.pe');
  });

  it('1. Solo ADMINISTRADOR puede listar cuentas internas; OPERADOR recibe 403', async () => {
    // Admin consulta
    const resAdmin = await app.inject({
      method: 'GET',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(resAdmin.statusCode, 200);
    const bodyAdmin = resAdmin.json();
    assert.ok(Array.isArray(bodyAdmin.data));
    assert.equal(bodyAdmin.data.length, 2);

    // Operador consulta (prohibido)
    const resOp = await app.inject({
      method: 'GET',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${operadorToken}` },
    });
    assert.equal(resOp.statusCode, 403);
  });

  it('2. Administrador crea nuevo OPERADOR con vínculo explícito User/Usuario de dominio', async () => {
    const payload = {
      nombre: 'Sofía Valdivia',
      email: 'sofia.operaciones@daplace.pe',
      password: 'ClaveSegura2026!',
      rol: 'OPERADOR',
      cargo: 'Coordinadora de Turno',
      telefono: '+51 987654321',
    };

    const res = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload,
    });

    assert.equal(res.statusCode, 201);
    const body = res.json();
    assert.ok(body.data.id);
    assert.equal(body.data.email, 'sofia.operaciones@daplace.pe');
    assert.equal(body.data.nombre, 'Sofía Valdivia');
    assert.equal(body.data.rol, 'OPERADOR');
    assert.equal(body.data.isActive, true);
    assert.ok(body.data.usuarioId, 'Debe tener usuarioId de dominio vinculado');

    // Verificar en base de datos la persistencia dual y atómica
    const persistedUser = await db.prisma.user.findUnique({
      where: { email: 'sofia.operaciones@daplace.pe' },
      include: { usuario: true },
    });
    assert.ok(persistedUser);
    assert.equal(persistedUser.isActive, true);
    assert.equal(persistedUser.rol, 'OPERADOR');
    assert.ok(persistedUser.usuario);
    assert.equal(persistedUser.usuario.rol, 'OPERADOR');
    assert.equal(persistedUser.usuario.activo, true);

    // Verificar que la nueva usuaria puede iniciar sesión
    const loginNewUser = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'sofia.operaciones@daplace.pe', password: 'ClaveSegura2026!' },
    });
    assert.equal(loginNewUser.statusCode, 200);
  });

  it('3. Rechaza roles no autorizados comercialmente (ej. GERENTE)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Gerente Comercial',
        email: 'gerente@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'GERENTE',
      },
    });

    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'INVALID_STAFF_ROLE');
  });

  it('4. Protege contra auto-desactivación del propio administrador activo', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${adminUserId}/estado`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { activo: false },
    });

    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'CANNOT_DEACTIVATE_OWN_ACCOUNT');
  });

  it('5. Desactivar cuenta de operador apaga User, Usuario y revoca sesiones de inmediato', async () => {
    // Obtener ID del operador
    const opUser = await db.prisma.user.findUnique({
      where: { email: 'operador@daplace.pe' },
    });
    assert.ok(opUser);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${opUser.id}/estado`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { activo: false },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.data.isActive, false);

    // Comprobar persistencia en User y Usuario
    const checkUser = await db.prisma.user.findUnique({
      where: { id: opUser.id },
      include: { usuario: true },
    });
    assert.equal(checkUser?.isActive, false);
    assert.equal(checkUser?.usuario?.activo, false);

    // Intento de login del operador desactivado debe ser rechazado
    const loginAttempt = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'operador@daplace.pe', password: 'PassSecure2026!' },
    });
    assert.equal(loginAttempt.statusCode, 401);
  });

  it('6. Modificar rol de cuenta interna sincroniza User y Usuario', async () => {
    const opUser = await db.prisma.user.findUnique({
      where: { email: 'operador@daplace.pe' },
    });
    assert.ok(opUser);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${opUser.id}/rol`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { rol: 'ADMINISTRADOR' },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.data.rol, 'ADMINISTRADOR');

    const checkUser = await db.prisma.user.findUnique({
      where: { id: opUser.id },
      include: { usuario: true },
    });
    assert.equal(checkUser?.rol, 'ADMINISTRADOR');
    assert.equal(checkUser?.usuario?.rol, 'ADMIN');
  });

  it('7. Admite creación de los 4 roles y exige dominio @daplace.pe y mínimo 8 caracteres de clave', async () => {
    const badDomain = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Correo Externo',
        email: 'externo@gmail.com',
        password: 'ClaveSegura2026!',
        rol: 'CLIENTE',
      },
    });
    assert.equal(badDomain.statusCode, 400);
    assert.equal(badDomain.json().error.code, 'INVALID_EMAIL_DOMAIN');

    const badPass = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Clave Corta',
        email: 'corta@daplace.pe',
        password: '1234567',
        rol: 'CLIENTE',
      },
    });
    assert.equal(badPass.statusCode, 400);

    const createClient = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Cliente Portal',
        email: 'cliente.portal@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'CLIENTE',
      },
    });
    assert.equal(createClient.statusCode, 201);
    assert.equal(createClient.json().data.rol, 'CLIENTE');
    assert.equal(createClient.json().data.usuarioId, null);

    const createOwner = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Propietario Nuevo',
        email: 'propietario.nuevo@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
      },
    });
    assert.equal(createOwner.statusCode, 201);
    assert.equal(createOwner.json().data.rol, 'PROPIETARIO');
    assert.ok(createOwner.json().data.usuarioId);
    assert.equal(createOwner.json().data.usuario.rol, 'PROPIETARIO');
  });

  it('8. Vincula cuenta de acceso a un propietario existente sin duplicar su identidad', async () => {
    const existingOwner = await db.prisma.usuario.create({
      data: {
        id: 'owner-existing-1',
        codigo: 'PRO-000901',
        nombre: 'Ricardo Paredes',
        email: 'ricardo.personal@correo.com',
        rol: 'PROPIETARIO',
        activo: true,
      },
    });

    await db.prisma.propiedad.create({
      data: {
        id: 'prop-owner-link-1',
        nombre: 'Departamento Pardo',
        propietarioId: existingOwner.id,
        direccion: 'Av. Pardo 123',
        estadoOperativo: 'OPERATIVA',
        activa: true,
      },
    });

    const ownersBefore = await app.inject({
      method: 'GET',
      url: '/api/usuarios/propietarios-disponibles',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(ownersBefore.statusCode, 200);
    assert.ok(ownersBefore.json().data.some((o: any) => o.id === existingOwner.id));

    const linkRes = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Ricardo Paredes',
        email: 'ricardo.paredes@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
        usuarioId: existingOwner.id,
      },
    });
    assert.equal(linkRes.statusCode, 201);
    assert.equal(linkRes.json().data.usuarioId, existingOwner.id);
    assert.equal(linkRes.json().data.usuario.propiedadesCount, 1);

    // No duplicó registros de Usuario para Ricardo Paredes
    const matchingDomainOwners = await db.prisma.usuario.count({
      where: { rol: 'PROPIETARIO' },
    });
    assert.equal(matchingDomainOwners, 1);

    // Reintentar vinculación sobre el mismo propietario falla con 409
    const duplicateLink = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Otro Acceso',
        email: 'ricardo.dup@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
        usuarioId: existingOwner.id,
      },
    });
    assert.equal(duplicateLink.statusCode, 409);
    assert.equal(duplicateLink.json().error.code, 'OWNER_ALREADY_LINKED');
  });

  it('9. Permite cambiar contraseña con Argon2id y rechaza claves menores a 8 caracteres', async () => {
    const opUser = await db.prisma.user.findUnique({
      where: { email: 'operador@daplace.pe' },
    });
    assert.ok(opUser);

    const shortPassRes = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${opUser.id}/password`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: '1234567' },
    });
    assert.equal(shortPassRes.statusCode, 400);

    const updateRes = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${opUser.id}/password`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'NuevaClaveSegura2026!' },
    });
    assert.equal(updateRes.statusCode, 200);

    const updatedDbUser = await db.prisma.user.findUnique({ where: { id: opUser.id } });
    assert.ok(updatedDbUser?.passwordHash.startsWith('$argon2id$'));

    const oldLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'operador@daplace.pe', password: 'PassSecure2026!' },
    });
    assert.equal(oldLogin.statusCode, 401);

    const newLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'operador@daplace.pe', password: 'NuevaClaveSegura2026!' },
    });
    assert.equal(newLogin.statusCode, 200);
  });

  it('10. Elimina físicamente cuentas sin registros asociados y revoca conservando historial cuando tienen registros', async () => {
    // A) Cuenta sin registros asociados -> eliminación física
    const tempCreate = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Cuenta Temporal',
        email: 'temporal@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'CLIENTE',
      },
    });
    const tempId = tempCreate.json().data.id as string;

    const deleteTemp = await app.inject({
      method: 'DELETE',
      url: `/api/usuarios/internos/${tempId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(deleteTemp.statusCode, 200);
    assert.equal(deleteTemp.json().data.mode, 'DELETED');

    const gone = await db.prisma.user.findUnique({ where: { id: tempId } });
    assert.equal(gone, null);

    // B) Cuenta con propiedad asociada -> revoca acceso y conserva identidad histórica
    const ownerCreate = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Propietario Histórico',
        email: 'prop.historico@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
      },
    });
    const ownerUserId = ownerCreate.json().data.id as string;
    const ownerDomainId = ownerCreate.json().data.usuarioId as string;

    await db.prisma.propiedad.create({
      data: {
        id: 'prop-hist-1',
        nombre: 'Casa Histórica',
        propietarioId: ownerDomainId,
        direccion: 'Calle Historia 1',
      },
    });

    const deleteOwner = await app.inject({
      method: 'DELETE',
      url: `/api/usuarios/internos/${ownerUserId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(deleteOwner.statusCode, 200);
    assert.equal(deleteOwner.json().data.mode, 'REVOKED');
    assert.equal(deleteOwner.json().data.isActive, false);

    const preservedUser = await db.prisma.user.findUnique({ where: { id: ownerUserId } });
    assert.ok(preservedUser);
    assert.equal(preservedUser.isActive, false);

    // Identidad de dominio del propietario y sus propiedades permanecen activas
    const preservedDomainOwner = await db.prisma.usuario.findUnique({ where: { id: ownerDomainId } });
    assert.ok(preservedDomainOwner);
    assert.equal(preservedDomainOwner.activo, true);
    const preservedProperty = await db.prisma.propiedad.findUnique({ where: { id: 'prop-hist-1' } });
    assert.ok(preservedProperty);
    assert.equal(preservedProperty.propietarioId, ownerDomainId);

    const loginRevoked = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'prop.historico@daplace.pe', password: 'ClaveSegura2026!' },
    });
    assert.equal(loginRevoked.statusCode, 401);
  });

  it('11. Impide auto-eliminación y protege al último administrador activo contra eliminación o degradación', async () => {
    const selfDelete = await app.inject({
      method: 'DELETE',
      url: `/api/usuarios/internos/${adminUserId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(selfDelete.statusCode, 400);
    assert.equal(selfDelete.json().error.code, 'CANNOT_DELETE_OWN_ACCOUNT');

    const downgradeLastAdmin = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${adminUserId}/rol`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { rol: 'OPERADOR' },
    });
    assert.equal(downgradeLastAdmin.statusCode, 409);
    assert.equal(downgradeLastAdmin.json().error.code, 'LAST_ADMIN_PROTECTED');

    // Crear un segundo admin y verificar que con 2 admins activos sí permite degradar o eliminar al segundo, bloqueando luego sobre el último
    const secondAdmin = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Segundo Admin',
        email: 'admin2@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'ADMINISTRADOR',
      },
    });
    assert.equal(secondAdmin.statusCode, 201);
    const secondAdminId = secondAdmin.json().data.id as string;

    // Ahora el primer admin puede eliminar al segundo admin innecesario (sin historial), pero luego sigue sin poder borrarse a sí mismo ni quedar sin admins
    const deleteSecond = await app.inject({
      method: 'DELETE',
      url: `/api/usuarios/internos/${secondAdminId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(deleteSecond.statusCode, 200);
    assert.equal(deleteSecond.json().data.mode, 'DELETED');
  });

  it('12. Protege transaccionalmente al último administrador ante peticiones concurrentes de desactivación, cambio de rol y eliminación', async () => {
    // Crear dos administradores adicionales (total: 3 activos) y probar pares concurrentes cuando quedan exactamente 2
    const createA2 = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Admin Concurrencia Dos',
        email: 'admin.conc2@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'ADMINISTRADOR',
      },
    });
    assert.equal(createA2.statusCode, 201);
    const admin2Id = createA2.json().data.id as string;
    const admin2Token = (
      await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'admin.conc2@daplace.pe', password: 'ClaveSegura2026!' },
      })
    ).json().accessToken as string;

    // A) Con exactamente 2 administradores activos (adminUserId y admin2Id), lanzar desactivación simultánea mutua
    const [deact1, deact2] = await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/api/usuarios/internos/${admin2Id}/estado`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { activo: false },
      }),
      app.inject({
        method: 'PATCH',
        url: `/api/usuarios/internos/${adminUserId}/estado`,
        headers: { authorization: `Bearer ${admin2Token}` },
        payload: { activo: false },
      }),
    ]);

    const deactStatuses = [deact1.statusCode, deact2.statusCode];
    assert.equal(deactStatuses.filter((s) => s === 200).length, 1);
    assert.ok(deactStatuses.every((s) => s === 200 || s === 409 || s === 403));
    const remainingAfterDeact = await db.prisma.user.count({
      where: { rol: 'ADMINISTRADOR', isActive: true },
    });
    assert.equal(remainingAfterDeact, 1);

    // Si se intenta desactivar ahora al único sobreviviente desde otra sesión o mismo admin, devuelve 400/409 y mantiene 1
    const survivingToken = deact1.statusCode === 200 ? adminToken : admin2Token;
    const targetToReactivate = deact1.statusCode === 200 ? admin2Id : adminUserId;
    const reactRes = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${targetToReactivate}/estado`,
      headers: { authorization: `Bearer ${survivingToken}` },
      payload: { activo: true },
    });
    assert.equal(reactRes.statusCode, 200);

    const freshAdmin2Token = (
      await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'admin.conc2@daplace.pe', password: 'ClaveSegura2026!' },
      })
    ).json().accessToken as string;

    // B) Cambio de rol concurrente de ambos administradores hacia OPERADOR
    const [role1, role2] = await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/api/usuarios/internos/${admin2Id}/rol`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { rol: 'OPERADOR' },
      }),
      app.inject({
        method: 'PATCH',
        url: `/api/usuarios/internos/${adminUserId}/rol`,
        headers: { authorization: `Bearer ${freshAdmin2Token}` },
        payload: { rol: 'OPERADOR' },
      }),
    ]);

    const roleStatuses = [role1.statusCode, role2.statusCode];
    assert.equal(roleStatuses.filter((s) => s === 200).length, 1);
    assert.ok(roleStatuses.every((s) => s === 200 || s === 409 || s === 403));
    const remainingAfterRole = await db.prisma.user.count({
      where: { rol: 'ADMINISTRADOR', isActive: true },
    });
    assert.equal(remainingAfterRole, 1);

    // C) Restaurar rol de ambos a ADMINISTRADOR y probar eliminación concurrente mutua
    const winnerToken = role1.statusCode === 200 ? adminToken : freshAdmin2Token;
    const downgradedId = role1.statusCode === 200 ? admin2Id : adminUserId;
    const promoteRes = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${downgradedId}/rol`,
      headers: { authorization: `Bearer ${winnerToken}` },
      payload: { rol: 'ADMINISTRADOR' },
    });
    assert.equal(promoteRes.statusCode, 200);

    const tokenA2Final = (
      await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'admin.conc2@daplace.pe', password: 'ClaveSegura2026!' },
      })
    ).json().accessToken as string;

    const [del1, del2] = await Promise.all([
      app.inject({
        method: 'DELETE',
        url: `/api/usuarios/internos/${admin2Id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      }),
      app.inject({
        method: 'DELETE',
        url: `/api/usuarios/internos/${adminUserId}`,
        headers: { authorization: `Bearer ${tokenA2Final}` },
      }),
    ]);

    const delStatuses = [del1.statusCode, del2.statusCode];
    assert.equal(delStatuses.filter((s) => s === 200).length, 1);
    assert.ok(delStatuses.every((s) => s === 200 || s === 409 || s === 403));
    const remainingAfterDelete = await db.prisma.user.count({
      where: { rol: 'ADMINISTRADOR', isActive: true },
    });
    assert.equal(remainingAfterDelete, 1);
  });

  it('13. Separa la revocación o eliminación de acceso de un propietario de su identidad de dominio, propiedades e historial', async () => {
    // 1) Propietario con propiedad asociada: desactivar cuenta revoca acceso (User.isActive=false) pero mantiene Usuario.activo=true
    const createWithProp = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Propietario Dominio Vivo',
        email: 'owner.vivo@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
      },
    });
    assert.equal(createWithProp.statusCode, 201);
    const owner1AuthId = createWithProp.json().data.id as string;
    const owner1DomainId = createWithProp.json().data.usuarioId as string;

    await db.prisma.propiedad.create({
      data: {
        id: 'prop-owner-vivo-1',
        nombre: 'Casa San Isidro Preservada',
        propietarioId: owner1DomainId,
        direccion: 'Calle Los Alamos 123',
      },
    });

    const disableOwner = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${owner1AuthId}/estado`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { activo: false },
    });
    assert.equal(disableOwner.statusCode, 200);
    assert.equal(disableOwner.json().data.isActive, false);
    assert.equal(disableOwner.json().data.usuario.activo, true);

    const domainAfterDisable = await db.prisma.usuario.findUnique({ where: { id: owner1DomainId } });
    assert.equal(domainAfterDisable?.activo, true);

    const ownersList = await app.inject({
      method: 'GET',
      url: '/api/propietarios',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(ownersList.statusCode, 200);
    assert.ok(ownersList.json().some((o: any) => o.id === owner1DomainId));

    // 2) Propietario sin propiedades: eliminar acceso borra User pero conserva intacta la identidad de dominio Usuario
    const createNoProp = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Propietario Sin Inmueble Aún',
        email: 'owner.sinprop@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
      },
    });
    assert.equal(createNoProp.statusCode, 201);
    const owner2AuthId = createNoProp.json().data.id as string;
    const owner2DomainId = createNoProp.json().data.usuarioId as string;

    const delOwnerAccess = await app.inject({
      method: 'DELETE',
      url: `/api/usuarios/internos/${owner2AuthId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delOwnerAccess.statusCode, 200);
    assert.equal(delOwnerAccess.json().data.mode, 'DELETED');

    const goneAuthUser = await db.prisma.user.findUnique({ where: { id: owner2AuthId } });
    assert.equal(goneAuthUser, null);

    const intactDomainOwner = await db.prisma.usuario.findUnique({ where: { id: owner2DomainId } });
    assert.ok(intactDomainOwner);
    assert.equal(intactDomainOwner.activo, true);
    assert.equal(intactDomainOwner.rol, 'PROPIETARIO');

    // Y queda nuevamente disponible para revincularle otra cuenta sin duplicar identidad
    const availableRes = await app.inject({
      method: 'GET',
      url: '/api/usuarios/propietarios-disponibles',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(availableRes.statusCode, 200);
    assert.ok(availableRes.json().data.some((o: any) => o.id === owner2DomainId));
  });

  it('14. Rechaza con 409 transformar una identidad PROPIETARIO en ADMIN/OPERADOR o viceversa por correo o cambio de rol, conservando propiedades y vínculos', async () => {
    // 1) Propietario existente sin acceso y con propiedad registrada
    const ownerDomain = await db.prisma.usuario.create({
      data: {
        id: 'usr-owner-protected',
        nombre: 'Sofía Propietaria',
        email: 'sofia.owner@daplace.pe',
        rol: 'PROPIETARIO',
        activo: true,
      },
    });
    await db.prisma.propiedad.create({
      data: {
        id: 'prop-owner-protected-1',
        nombre: 'Suite Protegida Barranco',
        propietarioId: ownerDomain.id,
        direccion: 'Av. Grau 510, Barranco',
      },
    });

    // Intentar crear cuenta OPERADOR y ADMINISTRADOR por coincidencia de correo -> 409
    const tryOpByEmail = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Sofía Propietaria',
        email: 'sofia.owner@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'OPERADOR',
      },
    });
    assert.equal(tryOpByEmail.statusCode, 409);
    assert.equal(tryOpByEmail.json().error.code, 'INCOMPATIBLE_IDENTITY_ROLE');

    const tryAdminByEmail = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Sofía Propietaria',
        email: 'sofia.owner@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'ADMINISTRADOR',
      },
    });
    assert.equal(tryAdminByEmail.statusCode, 409);
    assert.equal(tryAdminByEmail.json().error.code, 'INCOMPATIBLE_IDENTITY_ROLE');

    const noUserCreated = await db.prisma.user.findUnique({ where: { email: 'sofia.owner@daplace.pe' } });
    assert.equal(noUserCreated, null);
    const untouchedOwner = await db.prisma.usuario.findUnique({ where: { id: ownerDomain.id } });
    assert.equal(untouchedOwner?.rol, 'PROPIETARIO');
    assert.equal(untouchedOwner?.activo, true);

    // 2) Vincular legítimamente cuenta PROPIETARIO e intentar transformarla vía PATCH /rol
    const linkOwner = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Sofía Propietaria',
        email: 'sofia.owner@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
        usuarioId: ownerDomain.id,
      },
    });
    assert.equal(linkOwner.statusCode, 201);
    const ownerAuthId = linkOwner.json().data.id as string;

    for (const targetRole of ['OPERADOR', 'ADMINISTRADOR'] as const) {
      const roleRes = await app.inject({
        method: 'PATCH',
        url: `/api/usuarios/internos/${ownerAuthId}/rol`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { rol: targetRole },
      });
      assert.equal(roleRes.statusCode, 409);
      assert.equal(roleRes.json().error.code, 'INCOMPATIBLE_ROLE_TRANSITION');
    }

    const ownerAuthAfter = await db.prisma.user.findUnique({ where: { id: ownerAuthId } });
    assert.equal(ownerAuthAfter?.rol, 'PROPIETARIO');
    assert.equal(ownerAuthAfter?.usuarioId, ownerDomain.id);
    const ownerDomainAfter = await db.prisma.usuario.findUnique({ where: { id: ownerDomain.id } });
    assert.equal(ownerDomainAfter?.rol, 'PROPIETARIO');
    const propertyAfter = await db.prisma.propiedad.findUnique({ where: { id: 'prop-owner-protected-1' } });
    assert.equal(propertyAfter?.propietarioId, ownerDomain.id);

    // 3) Viceversa: impedir convertir OPERADOR en PROPIETARIO por cambio de rol o por coincidencia de correo
    const opUser = await db.prisma.user.findUnique({ where: { email: 'operador@daplace.pe' } });
    assert.ok(opUser);
    const opToOwner = await app.inject({
      method: 'PATCH',
      url: `/api/usuarios/internos/${opUser.id}/rol`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { rol: 'PROPIETARIO' },
    });
    assert.equal(opToOwner.statusCode, 409);
    assert.equal(opToOwner.json().error.code, 'INCOMPATIBLE_ROLE_TRANSITION');

    const unlinkedInternal = await db.prisma.usuario.create({
      data: {
        id: 'usr-internal-unlinked',
        nombre: 'Interno Libre',
        email: 'interno.libre@daplace.pe',
        rol: 'OPERADOR',
        activo: true,
      },
    });
    const internalAsOwner = await app.inject({
      method: 'POST',
      url: '/api/usuarios/internos',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        nombre: 'Interno Libre',
        email: 'interno.libre@daplace.pe',
        password: 'ClaveSegura2026!',
        rol: 'PROPIETARIO',
      },
    });
    assert.equal(internalAsOwner.statusCode, 409);
    assert.equal(internalAsOwner.json().error.code, 'INCOMPATIBLE_IDENTITY_ROLE');
    const internalDomainAfter = await db.prisma.usuario.findUnique({ where: { id: unlinkedInternal.id } });
    assert.equal(internalDomainAfter?.rol, 'OPERADOR');
  });
});
