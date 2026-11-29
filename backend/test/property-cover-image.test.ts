import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { buildApp } from '../src/app/app.js';
import type {
  AccessTokenPayload,
  IAuthRepository,
  UserEntity,
} from '../src/modules/auth/auth.types.js';
import {
  MAX_PROPERTY_IMAGE_BYTES,
  validateCoverImagePayload,
  type AllowedPropertyImageMime,
  type IPropertyImageStorage,
} from '../src/shared/propertyImageStorage.js';

const TEST_JWT_SECRET = 'secreto_jwt_super_seguro_para_pruebas_property_cover_image_test!';

function makeJpegBase64(extraBytes = 16): string {
  const buf = Buffer.alloc(4 + extraBytes, 0x11);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf.toString('base64');
}

function makePngBase64(extraBytes = 16): string {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const body = Buffer.alloc(extraBytes, 0x22);
  return Buffer.concat([sig, body]).toString('base64');
}

function makeWebpBase64(extraBytes = 16): string {
  const header = Buffer.alloc(12, 0x00);
  header.write('RIFF', 0, 'ascii');
  header.write('WEBP', 8, 'ascii');
  const body = Buffer.alloc(extraBytes, 0x33);
  return Buffer.concat([header, body]).toString('base64');
}

class InMemoryPropertyImageStorage implements IPropertyImageStorage {
  public objects = new Map<string, { buffer: Buffer; mimeType: AllowedPropertyImageMime }>();
  public failNextUpload = false;
  public failNextRemove = false;
  public failSigning = false;
  public configured = true;

  public reset(): void {
    this.objects.clear();
    this.failNextUpload = false;
    this.failNextRemove = false;
    this.failSigning = false;
    this.configured = true;
  }

  public isConfigured(): boolean {
    return this.configured;
  }

  public async upload(
    objectPath: string,
    buffer: Buffer,
    mimeType: AllowedPropertyImageMime
  ): Promise<void> {
    if (this.failNextUpload) {
      this.failNextUpload = false;
      throw new Error('Simulated storage upload failure');
    }
    this.objects.set(objectPath, { buffer, mimeType });
  }

  public async remove(objectPath: string): Promise<void> {
    if (this.failNextRemove) {
      this.failNextRemove = false;
      throw new Error('Simulated storage remove failure');
    }
    this.objects.delete(objectPath);
  }

  public async createSignedUrl(objectPath: string): Promise<string | null> {
    if (this.failSigning) {
      throw new Error('Simulated signing failure');
    }
    if (!this.objects.has(objectPath)) return null;
    return `https://mock-supabase.local/storage/v1/object/sign/property-images/${objectPath}?token=signed-single`;
  }

  public async createSignedUrls(objectPaths: string[]): Promise<Map<string, string>> {
    if (this.failSigning) {
      throw new Error('Simulated batch signing failure');
    }
    const map = new Map<string, string>();
    for (const objectPath of objectPaths) {
      if (this.objects.has(objectPath)) {
        map.set(
          objectPath,
          `https://mock-supabase.local/storage/v1/object/sign/property-images/${objectPath}?token=signed-batch`
        );
      }
    }
    return map;
  }
}

interface StoredUsuario {
  id: string;
  codigo: string | null;
  nombre: string;
  email: string;
  telefono: string | null;
  rol: 'ADMIN' | 'OPERADOR' | 'PROPIETARIO';
  activo: boolean;
}

