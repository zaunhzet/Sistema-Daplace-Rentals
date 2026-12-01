import type { FastifyInstance } from 'fastify';
import type { Prisma, PrismaClient, RolUsuario } from '../generated/prisma/client.js';
import { requireAuth, resolveDomainActorFromDb } from '../shared/auth.js';
import { recordAuditEvent } from '../shared/audit.js';
import { AuthService } from '../modules/auth/auth.service.js';

type ManagedUserRole = 'ADMINISTRADOR' | 'OPERADOR' | 'PROPIETARIO' | 'CLIENTE';

const ALLOWED_ROLES: readonly ManagedUserRole[] = [
  'ADMINISTRADOR',
  'OPERADOR',
  'PROPIETARIO',
  'CLIENTE',
];

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAPLACE_DOMAIN_REGEX = /^[a-z0-9._%+-]+@daplace\.pe$/i;

function isAllowedRole(rol: unknown): rol is ManagedUserRole {
  return typeof rol === 'string' && (ALLOWED_ROLES as readonly string[]).includes(rol);
}

function mapUserRoleToDomainRole(rol: ManagedUserRole): RolUsuario | null {
  switch (rol) {
    case 'ADMINISTRADOR':
      return 'ADMIN';
    case 'OPERADOR':
      return 'OPERADOR';
    case 'PROPIETARIO':
      return 'PROPIETARIO';
    case 'CLIENTE':
    default:
      return null;
  }
}

const ADMIN_GUARD_LOCK_KEY = 742910381;

