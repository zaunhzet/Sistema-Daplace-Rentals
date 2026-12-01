import type {
  AvailableOwnerOption,
  AvailableOwnersResponse,
  CreateStaffDto,
  DeleteStaffResponse,
  StaffListResponse,
  StaffRole,
  StaffSingleResponse,
  StaffUser,
  UpdatePasswordResponse,
} from '../types';
import { apiClient } from '../../../shared/api/client';
import { isMockMode } from '../../../shared/api/config';

const DAPLACE_DOMAIN_REGEX = /^[a-z0-9._%+-]+@daplace\.pe$/i;

export const MOCK_STAFF_USERS: StaffUser[] = [
  {
    id: 'staff-user-1',
    email: 'admin@daplace.pe',
    nombre: 'André Administrador',
    cargo: 'Líder de Operaciones',
    rol: 'ADMINISTRADOR',
    isActive: true,
    usuarioId: 'usr-admin-mock-1',
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-30T15:00:00.000Z',
    usuario: {
      id: 'usr-admin-mock-1',
      codigo: 'USR-000001',
      nombre: 'André Administrador',
      email: 'admin@daplace.pe',
      telefono: '+51 999 888 777',
      rol: 'ADMIN',
      activo: true,
      propiedadesCount: 0,
    },
  },
  {
    id: 'staff-user-2',
    email: 'operador@daplace.pe',
    nombre: 'Carlos Operador',
    cargo: 'Coordinador de Check-ins y Mantenimiento',
    rol: 'OPERADOR',
    isActive: true,
    usuarioId: 'usr-op-mock-2',
    createdAt: '2026-10-15T12:00:00.000Z',
    updatedAt: '2026-10-28T09:30:00.000Z',
    usuario: {
      id: 'usr-op-mock-2',
      codigo: 'USR-000002',
      nombre: 'Carlos Operador',
      email: 'operador@daplace.pe',
      telefono: '+51 988 777 666',
      rol: 'OPERADOR',
      activo: true,
      propiedadesCount: 0,
    },
  },
  {
    id: 'staff-user-3',
    email: 'lucia.turno@daplace.pe',
    nombre: 'Lucía Mendoza',
    cargo: 'Asistente de Reservas y Pagos',
    rol: 'OPERADOR',
    isActive: false,
    usuarioId: 'usr-op-mock-3',
    createdAt: '2026-09-01T08:00:00.000Z',
    updatedAt: '2026-10-20T17:00:00.000Z',
    usuario: {
      id: 'usr-op-mock-3',
      codigo: 'USR-000003',
      nombre: 'Lucía Mendoza',
      email: 'lucia.turno@daplace.pe',
      telefono: '+51 977 666 555',
      rol: 'OPERADOR',
      activo: false,
      propiedadesCount: 0,
    },
  },
];

export const MOCK_AVAILABLE_OWNERS: AvailableOwnerOption[] = [
  {
    id: 'usr-owner-mock-1',
    codigo: 'PRO-000001',
    nombre: 'Mariana Paredes',
    email: 'mariana.paredes@correo.com',
    telefono: '+51 944 111 222',
    activo: true,
    propiedadesCount: 2,
  },
];