interface StoredPropiedad {
  id: string;
  codigo: string | null;
  nombre: string;
  propietarioId: string;
  estadoOperativo: string;
  estadoPublicacion: string;
  direccion: string;
  activa: boolean;
  capacidadHuespedes: number;
  precioBaseNoche: number;
  precioLimpieza: number;
  moneda: string;
  imagenPortadaPath: string | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

function createFakePropertyPrisma() {
  const usuarios = new Map<string, StoredUsuario>();
  const propiedades = new Map<string, StoredPropiedad>();
  const auditEvents: Array<Record<string, unknown>> = [];
  let failNextTransaction = false;

  const hydratePropiedad = (prop: StoredPropiedad) => {
    const propietario = usuarios.get(prop.propietarioId) ?? null;
    return {
      ...prop,
      propietario: propietario
        ? {
            id: propietario.id,
            codigo: propietario.codigo,
            nombre: propietario.nombre,
            email: propietario.email,
            telefono: propietario.telefono,
          }
        : null,
    };
  };

  const client = {
    reset: () => {
      usuarios.clear();
      propiedades.clear();
      auditEvents.length = 0;
      failNextTransaction = false;
    },
    seedUsuario: (usr: StoredUsuario) => {
      usuarios.set(usr.id, usr);
    },
    seedPropiedad: (prop: StoredPropiedad) => {
      propiedades.set(prop.id, prop);
    },
    setFailNextTransaction: (fail: boolean) => {
      failNextTransaction = fail;
    },
    getAuditEvents: () => auditEvents,
    usuario: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        return usuarios.get(where.id) ?? null;
      },
    },
    propiedad: {
      findMany: async ({ where }: { where?: { propietarioId?: string } }) => {
        const list = Array.from(propiedades.values()).filter((p) => {
          if (where?.propietarioId && p.propietarioId !== where.propietarioId) {
            return false;
          }
          return true;
        });
        return list.map(hydratePropiedad);
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const prop = propiedades.get(where.id);
        return prop ? hydratePropiedad(prop) : null;
      },
      count: async ({ where }: { where?: { imagenPortadaPath?: string | null } }) => {
        if (!where || where.imagenPortadaPath === undefined) {
          return propiedades.size;
        }
        let matches = 0;
        for (const p of propiedades.values()) {
          if (p.imagenPortadaPath === where.imagenPortadaPath) {
            matches += 1;
          }
        }
        return matches;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; imagenPortadaPath?: string | null };
        data: Partial<StoredPropiedad>;
      }) => {
        const current = propiedades.get(where.id);
        if (!current) return { count: 0 };
        if (
          'imagenPortadaPath' in where &&
          current.imagenPortadaPath !== where.imagenPortadaPath
        ) {
          return { count: 0 };
        }
        propiedades.set(where.id, {
          ...current,
          ...data,
          actualizadoEn: new Date(),
        });
        return { count: 1 };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<StoredPropiedad>;
      }) => {
        const current = propiedades.get(where.id);
        if (!current) {
          throw new Error(`Propiedad ${where.id} no encontrada`);
        }
        const next: StoredPropiedad = {
          ...current,
          ...data,
          actualizadoEn: new Date(),
        };
        propiedades.set(where.id, next);
        return hydratePropiedad(next);
      },
    },
    auditoriaEvento: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        auditEvents.push(data);
        return data;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      if (failNextTransaction) {
        failNextTransaction = false;
        throw new Error('Simulated DB transaction failure');
      }
      return fn(client);
    },
  };

  return client;
}