async function acquireAdminGuardLock(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_GUARD_LOCK_KEY})`;
}

function isOwnerIdentity(user: { rol: string; usuario?: { rol: string } | null }): boolean {
  return user.rol === 'PROPIETARIO' || user.usuario?.rol === 'PROPIETARIO';
}

function isIncompatibleDomainRolePair(
  existingDomainRol: RolUsuario,
  targetDomainRol: RolUsuario | null
): boolean {
  if (existingDomainRol === 'PROPIETARIO' && targetDomainRol !== 'PROPIETARIO') {
    return true;
  }
  if ((existingDomainRol === 'ADMIN' || existingDomainRol === 'OPERADOR') && targetDomainRol === 'PROPIETARIO') {
    return true;
  }
  return false;
}

async function countActiveAdmins(tx: Prisma.TransactionClient | PrismaClient): Promise<number> {
  return tx.user.count({
    where: {
      rol: 'ADMINISTRADOR',
      isActive: true,
    },
  });
}

async function hasHistoricalRecords(
  tx: Prisma.TransactionClient,
  targetUser: { id: string; email: string; usuarioId: string | null }
): Promise<boolean> {
  const auditCount = await tx.auditoriaEvento.count({
    where: { actor: targetUser.email },
  });
  if (auditCount > 0) return true;

  if (!targetUser.usuarioId) return false;
  const uid = targetUser.usuarioId;

  const counts = await Promise.all([
    tx.propiedad.count({ where: { propietarioId: uid } }),
    tx.pago.count({ where: { OR: [{ registradoPorId: uid }, { conciliadoPorId: uid }] } }),
    tx.movimientoGarantia.count({ where: { actorId: uid } }),
    tx.gasto.count({
      where: { OR: [{ registradoPorId: uid }, { aprobadoPorId: uid }, { anuladoPorId: uid }] },
    }),
    tx.sustentoGasto.count({ where: { registradoPorId: uid } }),
    tx.evidenciaPago.count({ where: { registradoPorId: uid } }),
    tx.contratoReserva.count({
      where: { OR: [{ registradoPorId: uid }, { validadoPorId: uid }] },
    }),
    tx.ordenTrabajo.count({
      where: { OR: [{ asignadoAId: uid }, { creadoPorId: uid }] },
    }),
    tx.notificacionInterna.count({ where: { usuarioId: uid } }),
  ]);

  return counts.some((c) => c > 0);
}

interface CreateStaffBody {
  nombre: string;
  email: string;
  password: string;
  rol: ManagedUserRole;
  cargo?: string;
  telefono?: string;
  usuarioId?: string;
}

interface UpdateStaffStatusBody {
  activo: boolean;
}

interface UpdateStaffRoleBody {
  rol: ManagedUserRole;
}

interface UpdateStaffPasswordBody {
  password: string;
}

export function registerStaffRoutes(prisma: PrismaClient) {
  return async (app: FastifyInstance) => {
    // 1. Listar cuentas de usuarios del sistema (Solo ADMINISTRADOR)
    app.get(
      '/api/usuarios/internos',
      { preHandler: requireAuth(['ADMIN']) },
      async (_request, _reply) => {
        const users = await prisma.user.findMany({
          include: {
            usuario: {
              select: {
                id: true,
                codigo: true,
                nombre: true,
                email: true,
                telefono: true,
                rol: true,
                activo: true,
                _count: {
                  select: { propiedades: true },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        });

        return {
          data: users.map((u) => ({
            id: u.id,
            email: u.email,
            nombre: u.nombre,
            cargo: u.cargo,
            rol: u.rol,
            isActive: u.isActive,
            usuarioId: u.usuarioId,
            createdAt: u.createdAt.toISOString(),
            updatedAt: u.updatedAt.toISOString(),
            usuario: u.usuario
              ? {
                  id: u.usuario.id,
                  codigo: u.usuario.codigo,
                  nombre: u.usuario.nombre,
                  email: u.usuario.email,
                  telefono: u.usuario.telefono,
                  rol: u.usuario.rol,
                  activo: u.usuario.activo,
                  propiedadesCount: u.usuario._count.propiedades,
                }
              : null,
          })),
        };
      }
    );

    // 1b. Listar propietarios existentes disponibles para vincular cuenta de acceso (Solo ADMINISTRADOR)
    app.get(
      '/api/usuarios/propietarios-disponibles',
      { preHandler: requireAuth(['ADMIN']) },
      async (_request, _reply) => {
        const owners = await prisma.usuario.findMany({
          where: {
            rol: 'PROPIETARIO',
            user: null,
          },
          orderBy: { nombre: 'asc' },
          select: {
            id: true,
            codigo: true,
            nombre: true,
            email: true,
            telefono: true,
            activo: true,
            _count: {
              select: { propiedades: true },
            },
          },
        });

        return {
          data: owners.map((o) => ({
            id: o.id,
            codigo: o.codigo,
            nombre: o.nombre,
            email: o.email,
            telefono: o.telefono,
            activo: o.activo,
            propiedadesCount: o._count.propiedades,
          })),
        };
      }
    );

    // 2. Crear nueva cuenta interna con vínculo explícito User/Usuario (Solo ADMINISTRADOR)
    app.post<{
      Body: CreateStaffBody;
    }>(
      '/api/usuarios/internos',
      { preHandler: requireAuth(['ADMIN']) },
      async (request, reply) => {
        const adminActorId = await resolveDomainActorFromDb(prisma, request, reply);
        if (!adminActorId) return;

        const { nombre, email, password, rol, cargo, telefono, usuarioId } = request.body || {};

        if (!nombre || nombre.trim().length < 2) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El nombre completo debe tener al menos 2 caracteres.',
              requestId: request.id,
            },
          });
        }

        const trimmedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        if (!trimmedEmail || !EMAIL_FORMAT_REGEX.test(trimmedEmail)) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El correo electrónico proporcionado no tiene un formato válido.',
              requestId: request.id,
            },
          });
        }

        if (!DAPLACE_DOMAIN_REGEX.test(trimmedEmail)) {
          return reply.status(400).send({
            error: {
              code: 'INVALID_EMAIL_DOMAIN',
              message: 'Todos los correos de acceso deben pertenecer al dominio institucional @daplace.pe.',
              requestId: request.id,
            },
          });
        }

        if (!password || password.length < 8) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'La contraseña debe contener al menos 8 caracteres.',
              requestId: request.id,
            },
          });
        }

        if (!isAllowedRole(rol)) {
          return reply.status(400).send({
            error: {
              code: 'INVALID_STAFF_ROLE',
              message:
                'El rol especificado no es válido. Los roles permitidos son ADMINISTRADOR, OPERADOR, PROPIETARIO o CLIENTE.',
              requestId: request.id,
            },
          });
        }

        const linkedOwnerId =
          typeof usuarioId === 'string' && usuarioId.trim() !== '' ? usuarioId.trim() : null;

        if (linkedOwnerId && rol !== 'PROPIETARIO') {
          return reply.status(400).send({
            error: {
              code: 'INVALID_OWNER_LINK',
              message: 'La vinculación con un propietario existente solo está disponible para cuentas con rol PROPIETARIO.',
              requestId: request.id,
            },
          });
        }

        const normalizedEmail = trimmedEmail;

        // Verificar si ya existe cuenta de autenticación con ese email
        const existingAuthUser = await prisma.user.findUnique({
          where: { email: normalizedEmail },
        });

        if (existingAuthUser) {
          return reply.status(409).send({
            error: {
              code: 'EMAIL_ALREADY_EXISTS',
              message: `Ya existe una cuenta de usuario registrada con el correo ${normalizedEmail}.`,
              requestId: request.id,
            },
          });
        }

        if (linkedOwnerId) {
          const existingOwner = await prisma.usuario.findUnique({
            where: { id: linkedOwnerId },
            include: { user: true },
          });

          if (!existingOwner) {
            return reply.status(404).send({
              error: {
                code: 'OWNER_NOT_FOUND',
                message: 'No se encontró el propietario seleccionado para vincular.',
                requestId: request.id,
              },
            });
          }

          if (existingOwner.rol !== 'PROPIETARIO') {
            return reply.status(400).send({
              error: {
                code: 'INVALID_OWNER_LINK',
                message: 'La identidad seleccionada no corresponde a un propietario.',
                requestId: request.id,
              },
            });
          }

          if (existingOwner.user) {
            return reply.status(409).send({
              error: {
                code: 'OWNER_ALREADY_LINKED',
                message: 'Este propietario ya cuenta con un usuario de acceso vinculado.',
                requestId: request.id,
              },
            });
          }
        }

        // Hash seguro con Argon2id
        const passwordHash = await AuthService.hashPassword(password);
        const domainRol = mapUserRoleToDomainRole(rol);

        const outcome = await prisma.$transaction(async (tx) => {
          let domainUser = null;

          if (linkedOwnerId) {
            domainUser = await tx.usuario.findUnique({
              where: { id: linkedOwnerId },
              include: {
                user: true,
                _count: { select: { propiedades: true } },
              },
            });
            if (!domainUser) {
              return { status: 'OWNER_NOT_FOUND' as const };
            }
            if (domainUser.rol !== 'PROPIETARIO') {
              return {
                status: 'INCOMPATIBLE_IDENTITY_ROLE' as const,
                message: 'La identidad seleccionada no corresponde a un propietario.',
              };
            }
            if (domainUser.user) {
              return {
                status: 'CONFLICT' as const,
                code: 'OWNER_ALREADY_LINKED',
                message: 'El propietario ya se encuentra vinculado a otra cuenta de acceso.',
              };
            }
            if (!domainUser.activo) {
              domainUser = await tx.usuario.update({
                where: { id: domainUser.id },
                data: { activo: true },
                include: {
                  user: true,
                  _count: { select: { propiedades: true } },
                },
              });
            }
          } else if (domainRol !== null) {
            // Para ADMINISTRADOR, OPERADOR o PROPIETARIO sin ID explícito:
            // impedir que la coincidencia de correo transforme un PROPIETARIO en ADMIN/OPERADOR o viceversa.
            const existingByEmail = await tx.usuario.findUnique({
              where: { email: normalizedEmail },
              include: {
                user: true,
                _count: { select: { propiedades: true } },
              },
            });

            if (existingByEmail) {
              if (isIncompatibleDomainRolePair(existingByEmail.rol, domainRol)) {
                return {
                  status: 'INCOMPATIBLE_IDENTITY_ROLE' as const,
                  message:
                    existingByEmail.rol === 'PROPIETARIO'
                      ? `El correo ${normalizedEmail} pertenece a una identidad PROPIETARIO existente y no puede transformarse en ${rol}.`
                      : `El correo ${normalizedEmail} pertenece a una identidad interna (${existingByEmail.rol}) y no puede transformarse en PROPIETARIO.`,
                };
              }
              if (existingByEmail.user) {
                return {
                  status: 'CONFLICT' as const,
                  code: 'IDENTITY_ALREADY_LINKED',
                  message: 'La identidad de dominio ya se encuentra vinculada a otra cuenta de acceso.',
                };
              }
              domainUser = await tx.usuario.update({
                where: { id: existingByEmail.id },
                data: {
                  nombre: nombre.trim(),
                  rol: domainRol,
                  activo: true,
                  telefono: telefono?.trim() || existingByEmail.telefono,
                },
                include: {
                  user: true,
                  _count: { select: { propiedades: true } },
                },
              });
            } else {
              domainUser = await tx.usuario.create({
                data: {
                  nombre: nombre.trim(),
                  email: normalizedEmail,
                  rol: domainRol,
                  activo: true,
                  telefono: telefono?.trim() || null,
                },
                include: {
                  user: true,
                  _count: { select: { propiedades: true } },
                },
              });
            }
          }

          const newUser = await tx.user.create({
            data: {
              email: normalizedEmail,
              passwordHash,
              nombre: nombre.trim(),
              cargo: cargo?.trim() || null,
              rol,
              isActive: true,
              usuarioId: domainUser ? domainUser.id : null,
            },
          });

          await recordAuditEvent(tx, {
            entidad: 'User',
            entidadId: newUser.id,
            accion: 'CREAR_CUENTA_INTERNA',
            actor: request.user?.email || 'admin@daplace.pe',
            motivo: `Alta de cuenta con rol ${rol}${domainUser ? ` vinculada a ${domainUser.id}` : ''}`,
            detalles: {
              email: normalizedEmail,
              rol,
              cargo: cargo?.trim() || null,
              usuarioId: domainUser ? domainUser.id : null,
            },
            requestId: request.id,
          });

          return {
            status: 'CREATED' as const,
            user: newUser,
            usuario: domainUser,
          };
        });

        if (outcome.status === 'OWNER_NOT_FOUND') {
          return reply.status(404).send({
            error: {
              code: 'OWNER_NOT_FOUND',
              message: 'No se encontró el propietario seleccionado para vincular.',
              requestId: request.id,
            },
          });
        }

        if (outcome.status === 'INCOMPATIBLE_IDENTITY_ROLE') {
          return reply.status(409).send({
            error: {
              code: 'INCOMPATIBLE_IDENTITY_ROLE',
              message: outcome.message,
              requestId: request.id,
            },
          });
        }

        if (outcome.status === 'CONFLICT') {
          return reply.status(409).send({
            error: {
              code: outcome.code,
              message: outcome.message,
              requestId: request.id,
            },
          });
        }

        return reply.status(201).send({
          data: {
            id: outcome.user.id,
            email: outcome.user.email,
            nombre: outcome.user.nombre,
            cargo: outcome.user.cargo,
            rol: outcome.user.rol,
            isActive: outcome.user.isActive,
            usuarioId: outcome.user.usuarioId,
            createdAt: outcome.user.createdAt.toISOString(),
            updatedAt: outcome.user.updatedAt.toISOString(),
            usuario: outcome.usuario
              ? {
                  id: outcome.usuario.id,
                  codigo: outcome.usuario.codigo,
                  nombre: outcome.usuario.nombre,
                  email: outcome.usuario.email,
                  telefono: outcome.usuario.telefono,
                  rol: outcome.usuario.rol,
                  activo: outcome.usuario.activo,
                  propiedadesCount: outcome.usuario._count.propiedades,
                }
              : null,
          },
        });
      }
    );

    // 3. Activar o desactivar cuenta interna (Solo ADMINISTRADOR)
    app.patch<{
      Params: { id: string };
      Body: UpdateStaffStatusBody;
    }>(
      '/api/usuarios/internos/:id/estado',
      { preHandler: requireAuth(['ADMIN']) },
      async (request, reply) => {
        const adminActorId = await resolveDomainActorFromDb(prisma, request, reply);
        if (!adminActorId) return;

        const { id } = request.params;
        const { activo } = request.body || {};

        if (typeof activo !== 'boolean') {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'El campo "activo" debe ser un booleano (true o false).',
              requestId: request.id,
            },
          });
        }

        // Prevenir auto-desactivación del propio administrador
        if (
          id === request.user?.id ||
          (request.user?.usuarioId && id === request.user.usuarioId)
        ) {
          return reply.status(400).send({
            error: {
              code: 'CANNOT_DEACTIVATE_OWN_ACCOUNT',
              message: 'Por seguridad, un administrador no puede desactivar su propia cuenta activa.',
              requestId: request.id,
            },
          });
        }

        const outcome = await prisma.$transaction(async (tx) => {
          await acquireAdminGuardLock(tx);

          const freshTarget = await tx.user.findUnique({
            where: { id },
            include: { usuario: true },
          });

          if (!freshTarget) {
            return { status: 'NOT_FOUND' as const };
          }

          if (!activo && freshTarget.rol === 'ADMINISTRADOR' && freshTarget.isActive) {
            const activeAdmins = await countActiveAdmins(tx);
            if (activeAdmins <= 1) {
              return { status: 'LAST_ADMIN' as const };
            }
          }

          const updatedUser = await tx.user.update({
            where: { id },
            data: { isActive: activo },
          });

          // Separar revocación de acceso de un propietario de su identidad de dominio:
          // nunca desactivar la entidad Usuario del propietario para preservar sus propiedades e historial.
          let updatedUsuario = freshTarget.usuario;
          if (freshTarget.usuarioId && !isOwnerIdentity(freshTarget)) {
            updatedUsuario = await tx.usuario.update({
              where: { id: freshTarget.usuarioId },
              data: { activo },
            });
          }

          // Si se desactiva, revocar todas las sesiones activas en auth_sessions
          if (!activo) {
            await tx.authSession.updateMany({
              where: {
                userId: id,
                revokedAt: null,
              },
              data: {
                revokedAt: new Date(),
              },
            });
          }

          const accion = activo ? 'ACTIVAR_CUENTA_INTERNA' : 'DESACTIVAR_CUENTA_INTERNA';
          await recordAuditEvent(tx, {
            entidad: 'User',
            entidadId: id,
            accion,
            actor: request.user?.email || 'admin@daplace.pe',
            motivo: `Cambio de estado administrativo a ${activo ? 'ACTIVO' : 'INACTIVO'}`,
            detalles: {
              email: freshTarget.email,
              nuevoEstado: activo,
              usuarioId: freshTarget.usuarioId,
              identidadPropietarioPreservada: isOwnerIdentity(freshTarget),
            },
            requestId: request.id,
          });

          return { status: 'OK' as const, user: updatedUser, usuario: updatedUsuario };
        });

        if (outcome.status === 'NOT_FOUND') {
          return reply.status(404).send({
            error: {
              code: 'USER_NOT_FOUND',
              message: 'No se encontró la cuenta de usuario especificada.',
              requestId: request.id,
            },
          });
        }

        if (outcome.status === 'LAST_ADMIN') {
          return reply.status(409).send({
            error: {
              code: 'LAST_ADMIN_PROTECTED',
              message: 'No puedes dejar el sistema sin al menos un administrador activo.',
              requestId: request.id,
            },
          });
        }

        return {
          data: {
            id: outcome.user.id,
            email: outcome.user.email,
            nombre: outcome.user.nombre,
            cargo: outcome.user.cargo,
            rol: outcome.user.rol,
            isActive: outcome.user.isActive,
            usuarioId: outcome.user.usuarioId,
            createdAt: outcome.user.createdAt.toISOString(),
            updatedAt: outcome.user.updatedAt.toISOString(),
            usuario: outcome.usuario
              ? {
                  id: outcome.usuario.id,
                  codigo: outcome.usuario.codigo,
                  nombre: outcome.usuario.nombre,
                  email: outcome.usuario.email,
                  telefono: outcome.usuario.telefono,
                  rol: outcome.usuario.rol,
                  activo: outcome.usuario.activo,
                }
              : null,
          },
        };
      }
    );

    // 4. Modificar rol de usuario (Solo ADMINISTRADOR)
    app.patch<{
      Params: { id: string };
      Body: UpdateStaffRoleBody;
    }>(
      '/api/usuarios/internos/:id/rol',
      { preHandler: requireAuth(['ADMIN']) },
      async (request, reply) => {
        const adminActorId = await resolveDomainActorFromDb(prisma, request, reply);
        if (!adminActorId) return;

        const { id } = request.params;
        const { rol } = request.body || {};

        if (!isAllowedRole(rol)) {
          return reply.status(400).send({
            error: {
              code: 'INVALID_STAFF_ROLE',
              message:
                'El rol especificado no es válido. Los roles permitidos son ADMINISTRADOR, OPERADOR, PROPIETARIO o CLIENTE.',
              requestId: request.id,
            },
          });
        }

        const domainRol = mapUserRoleToDomainRole(rol);

        const outcome = await prisma.$transaction(async (tx) => {
          await acquireAdminGuardLock(tx);

          const freshTarget = await tx.user.findUnique({
            where: { id },
            include: { usuario: true },
          });

          if (!freshTarget) {
            return { status: 'NOT_FOUND' as const };
          }

          if (freshTarget.rol === 'ADMINISTRADOR' && freshTarget.isActive && rol !== 'ADMINISTRADOR') {
            const activeAdmins = await countActiveAdmins(tx);
            if (activeAdmins <= 1) {
              return { status: 'LAST_ADMIN' as const };
            }
          }

          // Impedir transformar una identidad PROPIETARIO en rol interno/cliente o viceversa
          const currentlyOwner = isOwnerIdentity(freshTarget);
          const targetIsOwner = rol === 'PROPIETARIO';
          if ((currentlyOwner && !targetIsOwner) || (!currentlyOwner && targetIsOwner)) {
            return {
              status: 'INCOMPATIBLE_ROLE_TRANSITION' as const,
              message: currentlyOwner
                ? 'No se puede transformar una identidad PROPIETARIO en un rol interno o cliente. Si requiere acceso operativo separado, crea una cuenta distinta o revoca este acceso.'
                : `No se puede transformar una cuenta ${freshTarget.rol} en PROPIETARIO. Crea una cuenta PROPIETARIO dedicada o vincúlala desde propietarios disponibles.`,
            };
          }

          let nextUsuarioId = freshTarget.usuarioId;
          let updatedUsuario = freshTarget.usuario;

          if (domainRol !== null) {
            if (nextUsuarioId) {
              updatedUsuario = await tx.usuario.update({
                where: { id: nextUsuarioId },
                data: { rol: domainRol },
              });
            } else {
              const existingDomain = await tx.usuario.findUnique({
                where: { email: freshTarget.email },
                include: { user: true },
              });

              if (existingDomain && isIncompatibleDomainRolePair(existingDomain.rol, domainRol)) {
                return {
                  status: 'INCOMPATIBLE_ROLE_TRANSITION' as const,
                  message: `El correo ${freshTarget.email} pertenece a una identidad ${existingDomain.rol} incompatible con el rol ${rol}.`,
                };
              }

              if (existingDomain && !existingDomain.user) {
                updatedUsuario = await tx.usuario.update({
                  where: { id: existingDomain.id },
                  data: { rol: domainRol, activo: freshTarget.isActive },
                });
                nextUsuarioId = existingDomain.id;
              } else if (!existingDomain) {
                updatedUsuario = await tx.usuario.create({
                  data: {
                    nombre: freshTarget.nombre,
                    email: freshTarget.email,
                    rol: domainRol,
                    activo: freshTarget.isActive,
                  },
                });
                nextUsuarioId = updatedUsuario.id;
              }
            }
          }

          const updatedUser = await tx.user.update({
            where: { id },
            data: {
              rol,
              usuarioId: nextUsuarioId,
            },
          });

          await recordAuditEvent(tx, {
            entidad: 'User',
            entidadId: id,
            accion: 'CAMBIAR_ROL_CUENTA_INTERNA',
            actor: request.user?.email || 'admin@daplace.pe',
            motivo: `Modificación de rol de ${freshTarget.rol} a ${rol}`,
            detalles: {
              email: freshTarget.email,
              anteriorRol: freshTarget.rol,
              nuevoRol: rol,
              usuarioId: nextUsuarioId,
            },
            requestId: request.id,
          });

          return { status: 'OK' as const, user: updatedUser, usuario: updatedUsuario };
        });

        if (outcome.status === 'NOT_FOUND') {
          return reply.status(404).send({
            error: {
              code: 'USER_NOT_FOUND',
              message: 'No se encontró la cuenta de usuario especificada.',
              requestId: request.id,
            },
          });
        }

        if (outcome.status === 'LAST_ADMIN') {
          return reply.status(409).send({
            error: {
              code: 'LAST_ADMIN_PROTECTED',
              message: 'No puedes retirar el rol de administrador al único administrador activo del sistema.',
              requestId: request.id,
            },
          });
        }

        if (outcome.status === 'INCOMPATIBLE_ROLE_TRANSITION') {
          return reply.status(409).send({
            error: {
              code: 'INCOMPATIBLE_ROLE_TRANSITION',
              message: outcome.message,
              requestId: request.id,
            },
          });
        }

        return {
          data: {
            id: outcome.user.id,
            email: outcome.user.email,
            nombre: outcome.user.nombre,
            cargo: outcome.user.cargo,
            rol: outcome.user.rol,
            isActive: outcome.user.isActive,
            usuarioId: outcome.user.usuarioId,
            createdAt: outcome.user.createdAt.toISOString(),
            updatedAt: outcome.user.updatedAt.toISOString(),
            usuario: outcome.usuario
              ? {
                  id: outcome.usuario.id,
                  codigo: outcome.usuario.codigo,
                  nombre: outcome.usuario.nombre,
                  email: outcome.usuario.email,
                  telefono: outcome.usuario.telefono,
                  rol: outcome.usuario.rol,
                  activo: outcome.usuario.activo,
                }
              : null,
          },
        };
      }
    );

    // 5. Cambiar contraseña de un usuario (Solo ADMINISTRADOR, Argon2id)
    app.patch<{
      Params: { id: string };
      Body: UpdateStaffPasswordBody;
    }>(
      '/api/usuarios/internos/:id/password',
      { preHandler: requireAuth(['ADMIN']) },
      async (request, reply) => {
        const adminActorId = await resolveDomainActorFromDb(prisma, request, reply);
        if (!adminActorId) return;

        const { id } = request.params;
        const { password } = request.body || {};

        if (!password || typeof password !== 'string' || password.length < 8) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'La contraseña debe contener al menos 8 caracteres.',
              requestId: request.id,
            },
          });
        }

        const targetUser = await prisma.user.findUnique({ where: { id } });
        if (!targetUser) {
          return reply.status(404).send({
            error: {
              code: 'USER_NOT_FOUND',
              message: 'No se encontró la cuenta de usuario especificada.',
              requestId: request.id,
            },
          });
        }

        const passwordHash = await AuthService.hashPassword(password);

        await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id },
            data: { passwordHash },
          });

          await tx.authSession.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: new Date() },
          });

          await recordAuditEvent(tx, {
            entidad: 'User',
            entidadId: id,
            accion: 'CAMBIAR_PASSWORD_USUARIO',
            actor: request.user?.email || 'admin@daplace.pe',
            motivo: 'Restablecimiento administrativo de contraseña y revocación de sesiones previas',
            detalles: { email: targetUser.email },
            requestId: request.id,
          });
        });

        return {
          data: {
            id: targetUser.id,
            email: targetUser.email,
            message: 'Contraseña actualizada correctamente y sesiones previas revocadas.',
          },
        };
      }
    );

    // 6. Eliminar cuenta innecesaria o revocar acceso conservando historial (Solo ADMINISTRADOR)
    app.delete<{
      Params: { id: string };
    }>(
      '/api/usuarios/internos/:id',
      { preHandler: requireAuth(['ADMIN']) },
      async (request, reply) => {
        const adminActorId = await resolveDomainActorFromDb(prisma, request, reply);
        if (!adminActorId) return;

        const { id } = request.params;

        if (
          id === request.user?.id ||
          (request.user?.usuarioId && id === request.user.usuarioId)
        ) {
          return reply.status(400).send({
            error: {
              code: 'CANNOT_DELETE_OWN_ACCOUNT',
              message: 'Por seguridad, no puedes eliminar tu propia cuenta activa.',
              requestId: request.id,
            },
          });
        }

        const outcome = await prisma.$transaction(async (tx) => {
          await acquireAdminGuardLock(tx);

          const freshTarget = await tx.user.findUnique({
            where: { id },
            include: { usuario: true },
          });

          if (!freshTarget) {
            return { status: 'NOT_FOUND' as const };
          }

          if (freshTarget.rol === 'ADMINISTRADOR' && freshTarget.isActive) {
            const activeAdminsInTx = await countActiveAdmins(tx);
            if (activeAdminsInTx <= 1) {
              return { status: 'LAST_ADMIN' as const };
            }
          }

          const hasHistory = await hasHistoricalRecords(tx, {
            id: freshTarget.id,
            email: freshTarget.email,
            usuarioId: freshTarget.usuarioId,
          });
          const ownerIdentity = isOwnerIdentity(freshTarget);

          if (hasHistory) {
            await tx.user.update({
              where: { id },
              data: { isActive: false },
            });

            if (freshTarget.usuarioId && !ownerIdentity) {
              await tx.usuario.update({
                where: { id: freshTarget.usuarioId },
                data: { activo: false },
              });
            }

            await tx.authSession.updateMany({
              where: { userId: id, revokedAt: null },
              data: { revokedAt: new Date() },
            });

            await recordAuditEvent(tx, {
              entidad: 'User',
              entidadId: id,
              accion: 'REVOCAR_ACCESO_CUENTA_CON_HISTORIAL',
              actor: request.user?.email || 'admin@daplace.pe',
              motivo:
                'La cuenta posee registros asociados; se conservó la identidad histórica y se revocó el acceso.',
              detalles: {
                email: freshTarget.email,
                rol: freshTarget.rol,
                usuarioId: freshTarget.usuarioId,
                identidadPropietarioPreservada: ownerIdentity,
              },
              requestId: request.id,
            });

            return {
              status: 'OK' as const,
              mode: 'REVOKED' as const,
              id: freshTarget.id,
              isActive: false,
              message:
                'La cuenta tiene registros históricos asociados. Se revocó su acceso conservando su identidad.',
            };
          }

          await tx.authSession.deleteMany({ where: { userId: id } });
          await tx.user.delete({ where: { id } });

          // Para PROPIETARIO se elimina únicamente el acceso (User); se conserva intacta su entidad Usuario de dominio.
          if (freshTarget.usuarioId && !ownerIdentity) {
            await tx.usuario.delete({ where: { id: freshTarget.usuarioId } });
          }

          await recordAuditEvent(tx, {
            entidad: 'User',
            entidadId: id,
            accion: 'ELIMINAR_CUENTA_USUARIO',
            actor: request.user?.email || 'admin@daplace.pe',
            motivo: ownerIdentity
              ? 'Eliminación física de cuenta de acceso preservando la identidad de propietario'
              : 'Eliminación física de cuenta sin registros históricos asociados',
            detalles: {
              email: freshTarget.email,
              rol: freshTarget.rol,
              usuarioId: freshTarget.usuarioId,
              identidadPropietarioPreservada: ownerIdentity,
            },
            requestId: request.id,
          });

          return {
            status: 'OK' as const,
            mode: 'DELETED' as const,
            id: freshTarget.id,
            message: ownerIdentity
              ? 'Acceso eliminado correctamente. La identidad de dominio del propietario y su historial se mantienen intactos.'
              : 'Cuenta de usuario eliminada correctamente.',
          };
        });

        if (outcome.status === 'NOT_FOUND') {
          return reply.status(404).send({
            error: {
              code: 'USER_NOT_FOUND',
              message: 'No se encontró la cuenta de usuario especificada.',
              requestId: request.id,
            },
          });
        }

        if (outcome.status === 'LAST_ADMIN') {
          return reply.status(409).send({
            error: {
              code: 'LAST_ADMIN_PROTECTED',
              message: 'No se puede eliminar al último administrador activo del sistema.',
              requestId: request.id,
            },
          });
        }

        return {
          data: {
            id: outcome.id,
            mode: outcome.mode,
            isActive: outcome.mode === 'REVOKED' ? false : undefined,
            message: outcome.message,
          },
        };
      }
    );
  };
}