function mapRoleToDomain(rol: StaffRole): 'ADMIN' | 'OPERADOR' | 'PROPIETARIO' | null {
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

class StaffService {
  private users: StaffUser[] = JSON.parse(JSON.stringify(MOCK_STAFF_USERS));
  private availableOwners: AvailableOwnerOption[] = JSON.parse(
    JSON.stringify(MOCK_AVAILABLE_OWNERS)
  );
  private mockPasswords = new Map<string, string>();

  public reset(): void {
    this.users = JSON.parse(JSON.stringify(MOCK_STAFF_USERS));
    this.availableOwners = JSON.parse(JSON.stringify(MOCK_AVAILABLE_OWNERS));
    this.mockPasswords.clear();
  }

  public async getStaffUsers(): Promise<StaffUser[]> {
    if (isMockMode()) {
      return this.users.map((u) => ({
        ...u,
        usuario: u.usuario ? { ...u.usuario } : null,
      }));
    }

    const response = await apiClient<StaffListResponse>('/api/usuarios/internos');
    return response.data;
  }

  public async getAvailableOwners(): Promise<AvailableOwnerOption[]> {
    if (isMockMode()) {
      return this.availableOwners.map((o) => ({ ...o }));
    }

    const response = await apiClient<AvailableOwnersResponse>(
      '/api/usuarios/propietarios-disponibles'
    );
    return response.data;
  }

  public async createStaffUser(dto: CreateStaffDto): Promise<StaffUser> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    if (!DAPLACE_DOMAIN_REGEX.test(normalizedEmail)) {
      throw new Error(
        'Todos los correos de acceso deben pertenecer al dominio institucional @daplace.pe.'
      );
    }
    if (!dto.password || dto.password.length < 8) {
      throw new Error('La contraseña debe contener al menos 8 caracteres.');
    }

    if (isMockMode()) {
      const existing = this.users.find((u) => u.email.toLowerCase() === normalizedEmail);
      if (existing) {
        throw new Error(`Ya existe una cuenta con el correo ${normalizedEmail}`);
      }

      const domainRol = mapRoleToDomain(dto.rol);
      let linkedUsuario: StaffUser['usuario'] = null;
      let linkedUsuarioId: string | null = null;

      if (dto.usuarioId) {
        if (dto.rol !== 'PROPIETARIO') {
          throw new Error(
            'La vinculación con un propietario existente solo está disponible para el rol PROPIETARIO.'
          );
        }
        const ownerIdx = this.availableOwners.findIndex((o) => o.id === dto.usuarioId);
        if (ownerIdx === -1) {
          throw new Error('El propietario seleccionado no está disponible o ya tiene acceso.');
        }
        const [owner] = this.availableOwners.splice(ownerIdx, 1);
        linkedUsuarioId = owner.id;
        linkedUsuario = {
          id: owner.id,
          codigo: owner.codigo,
          nombre: owner.nombre,
          email: owner.email,
          telefono: owner.telefono,
          rol: 'PROPIETARIO',
          activo: true,
          propiedadesCount: owner.propiedadesCount,
        };
      } else if (domainRol !== null) {
        const ownerByEmail = this.availableOwners.find(
          (o) => o.email.toLowerCase() === normalizedEmail
        );
        if (ownerByEmail) {
          if (dto.rol !== 'PROPIETARIO') {
            throw new Error(
              `El correo ${normalizedEmail} pertenece a una identidad PROPIETARIO existente y no puede transformarse en ${dto.rol}.`
            );
          }
          const idx = this.availableOwners.findIndex((o) => o.id === ownerByEmail.id);
          if (idx !== -1) {
            this.availableOwners.splice(idx, 1);
          }
          linkedUsuarioId = ownerByEmail.id;
          linkedUsuario = {
            id: ownerByEmail.id,
            codigo: ownerByEmail.codigo,
            nombre: ownerByEmail.nombre,
            email: ownerByEmail.email,
            telefono: ownerByEmail.telefono,
            rol: 'PROPIETARIO',
            activo: ownerByEmail.activo,
            propiedadesCount: ownerByEmail.propiedadesCount,
          };
        } else {
          linkedUsuarioId = `usr-domain-${Date.now()}`;
          linkedUsuario = {
            id: linkedUsuarioId,
            nombre: dto.nombre.trim(),
            email: normalizedEmail,
            telefono: dto.telefono?.trim() || null,
            rol: domainRol,
            activo: true,
            propiedadesCount: 0,
          };
        }
      }

      const newUser: StaffUser = {
        id: `staff-user-${Date.now()}`,
        email: normalizedEmail,
        nombre: dto.nombre.trim(),
        cargo: dto.cargo?.trim() || null,
        rol: dto.rol,
        isActive: true,
        usuarioId: linkedUsuarioId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        usuario: linkedUsuario,
      };

      this.mockPasswords.set(newUser.id, dto.password);
      this.users.unshift(newUser);
      return {
        ...newUser,
        usuario: newUser.usuario ? { ...newUser.usuario } : null,
      };
    }

    const response = await apiClient<StaffSingleResponse>('/api/usuarios/internos', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
    return response.data;
  }

  public async updateStaffStatus(id: string, activo: boolean): Promise<StaffUser> {
    if (isMockMode()) {
      const user = this.users.find((u) => u.id === id);
      if (!user) {
        throw new Error('Usuario no encontrado');
      }
      if (!activo && user.rol === 'ADMINISTRADOR' && user.isActive) {
        const activeAdmins = this.users.filter(
          (u) => u.rol === 'ADMINISTRADOR' && u.isActive
        ).length;
        if (activeAdmins <= 1) {
          throw new Error('No puedes dejar el sistema sin al menos un administrador activo.');
        }
      }
      user.isActive = activo;
      if (user.usuario && user.rol !== 'PROPIETARIO' && user.usuario.rol !== 'PROPIETARIO') {
        user.usuario.activo = activo;
      }
      user.updatedAt = new Date().toISOString();
      return {
        ...user,
        usuario: user.usuario ? { ...user.usuario } : null,
      };
    }

    const response = await apiClient<StaffSingleResponse>(
      `/api/usuarios/internos/${encodeURIComponent(id)}/estado`,
      {
        method: 'PATCH',
        body: JSON.stringify({ activo }),
      }
    );
    return response.data;
  }

  public async updateStaffRole(id: string, rol: StaffRole): Promise<StaffUser> {
    if (isMockMode()) {
      const user = this.users.find((u) => u.id === id);
      if (!user) {
        throw new Error('Usuario no encontrado');
      }
      if (user.rol === 'ADMINISTRADOR' && user.isActive && rol !== 'ADMINISTRADOR') {
        const activeAdmins = this.users.filter(
          (u) => u.rol === 'ADMINISTRADOR' && u.isActive
        ).length;
        if (activeAdmins <= 1) {
          throw new Error(
            'No puedes retirar el rol de administrador al único administrador activo del sistema.'
          );
        }
      }
      const currentlyOwner =
        user.rol === 'PROPIETARIO' || user.usuario?.rol === 'PROPIETARIO';
      const targetIsOwner = rol === 'PROPIETARIO';
      if ((currentlyOwner && !targetIsOwner) || (!currentlyOwner && targetIsOwner)) {
        throw new Error(
          currentlyOwner
            ? 'No se puede transformar una identidad PROPIETARIO en un rol interno o cliente.'
            : `No se puede transformar una cuenta ${user.rol} en PROPIETARIO.`
        );
      }
      user.rol = rol;
      const domainRol = mapRoleToDomain(rol);
      if (user.usuario && domainRol) {
        user.usuario.rol = domainRol;
      }
      user.updatedAt = new Date().toISOString();
      return {
        ...user,
        usuario: user.usuario ? { ...user.usuario } : null,
      };
    }

    const response = await apiClient<StaffSingleResponse>(
      `/api/usuarios/internos/${encodeURIComponent(id)}/rol`,
      {
        method: 'PATCH',
        body: JSON.stringify({ rol }),
      }
    );
    return response.data;
  }

  public async updateUserPassword(
    id: string,
    password: string
  ): Promise<UpdatePasswordResponse['data']> {
    if (!password || password.length < 8) {
      throw new Error('La contraseña debe contener al menos 8 caracteres.');
    }

    if (isMockMode()) {
      const user = this.users.find((u) => u.id === id);
      if (!user) {
        throw new Error('Usuario no encontrado');
      }
      this.mockPasswords.set(user.id, password);
      user.updatedAt = new Date().toISOString();
      return {
        id: user.id,
        email: user.email,
        message: 'Contraseña actualizada correctamente.',
      };
    }

    const response = await apiClient<UpdatePasswordResponse>(
      `/api/usuarios/internos/${encodeURIComponent(id)}/password`,
      {
        method: 'PATCH',
        body: JSON.stringify({ password }),
      }
    );
    return response.data;
  }

  public async deleteUser(
    id: string,
    currentUserId?: string
  ): Promise<DeleteStaffResponse['data']> {
    if (isMockMode()) {
      if (currentUserId && id === currentUserId) {
        throw new Error('Por seguridad, no puedes eliminar tu propia cuenta activa.');
      }
      const idx = this.users.findIndex((u) => u.id === id);
      if (idx === -1) {
        throw new Error('Usuario no encontrado');
      }
      const target = this.users[idx];
      if (target.rol === 'ADMINISTRADOR' && target.isActive) {
        const activeAdmins = this.users.filter(
          (u) => u.rol === 'ADMINISTRADOR' && u.isActive
        ).length;
        if (activeAdmins <= 1) {
          throw new Error('No se puede eliminar al último administrador activo del sistema.');
        }
      }

      const hasHistory =
        Boolean(target.usuario?.propiedadesCount && target.usuario.propiedadesCount > 0) ||
        target.email === 'admin@daplace.pe' ||
        target.email === 'operador@daplace.pe';

      const isOwner = target.rol === 'PROPIETARIO' || target.usuario?.rol === 'PROPIETARIO';

      if (hasHistory) {
        target.isActive = false;
        if (target.usuario && !isOwner) {
          target.usuario.activo = false;
        }
        target.updatedAt = new Date().toISOString();
        return {
          id: target.id,
          mode: 'REVOKED',
          isActive: false,
          message:
            'La cuenta tiene registros históricos asociados. Se revocó su acceso conservando su identidad.',
        };
      }

      this.users.splice(idx, 1);
      if (isOwner && target.usuario) {
        this.availableOwners.push({
          id: target.usuario.id,
          codigo: target.usuario.codigo,
          nombre: target.usuario.nombre,
          email: target.usuario.email,
          telefono: target.usuario.telefono,
          activo: target.usuario.activo,
          propiedadesCount: target.usuario.propiedadesCount ?? 0,
        });
      }
      return {
        id: target.id,
        mode: 'DELETED',
        message: isOwner
          ? 'Acceso eliminado correctamente. La identidad de dominio del propietario y su historial se mantienen intactos.'
          : 'Cuenta de usuario eliminada correctamente.',
      };
    }

    const response = await apiClient<DeleteStaffResponse>(
      `/api/usuarios/internos/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
    return response.data;
  }
}

export const staffService = new StaffService();