describe('Foto de Portada de Propiedades — Validación, Storage, RBAC y Rollback', () => {
  describe('validateCoverImagePayload (unit)', () => {
    it('acepta JPG, PNG y WebP con magic bytes válidos hasta 2 MB', () => {
      const jpg = validateCoverImagePayload({
        fileName: 'sala.jpg',
        mimeType: 'image/jpeg',
        dataBase64: makeJpegBase64(),
      });
      assert.equal(jpg.ok, true);
      if (jpg.ok) {
        assert.equal(jpg.extension, 'jpg');
      }

      const png = validateCoverImagePayload({
        fileName: 'fachada.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${makePngBase64()}`,
      });
      assert.equal(png.ok, true);
      if (png.ok) {
        assert.equal(png.extension, 'png');
      }

      const webp = validateCoverImagePayload({
        fileName: 'terraza.webp',
        mimeType: 'image/webp',
        dataBase64: makeWebpBase64(),
      });
      assert.equal(webp.ok, true);
      if (webp.ok) {
        assert.equal(webp.extension, 'webp');
      }
    });

    it('rechaza formatos no permitidos y magic bytes falsificados', () => {
      const invalidMime = validateCoverImagePayload({
        fileName: 'anim.gif',
        mimeType: 'image/gif',
        dataBase64: makePngBase64(),
      });
      assert.equal(invalidMime.ok, false);

      const spoofed = validateCoverImagePayload({
        fileName: 'falso.jpg',
        mimeType: 'image/jpeg',
        dataBase64: makePngBase64(),
      });
      assert.equal(spoofed.ok, false);
    });

    it('rechaza imágenes mayores a 2 MB', () => {
      const oversized = Buffer.alloc(MAX_PROPERTY_IMAGE_BYTES + 1, 0x11);
      oversized[0] = 0xff;
      oversized[1] = 0xd8;
      oversized[2] = 0xff;

      const res = validateCoverImagePayload({
        fileName: 'gigante.jpg',
        mimeType: 'image/jpeg',
        dataBase64: oversized.toString('base64'),
      });
      assert.equal(res.ok, false);
    });
  });

  describe('Rutas Fastify — RBAC, Storage, Serialización y Rollback', () => {
    let fakePrisma: ReturnType<typeof createFakePropertyPrisma>;
    let fakeStorage: InMemoryPropertyImageStorage;
    let fakeAuthUsers: Map<string, UserEntity>;
    let app: ReturnType<typeof buildApp>;

    let adminToken: string;
    let operadorToken: string;
    let ownerToken: string;
    let clienteToken: string;
    const propOwner1Id = 'prop-cover-01';
    const propOtherOwnerId = 'prop-cover-02';

    const signToken = (payload: AccessTokenPayload): string => {
      return (app as any).jwt.sign(payload);
    };

    before(async () => {
      process.env.ENABLE_DEMO_AUTH_BYPASS = 'false';
      fakePrisma = createFakePropertyPrisma();
      fakeStorage = new InMemoryPropertyImageStorage();
      fakeAuthUsers = new Map<string, UserEntity>();
      const fakeAuthRepo = {
        findUserById: async (id: string) => fakeAuthUsers.get(id) ?? null,
      } as unknown as IAuthRepository;

      app = buildApp({
        prisma: fakePrisma as unknown as PrismaClient,
        authRepository: fakeAuthRepo,
        propertyImageStorage: fakeStorage,
        jwtSecret: TEST_JWT_SECRET,
        allowedOrigins: ['http://127.0.0.1:5173', 'http://localhost:5173'],
        secureCookies: false,
        enableRateLimit: false,
      });
      await app.ready();
    });

    after(async () => {
      await app.close();
    });

    beforeEach(() => {
      fakePrisma.reset();
      fakeStorage.reset();
      fakeAuthUsers.clear();

      fakePrisma.seedUsuario({
        id: 'usr-admin-cover',
        codigo: null,
        nombre: 'Admin Cover',
        email: 'admin.cover@daplace.pe',
        telefono: null,
        rol: 'ADMIN',
        activo: true,
      });
      fakePrisma.seedUsuario({
        id: 'usr-op-cover',
        codigo: null,
        nombre: 'Operador Cover',
        email: 'operador.cover@daplace.pe',
        telefono: null,
        rol: 'OPERADOR',
        activo: true,
      });
      fakePrisma.seedUsuario({
        id: 'usr-owner-cover-1',
        codigo: 'PRO-000001',
        nombre: 'Propietario Uno',
        email: 'owner1.cover@daplace.pe',
        telefono: null,
        rol: 'PROPIETARIO',
        activo: true,
      });
      fakePrisma.seedUsuario({
        id: 'usr-owner-cover-2',
        codigo: 'PRO-000002',
        nombre: 'Propietario Dos',
        email: 'owner2.cover@daplace.pe',
        telefono: null,
        rol: 'PROPIETARIO',
        activo: true,
      });

      const now = new Date();
      fakePrisma.seedPropiedad({
        id: propOwner1Id,
        codigo: 'PRP-000001',
        nombre: 'Departamento Miraflores Vista Mar',
        propietarioId: 'usr-owner-cover-1',
        estadoOperativo: 'OPERATIVA',
        estadoPublicacion: 'PUBLICADA',
        direccion: 'Malecón Balta 740, Miraflores',
        activa: true,
        capacidadHuespedes: 4,
        precioBaseNoche: 280,
        precioLimpieza: 40,
        moneda: 'PEN',
        imagenPortadaPath: null,
        creadoEn: now,
        actualizadoEn: now,
      });
      fakePrisma.seedPropiedad({
        id: propOtherOwnerId,
        codigo: 'PRP-000002',
        nombre: 'Loft Barranco Privado',
        propietarioId: 'usr-owner-cover-2',
        estadoOperativo: 'OPERATIVA',
        estadoPublicacion: 'PUBLICADA',
        direccion: 'Av. Pedro de Osma 220, Barranco',
        activa: true,
        capacidadHuespedes: 2,
        precioBaseNoche: 210,
        precioLimpieza: 30,
        moneda: 'PEN',
        imagenPortadaPath: null,
        creadoEn: now,
        actualizadoEn: now,
      });

      const authUserList: UserEntity[] = [
        {
          id: 'acct-admin',
          email: 'admin.cover@daplace.pe',
          passwordHash: '',
          nombre: 'Admin Cover',
          cargo: null,
          rol: 'ADMINISTRADOR',
          isActive: true,
          usuarioId: 'usr-admin-cover',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'acct-op',
          email: 'operador.cover@daplace.pe',
          passwordHash: '',
          nombre: 'Operador Cover',
          cargo: null,
          rol: 'OPERADOR',
          isActive: true,
          usuarioId: 'usr-op-cover',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'acct-owner1',
          email: 'owner1.cover@daplace.pe',
          passwordHash: '',
          nombre: 'Propietario Uno',
          cargo: null,
          rol: 'PROPIETARIO',
          isActive: true,
          usuarioId: 'usr-owner-cover-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'acct-cliente',
          email: 'cliente.cover@daplace.pe',
          passwordHash: '',
          nombre: 'Cliente Demo',
          cargo: null,
          rol: 'CLIENTE',
          isActive: true,
          usuarioId: null,
          createdAt: now,
          updatedAt: now,
        },
      ];
      for (const u of authUserList) {
        fakeAuthUsers.set(u.id, u);
      }

      adminToken = signToken({
        id: 'acct-admin',
        sub: 'acct-admin',
        email: 'admin.cover@daplace.pe',
        nombre: 'Admin Cover',
        rol: 'ADMINISTRADOR',
        usuarioId: 'usr-admin-cover',
      });
      operadorToken = signToken({
        id: 'acct-op',
        sub: 'acct-op',
        email: 'operador.cover@daplace.pe',
        nombre: 'Operador Cover',
        rol: 'OPERADOR',
        usuarioId: 'usr-op-cover',
      });
      ownerToken = signToken({
        id: 'acct-owner1',
        sub: 'acct-owner1',
        email: 'owner1.cover@daplace.pe',
        nombre: 'Propietario Uno',
        rol: 'PROPIETARIO',
        usuarioId: 'usr-owner-cover-1',
      });
      clienteToken = signToken({
        id: 'acct-cliente',
        sub: 'acct-cliente',
        email: 'cliente.cover@daplace.pe',
        nombre: 'Cliente Demo',
        rol: 'CLIENTE',
        usuarioId: null,
      });
    });

    it('1. Respeta permisos: solo ADMIN y OPERADOR modifican portada; PROPIETARIO solo consulta sus propiedades', async () => {
      const ownerPut = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { fileName: 'foto.jpg', mimeType: 'image/jpeg', dataBase64: makeJpegBase64() },
      });
      assert.equal(ownerPut.statusCode, 403);

      const clientPut = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${clienteToken}` },
        payload: { fileName: 'foto.jpg', mimeType: 'image/jpeg', dataBase64: makeJpegBase64() },
      });
      assert.equal(clientPut.statusCode, 403);

      const opPut = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${operadorToken}` },
        payload: { fileName: 'foto.jpg', mimeType: 'image/jpeg', dataBase64: makeJpegBase64() },
      });
      assert.equal(opPut.statusCode, 200);
      assert.ok(opPut.json().imagenPortadaUrl?.includes('token=signed-single'));

      // PROPIETARIO sí recibe la URL firmada en sus propias propiedades y 403 en las ajenas
      const ownerList = await app.inject({
        method: 'GET',
        url: '/api/propiedades',
        headers: { authorization: `Bearer ${ownerToken}` },
      });
      assert.equal(ownerList.statusCode, 200);
      assert.equal(ownerList.json().length, 1);
      assert.ok(ownerList.json()[0].imagenPortadaUrl?.includes('token=signed-batch'));

      const ownerOtherDetail = await app.inject({
        method: 'GET',
        url: `/api/propiedades/${propOtherOwnerId}`,
        headers: { authorization: `Bearer ${ownerToken}` },
      });
      assert.equal(ownerOtherDetail.statusCode, 403);
    });

    it('2. Al fallar el reemplazo en Storage o en BD conserva intacta la imagen anterior y no deja huérfanos', async () => {
      const firstRes = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { fileName: 'inicial.png', mimeType: 'image/png', dataBase64: makePngBase64() },
      });
      assert.equal(firstRes.statusCode, 200);
      const initialPath = firstRes.json().imagenPortadaPath as string;
      assert.ok(initialPath);
      assert.equal(fakeStorage.objects.size, 1);
      assert.ok(fakeStorage.objects.has(initialPath));

      // Caso A: fallo en Storage al subir reemplazo
      fakeStorage.failNextUpload = true;
      const failedStorageReplace = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { fileName: 'nueva.webp', mimeType: 'image/webp', dataBase64: makeWebpBase64() },
      });
      assert.equal(failedStorageReplace.statusCode, 502);
      assert.equal(failedStorageReplace.json().error.code, 'STORAGE_UPLOAD_FAILED');

      const afterStorageFail = await app.inject({
        method: 'GET',
        url: `/api/propiedades/${propOwner1Id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(afterStorageFail.statusCode, 200);
      assert.equal(afterStorageFail.json().imagenPortadaPath, initialPath);
      assert.equal(fakeStorage.objects.size, 1);
      assert.ok(fakeStorage.objects.has(initialPath));

      // Caso B: subida OK en Storage pero fallo de transacción en BD -> limpia nuevo objeto y mantiene anterior
      fakePrisma.setFailNextTransaction(true);
      const failedDbReplace = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { fileName: 'nueva2.webp', mimeType: 'image/webp', dataBase64: makeWebpBase64() },
      });
      assert.equal(failedDbReplace.statusCode, 500);

      const afterDbFail = await app.inject({
        method: 'GET',
        url: `/api/propiedades/${propOwner1Id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(afterDbFail.statusCode, 200);
      assert.equal(afterDbFail.json().imagenPortadaPath, initialPath);
      assert.equal(fakeStorage.objects.size, 1);
      assert.ok(fakeStorage.objects.has(initialPath));
    });

    it('3. Reemplazo exitoso borra la imagen anterior y eliminación limpia BD y Storage', async () => {
      const firstRes = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { fileName: 'uno.jpg', mimeType: 'image/jpeg', dataBase64: makeJpegBase64() },
      });
      const firstPath = firstRes.json().imagenPortadaPath as string;

      const replaceRes = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { fileName: 'dos.webp', mimeType: 'image/webp', dataBase64: makeWebpBase64() },
      });
      assert.equal(replaceRes.statusCode, 200);
      const secondPath = replaceRes.json().imagenPortadaPath as string;
      assert.notEqual(secondPath, firstPath);
      assert.equal(fakeStorage.objects.has(firstPath), false);
      assert.equal(fakeStorage.objects.has(secondPath), true);

      // Eliminación cambia BD primero: si falla la transacción en BD, Storage NO se borra y la foto sigue intacta
      fakePrisma.setFailNextTransaction(true);
      const failedDbDelete = await app.inject({
        method: 'DELETE',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(failedDbDelete.statusCode, 500);
      assert.equal(fakeStorage.objects.has(secondPath), true);

      // Si falla Storage DESPUÉS de confirmar en BD, BD queda limpia en null (sin referencia rota) y responde 200
      fakeStorage.failNextRemove = true;
      const deleteWithStorageCleanupWarn = await app.inject({
        method: 'DELETE',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(deleteWithStorageCleanupWarn.statusCode, 200);
      assert.equal(deleteWithStorageCleanupWarn.json().imagenPortadaPath, null);
      assert.equal(deleteWithStorageCleanupWarn.json().imagenPortadaUrl, null);
      assert.equal(fakeStorage.objects.has(secondPath), true);
      fakeStorage.objects.delete(secondPath);

      // Si otro registro aún referencia el mismo path, no se borra de Storage
      const uploadAgain = await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { fileName: 'compartida.jpg', mimeType: 'image/jpeg', dataBase64: makeJpegBase64() },
      });
      assert.equal(uploadAgain.statusCode, 200);
      const sharedPath = uploadAgain.json().imagenPortadaPath as string;
      // Simular segunda propiedad referenciando el mismo objeto
      await fakePrisma.propiedad.update({
        where: { id: propOtherOwnerId },
        data: { imagenPortadaPath: sharedPath },
      });
      const delProp1 = await app.inject({
        method: 'DELETE',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(delProp1.statusCode, 200);
      assert.equal(delProp1.json().imagenPortadaPath, null);
      assert.equal(fakeStorage.objects.has(sharedPath), true, 'No debe borrar objeto aún referenciado');

      // Al quitar la última referencia sí limpia Storage
      const delProp2 = await app.inject({
        method: 'DELETE',
        url: `/api/propiedades/${propOtherOwnerId}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(delProp2.statusCode, 200);
      assert.equal(fakeStorage.objects.has(sharedPath), false);

      // Reemplazos concurrentes: ambos suben objetos distintos, CAS converge a una sola referencia vigente y no deja objetos vigentes eliminados
      const [conc1, conc2] = await Promise.all([
        app.inject({
          method: 'PUT',
          url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { fileName: 'conc1.jpg', mimeType: 'image/jpeg', dataBase64: makeJpegBase64() },
        }),
        app.inject({
          method: 'PUT',
          url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { fileName: 'conc2.webp', mimeType: 'image/webp', dataBase64: makeWebpBase64() },
        }),
      ]);
      assert.equal(conc1.statusCode, 200);
      assert.equal(conc2.statusCode, 200);
      const finalDetail = await app.inject({
        method: 'GET',
        url: `/api/propiedades/${propOwner1Id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const finalPath = finalDetail.json().imagenPortadaPath as string;
      assert.ok(finalPath);
      assert.equal(fakeStorage.objects.has(finalPath), true);
      assert.equal(fakeStorage.objects.size, 1);

      const okDelete = await app.inject({
        method: 'DELETE',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(okDelete.statusCode, 200);
      assert.equal(okDelete.json().imagenPortadaPath, null);
      assert.equal(okDelete.json().imagenPortadaUrl, null);
      assert.equal(fakeStorage.objects.size, 0);

      const secondDelete = await app.inject({
        method: 'DELETE',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(secondDelete.statusCode, 200);

      // Degradación controlada si falla la firma de URLs en listado
      await app.inject({
        method: 'PUT',
        url: `/api/propiedades/${propOwner1Id}/imagen-portada`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { fileName: 'tres.jpg', mimeType: 'image/jpeg', dataBase64: makeJpegBase64() },
      });
      fakeStorage.failSigning = true;
      const listRes = await app.inject({
        method: 'GET',
        url: '/api/propiedades',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(listRes.statusCode, 200);
      const found = listRes.json().find((p: any) => p.id === propOwner1Id);
      assert.equal(found.imagenPortadaUrl, null);
    });
  });
});
