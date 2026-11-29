import type { FastifyBaseLogger, FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '../generated/prisma/client.js';
import { recordAuditEvent } from '../shared/audit.js';
import { requireAuth, resolveDomainActorFromDb } from '../shared/auth.js';
import {
  buildPropertyCoverObjectPath,
  createSupabasePropertyImageStorageFromEnv,
  validateCoverImagePayload,
  type IPropertyImageStorage,
} from '../shared/propertyImageStorage.js';

const ALLOWED_OPERATING_STATUS = ['OPERATIVA', 'EN_MANTENIMIENTO', 'INACTIVA'] as const;
const ALLOWED_PUBLISHING_STATUS = ['PUBLICADA', 'BORRADOR', 'PAUSADA'] as const;
const ALLOWED_CURRENCIES = ['PEN', 'USD'] as const;
const COLOR_HEX_REGEX = /^#[0-9a-fA-F]{6}$/;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;

interface SerializablePropertyRow {
  id: string;
  codigo: string | null;
  colorHex: string | null;
  nombre: string;
  propietarioId: string;
  estadoOperativo: string;
  estadoPublicacion: string;
  direccion: string;
  activa: boolean;
  capacidadHuespedes: number;
  precioBaseNoche: unknown;
  precioLimpieza: unknown;
  moneda: string;
  imagenPortadaPath: string | null;
  creadoEn: Date;
  actualizadoEn: Date;
  propietario?: {
    id: string;
    codigo?: string | null;
    nombre: string;
  } | null;
}

function serializeProperty(row: SerializablePropertyRow, signedUrl: string | null) {
  return {
    id: row.id,
    codigo: row.codigo || undefined,
    colorHex: row.colorHex,
    nombre: row.nombre,
    propietarioId: row.propietarioId,
    propietarioCodigo: row.propietario?.codigo || undefined,
    propietarioNombre: row.propietario?.nombre || 'Sin Propietario',
    estadoOperativo: row.estadoOperativo,
    estadoPublicacion: row.estadoPublicacion,
    direccion: row.direccion,
    activa: row.activa,
    capacidadHuespedes: row.capacidadHuespedes,
    precioBaseNoche: Number(row.precioBaseNoche),
    precioLimpieza: Number(row.precioLimpieza),
    moneda: row.moneda,
    imagenPortadaPath: row.imagenPortadaPath ?? null,
    imagenPortadaUrl: row.imagenPortadaPath ? signedUrl : null,
    creadoEn: row.creadoEn.toISOString(),
    actualizadoEn: row.actualizadoEn.toISOString(),
  };
}

async function resolveSignedUrlSafe(
  storage: IPropertyImageStorage,
  objectPath: string | null | undefined,
  log: FastifyBaseLogger
): Promise<string | null> {
  if (!objectPath || !storage.isConfigured()) return null;
  try {
    return await storage.createSignedUrl(objectPath);
  } catch (err) {
    log.warn({ err, objectPath }, 'No se pudo generar URL firmada para la portada de propiedad');
    return null;
  }
}

async function resolveSignedUrlsSafe(
  storage: IPropertyImageStorage,
  objectPaths: Array<string | null | undefined>,
  log: FastifyBaseLogger
): Promise<Map<string, string>> {
  const validPaths = objectPaths.filter((p): p is string => typeof p === 'string' && p.length > 0);
  if (validPaths.length === 0 || !storage.isConfigured()) {
    return new Map();
  }
  try {
    return await storage.createSignedUrls(validPaths);
  } catch (err) {
    log.warn({ err, count: validPaths.length }, 'No se pudieron generar URLs firmadas en lote para propiedades');
    return new Map();
  }
}

async function removeStorageObjectIfUnreferenced(
  prisma: PrismaClient,
  storage: IPropertyImageStorage,
  objectPath: string | null | undefined,
  log: FastifyBaseLogger,
  context: string
): Promise<void> {
  if (!objectPath || !storage.isConfigured()) return;
  try {
    const refCount = await prisma.propiedad.count({
      where: { imagenPortadaPath: objectPath },
    });
    if (refCount > 0) {
      log.info(
        { objectPath, refCount, context },
        'Se omite eliminación en Storage porque el objeto continúa referenciado'
      );
      return;
    }
    await storage.remove(objectPath);
  } catch (cleanupErr) {
    log.warn(
      { cleanupErr, objectPath, context },
      'No se pudo eliminar el objeto no referenciado en Storage'
    );
  }
}

export function registerPropertiesRoutes(
  prisma: PrismaClient,
  storage: IPropertyImageStorage = createSupabasePropertyImageStorageFromEnv()
): FastifyPluginAsync {
  return async (app) => {
    // 1. Listar propietarios disponibles
    app.get(
      '/api/propietarios',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR']) },
      async () => {
        const propietarios = await prisma.usuario.findMany({
          where: { rol: 'PROPIETARIO', activo: true },
          select: {
            id: true,
            codigo: true,
            nombre: true,
            email: true,
            telefono: true,
          },
          orderBy: { nombre: 'asc' },
        });
        return propietarios;
      }
    );

    // 1b. Registrar nuevo propietario (Actor de Dominio Usuario con rol PROPIETARIO)
    app.post<{
      Body: {
        id?: string;
        nombre: string;
        email: string;
        telefono?: string;
      };
    }>(
      '/api/propietarios',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR']) },
      async (request, reply) => {
        const { id, nombre, email, telefono } = request.body || {};

        if (id && (!SAFE_ID_REGEX.test(id) || id.length > 64)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El identificador id contiene caracteres no válidos o longitud excedida.',
              requestId: request.id,
            },
          });
        }

        const trimmedNombre = nombre ? nombre.trim() : '';
        if (trimmedNombre.length < 3 || trimmedNombre.length > 150) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El nombre del propietario es obligatorio (entre 3 y 150 caracteres).',
              requestId: request.id,
            },
          });
        }

        const trimmedEmail = email ? email.trim().toLowerCase() : '';
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!trimmedEmail || !emailRegex.test(trimmedEmail)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Debe ingresar un correo electrónico válido para el propietario.',
              requestId: request.id,
            },
          });
        }

        const trimmedTelefono = telefono?.trim() || null;
        if (trimmedTelefono && trimmedTelefono.length < 6) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El teléfono debe contener al menos 6 dígitos o caracteres si se especifica.',
              requestId: request.id,
            },
          });
        }

        // Comprobación de unicidad de email en Usuario
        const existingUsuario = await prisma.usuario.findUnique({
          where: { email: trimmedEmail },
        });

        if (existingUsuario) {
          return reply.status(409).send({
            error: {
              code: 'DUPLICATE_OWNER_EMAIL',
              message: `Ya existe un usuario o propietario registrado con el correo "${trimmedEmail}".`,
              requestId: request.id,
            },
          });
        }

        // Exigir actor transaccional válido antes de registrar auditoría de dominio
        const actorUsuarioId = request.user?.usuarioId;
        if (!actorUsuarioId) {
          return reply.status(403).send({
            error: {
              code: 'DOMAIN_IDENTITY_REQUIRED',
              message: 'La cuenta no tiene una identidad de dominio vinculada para realizar acciones auditables de propietarios.',
              requestId: request.id,
            },
          });
        }

        // Verificar que el actor exista efectivamente como Usuario en la base de datos de dominio
        const actorDomain = await prisma.usuario.findUnique({
          where: { id: actorUsuarioId },
        });

        if (!actorDomain || !actorDomain.activo) {
          return reply.status(403).send({
            error: {
              code: 'DOMAIN_IDENTITY_REQUIRED',
              message: 'El actor transaccional no existe o no se encuentra activo en el dominio.',
              requestId: request.id,
            },
          });
        }

        const createdPropietario = await prisma.$transaction(async (tx) => {
          const usuario = await tx.usuario.create({
            data: {
              ...(id ? { id } : {}),
              nombre: trimmedNombre,
              email: trimmedEmail,
              telefono: trimmedTelefono,
              rol: 'PROPIETARIO',
              activo: true,
            },
            select: {
              id: true,
              codigo: true,
              nombre: true,
              email: true,
              telefono: true,
              rol: true,
              activo: true,
              creadoEn: true,
            },
          });

          await recordAuditEvent(tx, {
            entidad: 'Usuario',
            entidadId: usuario.id,
            accion: 'CREAR_PROPIETARIO',
            actor: actorUsuarioId,
            motivo: 'Registro de nuevo propietario de dominio',
            detalles: {
              nombre: usuario.nombre,
              email: usuario.email,
              hasTelefono: Boolean(usuario.telefono),
              rol: usuario.rol,
            },
            requestId: request.id,
          });

          return usuario;
        });

        return reply.status(201).send({
          id: createdPropietario.id,
          nombre: createdPropietario.nombre,
          email: createdPropietario.email,
          telefono: createdPropietario.telefono,
        });
      }
    );

    // 2. Listar propiedades con filtros
    app.get<{
      Querystring: {
        search?: string;
        estadoOperativo?: string;
        estadoPublicacion?: string;
        soloActivas?: string | boolean;
      };
    }>(
      '/api/propiedades',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR', 'PROPIETARIO']) },
      async (request, reply) => {
        const { search, estadoOperativo, estadoPublicacion, soloActivas } = request.query;

        const where: any = {};

        // Si el usuario es propietario, restringir estrictamente a sus propiedades por su identidad transaccional
        if (request.user?.rol === 'PROPIETARIO') {
          if (!request.user.usuarioId) {
            return reply.status(403).send({
              error: {
                code: 'DOMAIN_IDENTITY_REQUIRED',
                message: 'Se requiere una identidad transaccional (usuarioId) vinculada para acceder a recursos de propietario.',
                requestId: request.id,
              },
            });
          }
          where.propietarioId = request.user.usuarioId;
        }

        if (soloActivas === 'true' || soloActivas === true) {
          where.activa = true;
        }

        if (estadoOperativo && estadoOperativo !== 'TODOS') {
          if (ALLOWED_OPERATING_STATUS.includes(estadoOperativo as any)) {
            where.estadoOperativo = estadoOperativo;
          }
        }

        if (estadoPublicacion && estadoPublicacion !== 'TODOS') {
          if (ALLOWED_PUBLISHING_STATUS.includes(estadoPublicacion as any)) {
            where.estadoPublicacion = estadoPublicacion;
          }
        }

        if (search && search.trim() !== '') {
          const q = search.trim();
          where.OR = [
            { nombre: { contains: q, mode: 'insensitive' } },
            { direccion: { contains: q, mode: 'insensitive' } },
            { id: { contains: q, mode: 'insensitive' } },
            { codigo: { contains: q, mode: 'insensitive' } },
            { propietario: { nombre: { contains: q, mode: 'insensitive' } } },
          ];
        }

        const propiedades = await prisma.propiedad.findMany({
          where,
          include: {
            propietario: {
              select: { id: true, codigo: true, nombre: true, email: true, telefono: true },
            },
          },
          orderBy: { creadoEn: 'desc' },
        });

        const signedUrls = await resolveSignedUrlsSafe(
          storage,
          propiedades.map((p) => p.imagenPortadaPath),
          request.log
        );

        return propiedades.map((p) =>
          serializeProperty(p, p.imagenPortadaPath ? signedUrls.get(p.imagenPortadaPath) ?? null : null)
        );
      }
    );

    // 3. Consultar detalle de propiedad
    app.get<{ Params: { id: string } }>(
      '/api/propiedades/:id',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR', 'PROPIETARIO']) },
      async (request, reply) => {
        const { id } = request.params;
        const propiedad = await prisma.propiedad.findUnique({
          where: { id },
          include: {
            propietario: {
              select: { id: true, codigo: true, nombre: true, email: true, telefono: true },
            },
          },
        });

        if (!propiedad) {
          return reply.status(404).send({
            error: {
              code: 'PROPERTY_NOT_FOUND',
              message: `Propiedad no encontrada con ID "${id}".`,
              requestId: request.id,
            },
          });
        }

        // Restricción para rol PROPIETARIO: exige usuarioId y pertenencia estricta
        if (request.user?.rol === 'PROPIETARIO') {
          if (!request.user.usuarioId) {
            return reply.status(403).send({
              error: {
                code: 'DOMAIN_IDENTITY_REQUIRED',
                message: 'Se requiere una identidad transaccional (usuarioId) vinculada para acceder a recursos de propietario.',
                requestId: request.id,
              },
            });
          }
          if (propiedad.propietarioId !== request.user.usuarioId) {
            return reply.status(403).send({
              error: {
                code: 'FORBIDDEN',
                message: 'No tiene autorización para visualizar los datos de esta propiedad.',
                requestId: request.id,
              },
            });
          }
        }

        const signedUrl = await resolveSignedUrlSafe(storage, propiedad.imagenPortadaPath, request.log);
        return serializeProperty(propiedad, signedUrl);
      }
    );

    // 4. Crear propiedad (Transaccional y Auditable)
    app.post<{
      Body: {
        id?: string;
        nombre: string;
        colorHex?: string;
        propietarioId: string;
        direccion: string;
        estadoOperativo?: 'OPERATIVA' | 'EN_MANTENIMIENTO' | 'INACTIVA';
        estadoPublicacion?: 'PUBLICADA' | 'BORRADOR' | 'PAUSADA';
        capacidadHuespedes?: number;
        precioBaseNoche?: number;
        precioLimpieza?: number;
        moneda?: string;
      };
    }>(
      '/api/propiedades',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR']) },
      async (request, reply) => {
        const {
          id,
          nombre,
          colorHex,
          propietarioId,
          direccion,
          estadoOperativo = 'OPERATIVA',
          estadoPublicacion = 'BORRADOR',
          capacidadHuespedes = 2,
          precioBaseNoche = 200,
          precioLimpieza = 0,
          moneda = 'PEN',
        } = request.body || {};

        if (id && (!SAFE_ID_REGEX.test(id) || id.length > 64)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El identificador id contiene caracteres no válidos o longitud excedida.',
              requestId: request.id,
            },
          });
        }

        if (!nombre || typeof nombre !== 'string' || nombre.trim().length < 3 || nombre.trim().length > 150) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El nombre de la propiedad es obligatorio (entre 3 y 150 caracteres).',
              requestId: request.id,
            },
          });
        }

        if (colorHex !== undefined && (typeof colorHex !== 'string' || !COLOR_HEX_REGEX.test(colorHex))) {
          return reply.status(400).send({
            error: { code: 'VALIDATION_ERROR', message: 'El color debe tener el formato #RRGGBB.', requestId: request.id },
          });
        }

        if (!propietarioId || typeof propietarioId !== 'string' || propietarioId.trim() === '') {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Debe seleccionar un propietario responsable.',
              requestId: request.id,
            },
          });
        }

        if (!direccion || typeof direccion !== 'string' || direccion.trim().length < 5 || direccion.trim().length > 255) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'La dirección operativa es obligatoria (entre 5 y 255 caracteres).',
              requestId: request.id,
            },
          });
        }

        if (!ALLOWED_OPERATING_STATUS.includes(estadoOperativo)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: `El estado operativo debe ser uno de: ${ALLOWED_OPERATING_STATUS.join(', ')}.`,
              requestId: request.id,
            },
          });
        }

        if (!ALLOWED_PUBLISHING_STATUS.includes(estadoPublicacion)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: `El estado de publicación debe ser uno de: ${ALLOWED_PUBLISHING_STATUS.join(', ')}.`,
              requestId: request.id,
            },
          });
        }

        const numCapacidad = Number(capacidadHuespedes);
        if (!Number.isInteger(numCapacidad) || numCapacidad <= 0 || numCapacidad > 100) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'La capacidad de huéspedes debe ser un entero entre 1 y 100.',
              requestId: request.id,
            },
          });
        }

        const numPrecio = Number(precioBaseNoche);
        if (!Number.isFinite(numPrecio) || numPrecio <= 0) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El precio base por noche debe ser un número finito mayor a 0.',
              requestId: request.id,
            },
          });
        }

        const numLimpieza = Number(precioLimpieza);
        if (!Number.isFinite(numLimpieza) || numLimpieza < 0) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El precio de limpieza debe ser un número finito mayor o igual a 0.',
              requestId: request.id,
            },
          });
        }

        if (!ALLOWED_CURRENCIES.includes(moneda as any)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: `La moneda debe ser una de: ${ALLOWED_CURRENCIES.join(', ')}.`,
              requestId: request.id,
            },
          });
        }

        // Validar existencia de propietario
        const propietario = await prisma.usuario.findUnique({
          where: { id: propietarioId },
        });

        if (!propietario) {
          return reply.status(400).send({
            error: {
              code: 'OWNER_NOT_FOUND',
              message: `El propietario con ID "${propietarioId}" no existe.`,
              requestId: request.id,
            },
          });
        }

        // Verificar identidad de dominio activa antes de la escritura transaccional
        const actorDomainId = await resolveDomainActorFromDb(prisma, request, reply);
        if (actorDomainId === null) return;
        const actorLabel = request.user!.email;

        // Mutación y auditoría dentro de la misma transacción atómica
        const created = await prisma.$transaction(async (tx) => {
          const prop = await tx.propiedad.create({
            data: {
              ...(id ? { id } : {}),
              nombre: nombre.trim(),
              ...(colorHex !== undefined ? { colorHex: colorHex.toUpperCase() } : {}),
              propietarioId,
              direccion: direccion.trim(),
              estadoOperativo,
              estadoPublicacion,
              activa: true,
              capacidadHuespedes: numCapacidad,
              precioBaseNoche: numPrecio,
              precioLimpieza: numLimpieza,
              moneda,
            },
            include: {
              propietario: {
                select: { id: true, codigo: true, nombre: true },
              },
            },
          });

          await recordAuditEvent(tx, {
            entidad: 'Propiedad',
            entidadId: prop.id,
            accion: 'CREAR_PROPIEDAD',
            actor: actorLabel,
            motivo: 'Alta de propiedad en inventario',
            detalles: { nombre: prop.nombre, propietarioId: prop.propietarioId },
            requestId: request.id,
          });

          return prop;
        });

        return reply.status(201).send(serializeProperty(created, null));
      }
    );

    // 5. Actualizar propiedad (Transaccional y Auditable)
    app.patch<{
      Params: { id: string };
      Body: {
        nombre?: string;
        colorHex?: string;
        propietarioId?: string;
        direccion?: string;
        estadoOperativo?: 'OPERATIVA' | 'EN_MANTENIMIENTO' | 'INACTIVA';
        estadoPublicacion?: 'PUBLICADA' | 'BORRADOR' | 'PAUSADA';
        activa?: boolean;
        capacidadHuespedes?: number;
        precioBaseNoche?: number;
        precioLimpieza?: number;
        moneda?: string;
      };
    }>(
      '/api/propiedades/:id',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR']) },
      async (request, reply) => {
        const { id } = request.params;
        const body = request.body || {};

        const existing = await prisma.propiedad.findUnique({
          where: { id },
        });

        if (!existing) {
          return reply.status(404).send({
            error: {
              code: 'PROPERTY_NOT_FOUND',
              message: `Propiedad no encontrada con ID "${id}".`,
              requestId: request.id,
            },
          });
        }

        if (body.nombre !== undefined && (typeof body.nombre !== 'string' || body.nombre.trim().length < 3)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El nombre de la propiedad debe tener al menos 3 caracteres.',
              requestId: request.id,
            },
          });
        }

        if (body.colorHex !== undefined && (typeof body.colorHex !== 'string' || !COLOR_HEX_REGEX.test(body.colorHex))) {
          return reply.status(400).send({
            error: { code: 'VALIDATION_ERROR', message: 'El color debe tener el formato #RRGGBB.', requestId: request.id },
          });
        }

        if (body.direccion !== undefined && (typeof body.direccion !== 'string' || body.direccion.trim().length < 5)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'La dirección operativa debe tener al menos 5 caracteres.',
              requestId: request.id,
            },
          });
        }

        if (body.estadoOperativo !== undefined && !ALLOWED_OPERATING_STATUS.includes(body.estadoOperativo)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: `El estado operativo debe ser uno de: ${ALLOWED_OPERATING_STATUS.join(', ')}.`,
              requestId: request.id,
            },
          });
        }

        if (body.estadoPublicacion !== undefined && !ALLOWED_PUBLISHING_STATUS.includes(body.estadoPublicacion)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: `El estado de publicación debe ser uno de: ${ALLOWED_PUBLISHING_STATUS.join(', ')}.`,
              requestId: request.id,
            },
          });
        }

        if (body.precioBaseNoche !== undefined) {
          const numPrecio = Number(body.precioBaseNoche);
          if (!Number.isFinite(numPrecio) || numPrecio <= 0) {
            return reply.status(400).send({
              error: {
                code: 'VALIDATION_ERROR',
                message: 'El precio base por noche debe ser un número finito mayor a 0.',
                requestId: request.id,
              },
            });
          }
        }

        if (body.precioLimpieza !== undefined) {
          const numLimpieza = Number(body.precioLimpieza);
          if (!Number.isFinite(numLimpieza) || numLimpieza < 0) {
            return reply.status(400).send({
              error: {
                code: 'VALIDATION_ERROR',
                message: 'El precio de limpieza debe ser un número finito mayor o igual a 0.',
                requestId: request.id,
              },
            });
          }
        }

        if (body.capacidadHuespedes !== undefined) {
          const numCap = Number(body.capacidadHuespedes);
          if (!Number.isInteger(numCap) || numCap <= 0 || numCap > 100) {
            return reply.status(400).send({
              error: {
                code: 'VALIDATION_ERROR',
                message: 'La capacidad de huéspedes debe ser un entero entre 1 y 100.',
                requestId: request.id,
              },
            });
          }
        }

        if (body.propietarioId && body.propietarioId !== existing.propietarioId) {
          const ownerExists = await prisma.usuario.findUnique({
            where: { id: body.propietarioId },
          });
          if (!ownerExists) {
            return reply.status(400).send({
              error: {
                code: 'OWNER_NOT_FOUND',
                message: `El propietario con ID "${body.propietarioId}" no existe.`,
                requestId: request.id,
              },
            });
          }
        }

        // Verificar identidad de dominio activa antes de la escritura transaccional
        const actorDomainId = await resolveDomainActorFromDb(prisma, request, reply);
        if (actorDomainId === null) return;
        const actorLabel = request.user!.email;

        const updated = await prisma.$transaction(async (tx) => {
          const prop = await tx.propiedad.update({
            where: { id },
            data: {
              ...(body.nombre !== undefined ? { nombre: body.nombre.trim() } : {}),
              ...(body.colorHex !== undefined ? { colorHex: body.colorHex.toUpperCase() } : {}),
              ...(body.propietarioId !== undefined ? { propietarioId: body.propietarioId } : {}),
              ...(body.direccion !== undefined ? { direccion: body.direccion.trim() } : {}),
              ...(body.estadoOperativo !== undefined ? { estadoOperativo: body.estadoOperativo } : {}),
              ...(body.estadoPublicacion !== undefined ? { estadoPublicacion: body.estadoPublicacion } : {}),
              ...(body.activa !== undefined ? { activa: body.activa } : {}),
              ...(body.capacidadHuespedes !== undefined ? { capacidadHuespedes: Number(body.capacidadHuespedes) } : {}),
              ...(body.precioBaseNoche !== undefined ? { precioBaseNoche: Number(body.precioBaseNoche) } : {}),
              ...(body.precioLimpieza !== undefined ? { precioLimpieza: Number(body.precioLimpieza) } : {}),
              ...(body.moneda !== undefined ? { moneda: body.moneda } : {}),
            },
            include: {
              propietario: {
                select: { id: true, codigo: true, nombre: true },
              },
            },
          });

          await recordAuditEvent(tx, {
            entidad: 'Propiedad',
            entidadId: prop.id,
            accion: 'ACTUALIZAR_PROPIEDAD',
            actor: actorLabel,
            motivo: 'Actualización de ficha de propiedad',
            detalles: body as Record<string, unknown>,
            requestId: request.id,
          });

          return prop;
        });

        const signedUrl = await resolveSignedUrlSafe(storage, updated.imagenPortadaPath, request.log);
        return serializeProperty(updated, signedUrl);
      }
    );

    // 6. Activar o desactivar propiedad lógicamente (Inmunidad financiera y transaccional)
    app.patch<{
      Params: { id: string };
      Body: { activa: boolean };
    }>(
      '/api/propiedades/:id/activa',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR']) },
      async (request, reply) => {
        const { id } = request.params;
        const { activa } = request.body || {};

        if (typeof activa !== 'boolean') {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El campo "activa" debe ser un booleano (true o false).',
              requestId: request.id,
            },
          });
        }

        const existing = await prisma.propiedad.findUnique({
          where: { id },
        });

        if (!existing) {
          return reply.status(404).send({
            error: {
              code: 'PROPERTY_NOT_FOUND',
              message: `Propiedad no encontrada con ID "${id}".`,
              requestId: request.id,
            },
          });
        }

        // Verificar identidad de dominio activa antes de la escritura transaccional
        const actorDomainId = await resolveDomainActorFromDb(prisma, request, reply);
        if (actorDomainId === null) return;
        const actorLabel = request.user!.email;

        const updated = await prisma.$transaction(async (tx) => {
          const prop = await tx.propiedad.update({
            where: { id },
            data: {
              activa,
              estadoOperativo: activa ? 'OPERATIVA' : 'INACTIVA',
              estadoPublicacion: activa ? existing.estadoPublicacion : 'PAUSADA',
            },
            include: {
              propietario: {
                select: { id: true, codigo: true, nombre: true },
              },
            },
          });

          await recordAuditEvent(tx, {
            entidad: 'Propiedad',
            entidadId: prop.id,
            accion: activa ? 'ACTIVAR_PROPIEDAD' : 'DESACTIVAR_PROPIEDAD',
            actor: actorLabel,
            motivo: activa ? 'Reactivación operativa' : 'Desactivación lógica para preservar historial',
            requestId: request.id,
          });

          return prop;
        });

        const signedUrl = await resolveSignedUrlSafe(storage, updated.imagenPortadaPath, request.log);
        return serializeProperty(updated, signedUrl);
      }
    );

    // 7. Subir o reemplazar foto de portada de propiedad
    app.put<{
      Params: { id: string };
      Body: {
        fileName?: string;
        mimeType?: string;
        dataBase64?: string;
      };
    }>(
      '/api/propiedades/:id/imagen-portada',
      {
        preHandler: requireAuth(['ADMIN', 'OPERADOR']),
        bodyLimit: 4 * 1024 * 1024,
      },
      async (request, reply) => {
        const { id } = request.params;
        const existing = await prisma.propiedad.findUnique({
          where: { id },
          include: {
            propietario: {
              select: { id: true, codigo: true, nombre: true },
            },
          },
        });

        if (!existing) {
          return reply.status(404).send({
            error: {
              code: 'PROPERTY_NOT_FOUND',
              message: `Propiedad no encontrada con ID "${id}".`,
              requestId: request.id,
            },
          });
        }

        const validation = validateCoverImagePayload(request.body || {});
        if (!validation.ok) {
          return reply.status(400).send({
            error: {
              code: validation.code,
              message: validation.message,
              requestId: request.id,
            },
          });
        }

        if (!storage.isConfigured()) {
          return reply.status(503).send({
            error: {
              code: 'STORAGE_NOT_CONFIGURED',
              message: 'El almacenamiento de imágenes no está configurado en el servidor.',
              requestId: request.id,
            },
          });
        }

        const actorDomainId = await resolveDomainActorFromDb(prisma, request, reply);
        if (actorDomainId === null) return;
        const actorLabel = request.user!.email;

        const newPath = buildPropertyCoverObjectPath(existing.id, validation.extension);

        // 1) Subir la nueva imagen primero: si falla, la imagen anterior queda intacta en BD y Storage
        try {
          await storage.upload(newPath, validation.buffer, validation.mimeType);
        } catch (err) {
          request.log.error({ err, propiedadId: existing.id }, 'Error al subir nueva portada a Storage');
          return reply.status(502).send({
            error: {
              code: 'STORAGE_UPLOAD_FAILED',
              message:
                'No se pudo guardar la nueva foto de portada. La imagen anterior se ha conservado intacta.',
              requestId: request.id,
            },
          });
        }

        // 2) Actualizar referencia transaccionalmente con compare-and-swap antes de borrar el objeto anterior
        type PutTxOutcome =
          | { status: 'NOT_FOUND' }
          | { status: 'CONFLICT' }
          | { status: 'UPDATED'; prop: SerializablePropertyRow; replacedPath: string | null };

        let txOutcome: PutTxOutcome = { status: 'CONFLICT' };
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            txOutcome = await prisma.$transaction(async (tx): Promise<PutTxOutcome> => {
              const current = await tx.propiedad.findUnique({
                where: { id: existing.id },
                select: { id: true, imagenPortadaPath: true },
              });
              if (!current) {
                return { status: 'NOT_FOUND' };
              }

              const expectedPreviousPath = current.imagenPortadaPath;
              const casResult = await tx.propiedad.updateMany({
                where: {
                  id: existing.id,
                  imagenPortadaPath: expectedPreviousPath,
                },
                data: { imagenPortadaPath: newPath },
              });

              if (casResult.count === 0) {
                return { status: 'CONFLICT' };
              }

              const prop = await tx.propiedad.findUnique({
                where: { id: existing.id },
                include: {
                  propietario: {
                    select: { id: true, codigo: true, nombre: true },
                  },
                },
              });

              if (!prop) {
                return { status: 'NOT_FOUND' };
              }

              await recordAuditEvent(tx, {
                entidad: 'Propiedad',
                entidadId: prop.id,
                accion: 'ACTUALIZAR_IMAGEN_PROPIEDAD',
                actor: actorLabel,
                motivo: expectedPreviousPath
                  ? 'Reemplazo de foto de portada'
                  : 'Carga de foto de portada',
                detalles: {
                  fileName: validation.fileName,
                  mimeType: validation.mimeType,
                  sizeBytes: validation.sizeBytes,
                  previousPath: expectedPreviousPath,
                  newPath,
                },
                requestId: request.id,
              });

              return {
                status: 'UPDATED',
                prop,
                replacedPath: expectedPreviousPath,
              };
            });

            if (txOutcome.status !== 'CONFLICT') {
              break;
            }
          }
        } catch (err) {
          await removeStorageObjectIfUnreferenced(
            prisma,
            storage,
            newPath,
            request.log,
            'PUT /imagen-portada rollback tras error de persistencia'
          );
          throw err;
        }

        if (txOutcome.status === 'NOT_FOUND') {
          await removeStorageObjectIfUnreferenced(
            prisma,
            storage,
            newPath,
            request.log,
            'PUT /imagen-portada propiedad eliminada durante transacción'
          );
          return reply.status(404).send({
            error: {
              code: 'PROPERTY_NOT_FOUND',
              message: `Propiedad no encontrada con ID "${id}".`,
              requestId: request.id,
            },
          });
        }

        if (txOutcome.status === 'CONFLICT') {
          await removeStorageObjectIfUnreferenced(
            prisma,
            storage,
            newPath,
            request.log,
            'PUT /imagen-portada conflicto concurrente'
          );
          return reply.status(409).send({
            error: {
              code: 'CONCURRENT_MODIFICATION',
              message:
                'La portada de la propiedad fue modificada concurrentemente. Intente nuevamente.',
              requestId: request.id,
            },
          });
        }

        // 3) Solo tras confirmar el cambio en BD, eliminar el objeto anterior únicamente si ya no está referenciado
        if (txOutcome.replacedPath && txOutcome.replacedPath !== newPath) {
          await removeStorageObjectIfUnreferenced(
            prisma,
            storage,
            txOutcome.replacedPath,
            request.log,
            'PUT /imagen-portada limpieza objeto reemplazado'
          );
        }

        const signedUrl = await resolveSignedUrlSafe(
          storage,
          txOutcome.prop.imagenPortadaPath,
          request.log
        );
        return serializeProperty(txOutcome.prop, signedUrl);
      }
    );

    // 8. Quitar foto de portada de propiedad
    app.delete<{ Params: { id: string } }>(
      '/api/propiedades/:id/imagen-portada',
      { preHandler: requireAuth(['ADMIN', 'OPERADOR']) },
      async (request, reply) => {
        const { id } = request.params;
        const existing = await prisma.propiedad.findUnique({
          where: { id },
          include: {
            propietario: {
              select: { id: true, codigo: true, nombre: true },
            },
          },
        });

        if (!existing) {
          return reply.status(404).send({
            error: {
              code: 'PROPERTY_NOT_FOUND',
              message: `Propiedad no encontrada con ID "${id}".`,
              requestId: request.id,
            },
          });
        }

        if (!existing.imagenPortadaPath) {
          return serializeProperty(existing, null);
        }

        if (!storage.isConfigured()) {
          return reply.status(503).send({
            error: {
              code: 'STORAGE_NOT_CONFIGURED',
              message: 'El almacenamiento de imágenes no está configurado en el servidor.',
              requestId: request.id,
            },
          });
        }

        const actorDomainId = await resolveDomainActorFromDb(prisma, request, reply);
        if (actorDomainId === null) return;
        const actorLabel = request.user!.email;

        // 1) Desvincular transaccionalmente la referencia en BD ANTES de limpiar Storage
        type DeleteTxOutcome =
          | { status: 'NOT_FOUND' }
          | { status: 'CONFLICT' }
          | { status: 'ALREADY_EMPTY'; prop: SerializablePropertyRow }
          | { status: 'REMOVED'; prop: SerializablePropertyRow; removedPath: string };

        let txOutcome: DeleteTxOutcome = { status: 'CONFLICT' };
        for (let attempt = 0; attempt < 3; attempt++) {
          txOutcome = await prisma.$transaction(async (tx): Promise<DeleteTxOutcome> => {
            const current = await tx.propiedad.findUnique({
              where: { id: existing.id },
              include: {
                propietario: {
                  select: { id: true, codigo: true, nombre: true },
                },
              },
            });

            if (!current) {
              return { status: 'NOT_FOUND' };
            }

            if (!current.imagenPortadaPath) {
              return { status: 'ALREADY_EMPTY', prop: current };
            }

            const pathToRemove = current.imagenPortadaPath;
            const casResult = await tx.propiedad.updateMany({
              where: {
                id: existing.id,
                imagenPortadaPath: pathToRemove,
              },
              data: { imagenPortadaPath: null },
            });

            if (casResult.count === 0) {
              return { status: 'CONFLICT' };
            }

            const prop = await tx.propiedad.findUnique({
              where: { id: existing.id },
              include: {
                propietario: {
                  select: { id: true, codigo: true, nombre: true },
                },
              },
            });

            if (!prop) {
              return { status: 'NOT_FOUND' };
            }

            await recordAuditEvent(tx, {
              entidad: 'Propiedad',
              entidadId: prop.id,
              accion: 'ELIMINAR_IMAGEN_PROPIEDAD',
              actor: actorLabel,
              motivo: 'Eliminación de foto de portada',
              detalles: { previousPath: pathToRemove },
              requestId: request.id,
            });

            return {
              status: 'REMOVED',
              prop,
              removedPath: pathToRemove,
            };
          });

          if (txOutcome.status !== 'CONFLICT') {
            break;
          }
        }

        if (txOutcome.status === 'NOT_FOUND') {
          return reply.status(404).send({
            error: {
              code: 'PROPERTY_NOT_FOUND',
              message: `Propiedad no encontrada con ID "${id}".`,
              requestId: request.id,
            },
          });
        }

        if (txOutcome.status === 'CONFLICT') {
          return reply.status(409).send({
            error: {
              code: 'CONCURRENT_MODIFICATION',
              message:
                'La portada de la propiedad fue modificada concurrentemente. Intente nuevamente.',
              requestId: request.id,
            },
          });
        }

        if (txOutcome.status === 'ALREADY_EMPTY') {
          return serializeProperty(txOutcome.prop, null);
        }

        // 2) Solo tras confirmar en BD, eliminar de Storage si ya no está referenciado
        await removeStorageObjectIfUnreferenced(
          prisma,
          storage,
          txOutcome.removedPath,
          request.log,
          'DELETE /imagen-portada limpieza tras commit'
        );

        return serializeProperty(txOutcome.prop, null);
      }
    );
  };
}

