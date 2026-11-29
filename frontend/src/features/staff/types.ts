export type StaffRole = 'ADMINISTRADOR' | 'OPERADOR' | 'PROPIETARIO' | 'CLIENTE';

export interface DomainUsuarioSummary {
  id: string;
  codigo?: string | null;
  nombre: string;
  email: string;
  telefono: string | null;
  rol: 'ADMIN' | 'OPERADOR' | 'PROPIETARIO';
  activo: boolean;
  propiedadesCount?: number;
}

export interface AvailableOwnerOption {
  id: string;
  codigo?: string | null;
  nombre: string;
  email: string;
  telefono: string | null;
  activo: boolean;
  propiedadesCount: number;
}

export interface StaffUser {
  id: string;
  email: string;
  nombre: string;
  cargo: string | null;
  rol: StaffRole;
  isActive: boolean;
  usuarioId: string | null;
  createdAt: string;
  updatedAt: string;
  usuario: DomainUsuarioSummary | null;
}

export interface CreateStaffDto {
  nombre: string;
  email: string;
  password: string;
  rol: StaffRole;
  cargo?: string;
  telefono?: string;
  usuarioId?: string;
}

export interface StaffListResponse {
  data: StaffUser[];
}

export interface StaffSingleResponse {
  data: StaffUser;
}

export interface AvailableOwnersResponse {
  data: AvailableOwnerOption[];
}

export interface UpdatePasswordResponse {
  data: {
    id: string;
    email: string;
    message: string;
  };
}

export interface DeleteStaffResponse {
  data: {
    id: string;
    mode: 'DELETED' | 'REVOKED';
    isActive?: boolean;
    message: string;
  };
}
