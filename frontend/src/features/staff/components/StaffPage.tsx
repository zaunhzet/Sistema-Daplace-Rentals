import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { staffService } from '../services/staffService';
import type { AvailableOwnerOption, CreateStaffDto, StaffRole, StaffUser } from '../types';
import { useAuth } from '../../auth/AuthContext';

const ROLE_LABELS: Record<StaffRole, string> = {
  ADMINISTRADOR: 'Administrador',
  OPERADOR: 'Operador',
  PROPIETARIO: 'Propietario',
  CLIENTE: 'Cliente',
};

const ROLE_BADGE_STYLES: Record<StaffRole, string> = {
  ADMINISTRADOR: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  OPERADOR: 'border-amber-200 bg-amber-50 text-amber-800',
  PROPIETARIO: 'border-teal-200 bg-teal-50 text-teal-800',
  CLIENTE: 'border-stone-200 bg-stone-100 text-stone-700',
};

const DAPLACE_DOMAIN_REGEX = /^[a-z0-9._%+-]+@daplace\.pe$/i;

export const StaffPage: React.FC = () => {
  const { session } = useAuth();
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [availableOwners, setAvailableOwners] = useState<AvailableOwnerOption[]>([]);
  const [roleFilter, setRoleFilter] = useState<StaffRole | 'TODOS'>('TODOS');
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Modal de creación
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [formData, setFormData] = useState<CreateStaffDto>({
    nombre: '',
    email: '',
    password: '',
    rol: 'OPERADOR',
    cargo: '',
    telefono: '',
    usuarioId: '',
  });

  // Modal de cambio de contraseña
  const [passwordTarget, setPasswordTarget] = useState<StaffUser | null>(null);
  const [newPassword, setNewPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [passwordModalError, setPasswordModalError] = useState<string | null>(null);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState<boolean>(false);

  // Modal de confirmación de eliminación / revocación
  const [deleteTarget, setDeleteTarget] = useState<StaffUser | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [usersData, ownersData] = await Promise.all([
        staffService.getStaffUsers(),
        staffService.getAvailableOwners().catch(() => [] as AvailableOwnerOption[]),
      ]);
      setUsers(usersData);
      setAvailableOwners(ownersData);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al cargar la lista de usuarios');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const filteredUsers = useMemo(() => {
    if (roleFilter === 'TODOS') return users;
    return users.filter((u) => u.rol === roleFilter);
  }, [users, roleFilter]);

  const showTempSuccess = (msg: string) => {
    setSuccessMessage(msg);
    setTimeout(() => setSuccessMessage(null), 5000);
  };

  const handleToggleStatus = async (user: StaffUser) => {
    if (user.id === session.user?.id) {
      setError('No puedes desactivar tu propia cuenta activa.');
      return;
    }

    const nuevoEstado = !user.isActive;
    const confirmMessage = nuevoEstado
      ? `¿Deseas activar la cuenta de ${user.nombre}?`
      : `¿Deseas desactivar la cuenta de ${user.nombre}? Sus sesiones activas se cerrarán de inmediato.`;

    if (!window.confirm(confirmMessage)) return;

    try {
      setActionLoadingId(user.id);
      setError(null);
      const updated = await staffService.updateStaffStatus(user.id, nuevoEstado);
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      showTempSuccess(
        `La cuenta de ${user.nombre} ha sido ${nuevoEstado ? 'activada' : 'desactivada'}.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al actualizar el estado de la cuenta');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleChangeRole = async (user: StaffUser, newRole: StaffRole) => {
    if (user.rol === newRole) return;
    try {
      setActionLoadingId(user.id);
      setError(null);
      const updated = await staffService.updateStaffRole(user.id, newRole);
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      showTempSuccess(`Rol de ${user.nombre} actualizado a ${ROLE_LABELS[newRole]}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al cambiar el rol del usuario');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleSelectExistingOwner = (ownerId: string) => {
    const selected = availableOwners.find((o) => o.id === ownerId);
    setFormData((prev) => ({
      ...prev,
      usuarioId: ownerId,
      nombre: selected && !prev.nombre.trim() ? selected.nombre : prev.nombre,
      telefono:
        selected && !prev.telefono?.trim() && selected.telefono
          ? selected.telefono
          : prev.telefono,
    }));
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = formData.email.trim().toLowerCase();

    if (!formData.nombre.trim() || formData.nombre.trim().length < 2) {
      setModalError('El nombre completo debe tener al menos 2 caracteres.');
      return;
    }
    if (!cleanEmail || !DAPLACE_DOMAIN_REGEX.test(cleanEmail)) {
      setModalError('El correo de acceso debe pertenecer al dominio institucional @daplace.pe.');
      return;
    }
    if (!formData.password || formData.password.length < 8) {
      setModalError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }

    try {
      setIsSubmitting(true);
      setModalError(null);
      const payload: CreateStaffDto = {
        nombre: formData.nombre.trim(),
        email: cleanEmail,
        password: formData.password,
        rol: formData.rol,
        cargo: formData.cargo?.trim() || undefined,
        telefono: formData.telefono?.trim() || undefined,
        usuarioId:
          formData.rol === 'PROPIETARIO' && formData.usuarioId
            ? formData.usuarioId
            : undefined,
      };

      const created = await staffService.createStaffUser(payload);
      setUsers((prev) => [created, ...prev]);
      if (payload.usuarioId) {
        setAvailableOwners((prev) => prev.filter((o) => o.id !== payload.usuarioId));
      }
      setIsModalOpen(false);
      setFormData({
        nombre: '',
        email: '',
        password: '',
        rol: 'OPERADOR',
        cargo: '',
        telefono: '',
        usuarioId: '',
      });
      showTempSuccess(
        `Cuenta de ${created.nombre} registrada con éxito (${ROLE_LABELS[created.rol]}).`
      );
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'No fue posible registrar la cuenta');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;

    if (!newPassword || newPassword.length < 8) {
      setPasswordModalError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordModalError('Las contraseñas ingresadas no coinciden.');
      return;
    }

    try {
      setIsUpdatingPassword(true);
      setPasswordModalError(null);
      await staffService.updateUserPassword(passwordTarget.id, newPassword);
      showTempSuccess(`Contraseña actualizada para ${passwordTarget.nombre}.`);
      setPasswordTarget(null);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      setPasswordModalError(
        err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.'
      );
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setIsDeleting(true);
      setError(null);
      const res = await staffService.deleteUser(deleteTarget.id, session.user?.id);
      if (res.mode === 'DELETED') {
        setUsers((prev) => prev.filter((u) => u.id !== deleteTarget.id));
      } else {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === deleteTarget.id
              ? {
                  ...u,
                  isActive: false,
                  usuario: u.usuario && u.rol !== 'PROPIETARIO' ? { ...u.usuario, activo: false } : u.usuario,
                }
              : u
          )
        );
      }
      setDeleteTarget(null);
      showTempSuccess(res.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la acción.');
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const activeCount = users.filter((u) => u.isActive).length;

  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-stone-900">
            Usuarios y accesos
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            Administra cuentas institucionales (@daplace.pe), roles, contraseñas y vinculación de propietarios.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 shadow-2xs transition hover:bg-stone-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setIsModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#183b32] px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#122e27] cursor-pointer"
          >
            <UserPlus size={15} aria-hidden="true" />
            <span>Nuevo usuario</span>
          </button>
        </div>
      </div>

      {/* Filtros rápidos por rol */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por rol">
          {(['TODOS', 'ADMINISTRADOR', 'OPERADOR', 'PROPIETARIO', 'CLIENTE'] as const).map((role) => {
            const count =
              role === 'TODOS' ? users.length : users.filter((u) => u.rol === role).length;
            const active = roleFilter === role;

            return (
              <button
                key={role}
                type="button"
                onClick={() => setRoleFilter(role)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#162A2C] text-white'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200/70 hover:text-stone-900'
                }`}
              >
                {role === 'TODOS' ? 'Todos' : ROLE_LABELS[role]} ({count})
              </button>
            );
          })}
        </div>

        <span className="text-xs font-medium text-stone-500">
          {activeCount} cuentas activas de {users.length}
        </span>
      </div>

      {/* Alertas */}
      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0 text-rose-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="font-semibold underline cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {successMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          <CheckCircle2 size={16} className="shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Tabla de cuentas */}
      <div className="rounded-2xl border border-stone-200 bg-white shadow-2xs overflow-hidden">
        <div className="px-4 py-3 border-b border-stone-200/80 bg-stone-50/70 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
            <Users size={16} className="text-[#183b32]" aria-hidden="true" />
            <span>Cuentas registradas ({filteredUsers.length})</span>
          </div>
          <span className="text-[11px] text-stone-500">Acceso institucional @daplace.pe</span>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center p-12 text-stone-400">
            <Loader2 size={28} className="animate-spin text-[#183b32]" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium">Cargando cuentas...</p>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-12 text-center text-stone-500">
            <Users size={36} className="mx-auto text-stone-300 mb-2" aria-hidden="true" />
            <p className="text-sm font-semibold">No hay cuentas para el filtro seleccionado</p>
            <p className="text-xs text-stone-400 mt-1">
              Cambia el filtro o registra una nueva cuenta de acceso.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-stone-600">
              <thead className="border-b border-stone-200 bg-stone-50 text-[11px] font-semibold text-stone-500 uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Usuario</th>
                  <th className="px-4 py-3">Rol</th>
                  <th className="px-4 py-3">Perfil asociado</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Fecha de alta</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredUsers.map((u) => {
                  const isCurrentAuthUser = u.id === session.user?.id;
                  const isBusy = actionLoadingId === u.id;

                  return (
                    <tr key={u.id} className="hover:bg-stone-50/75 transition">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <div className="size-8 shrink-0 rounded-full bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-700 font-bold text-xs uppercase">
                            {u.nombre.slice(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-stone-900 flex items-center gap-1.5">
                              <span className="truncate">{u.nombre}</span>
                              {isCurrentAuthUser && (
                                <span className="rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600 border border-stone-200">
                                  Tú
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-stone-500 font-mono truncate">
                              {u.email}
                            </div>
                            {u.cargo && (
                              <div className="text-[11px] text-stone-500 mt-0.5 truncate">
                                {u.cargo}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <select
                          aria-label={`Rol de ${u.nombre}`}
                          value={u.rol}
                          onChange={(e) => void handleChangeRole(u, e.target.value as StaffRole)}
                          disabled={isBusy || isCurrentAuthUser}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                            ROLE_BADGE_STYLES[u.rol]
                          }`}
                        >
                          <option value="ADMINISTRADOR">Administrador</option>
                          <option value="OPERADOR">Operador</option>
                          <option value="PROPIETARIO">Propietario</option>
                          <option value="CLIENTE">Cliente</option>
                        </select>
                      </td>

                      <td className="px-4 py-3.5">
                        {u.usuario ? (
                          <div className="flex items-center gap-1.5 text-emerald-800">
                            <ShieldCheck size={14} className="shrink-0 text-emerald-600" aria-hidden="true" />
                            <div>
                              <span className="font-medium text-stone-800">
                                {u.usuario.rol === 'PROPIETARIO'
                                  ? `Propietario${
                                      u.usuario.propiedadesCount !== undefined
                                        ? ` (${u.usuario.propiedadesCount} prop.)`
                                        : ''
                                    }`
                                  : 'Personal interno'}
                              </span>
                              <div className="text-[11px] text-stone-500">
                                {u.usuario.codigo ? `${u.usuario.codigo} · ` : ''}
                                {u.usuario.nombre}
                              </div>
                            </div>
                          </div>
                        ) : u.rol === 'CLIENTE' ? (
                          <span className="text-xs text-stone-500">Acceso portal de cliente</span>
                        ) : (
                          <div className="flex items-center gap-1 text-amber-700 text-xs">
                            <Shield size={14} aria-hidden="true" />
                            <span>Sin perfil vinculado</span>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {u.isActive ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                            <span className="size-1.5 rounded-full bg-emerald-500" />
                            Activo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 border border-rose-200">
                            <span className="size-1.5 rounded-full bg-rose-500" />
                            Inactivo
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-stone-500 text-[11px]">
                        {new Date(u.createdAt).toLocaleDateString('es-PE')}
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPasswordTarget(u);
                              setNewPassword('');
                              setConfirmPassword('');
                              setPasswordModalError(null);
                            }}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-50 transition cursor-pointer disabled:opacity-50"
                            title="Cambiar contraseña"
                          >
                            <KeyRound size={12} aria-hidden="true" />
                            <span>Clave</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(u)}
                            disabled={isBusy || isCurrentAuthUser}
                            title={
                              isCurrentAuthUser
                                ? 'No puedes desactivar tu propia cuenta'
                                : u.isActive
                                  ? 'Desactivar acceso'
                                  : 'Activar acceso'
                            }
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              u.isActive
                                ? 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                : 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            {isBusy ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : u.isActive ? (
                              <>
                                <XCircle size={12} aria-hidden="true" />
                                <span>Desactivar</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 size={12} aria-hidden="true" />
                                <span>Activar</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            disabled={isBusy || isCurrentAuthUser}
                            title={
                              isCurrentAuthUser
                                ? 'No puedes eliminar tu propia cuenta'
                                : 'Eliminar cuenta o revocar acceso histórico'
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Eliminar</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal de creación */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-stone-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-stone-900">Nueva cuenta de usuario</h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Correo institucional @daplace.pe obligatorio
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
                aria-label="Cerrar modal"
              >
                <X size={16} />
              </button>
            </div>

            {modalError && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                <AlertCircle size={15} className="shrink-0 text-rose-600" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Rol de acceso *
                </label>
                <select
                  value={formData.rol}
                  onChange={(e) => {
                    const nextRol = e.target.value as StaffRole;
                    setFormData((prev) => ({
                      ...prev,
                      rol: nextRol,
                      usuarioId: nextRol === 'PROPIETARIO' ? prev.usuarioId : '',
                    }));
                  }}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden cursor-pointer"
                >
                  <option value="OPERADOR">Operador</option>
                  <option value="ADMINISTRADOR">Administrador</option>
                  <option value="PROPIETARIO">Propietario</option>
                  <option value="CLIENTE">Cliente</option>
                </select>
              </div>

              {formData.rol === 'PROPIETARIO' && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3 space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-teal-900">
                    <Link2 size={13} aria-hidden="true" />
                    <span>Vincular a propietario existente (recomendado)</span>
                  </label>
                  <select
                    value={formData.usuarioId || ''}
                    onChange={(e) => handleSelectExistingOwner(e.target.value)}
                    className="w-full rounded-lg border border-teal-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden cursor-pointer"
                  >
                    <option value="">Crear nueva ficha de propietario</option>
                    {availableOwners.map((owner) => (
                      <option key={owner.id} value={owner.id}>
                        {owner.nombre} {owner.codigo ? `(${owner.codigo})` : ''} —{' '}
                        {owner.propiedadesCount} prop.
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-teal-800">
                    {availableOwners.length === 0
                      ? 'Todos los propietarios existentes ya cuentan con usuario de acceso.'
                      : 'Evita duplicar la identidad y conserva sus propiedades asignadas.'}
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nombre completo *
                </label>
                <div className="relative">
                  <UserIcon size={14} className="absolute left-2.5 top-2.5 text-stone-400" />
                  <input
                    type="text"
                    required
                    value={formData.nombre}
                    onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                    placeholder="Ej. Sofía Valdivia"
                    className="w-full rounded-lg border border-stone-300 pl-8 pr-3 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Correo institucional (@daplace.pe) *
                </label>
                <div className="relative">
                  <Mail size={14} className="absolute left-2.5 top-2.5 text-stone-400" />
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="usuario@daplace.pe"
                    className="w-full rounded-lg border border-stone-300 pl-8 pr-3 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Contraseña inicial * (mínimo 8 caracteres)
                </label>
                <div className="relative">
                  <KeyRound size={14} className="absolute left-2.5 top-2.5 text-stone-400" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    placeholder="••••••••••••"
                    className="w-full rounded-lg border border-stone-300 pl-8 pr-3 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Teléfono (opcional)
                  </label>
                  <div className="relative">
                    <Phone size={14} className="absolute left-2.5 top-2.5 text-stone-400" />
                    <input
                      type="tel"
                      value={formData.telefono || ''}
                      onChange={(e) => setFormData({ ...formData, telefono: e.target.value })}
                      placeholder="+51 987 654 321"
                      className="w-full rounded-lg border border-stone-300 pl-8 pr-3 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Cargo (opcional)
                  </label>
                  <div className="relative">
                    <Briefcase size={14} className="absolute left-2.5 top-2.5 text-stone-400" />
                    <input
                      type="text"
                      value={formData.cargo || ''}
                      onChange={(e) => setFormData({ ...formData, cargo: e.target.value })}
                      placeholder="Ej. Coordinador"
                      className="w-full rounded-lg border border-stone-300 pl-8 pr-3 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-stone-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSubmitting}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#183b32] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#122e27] disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting && <Loader2 size={13} className="animate-spin" />}
                  <span>Registrar cuenta</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de cambio de contraseña */}
      {passwordTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-stone-200">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-stone-900">Cambiar contraseña</h2>
                <p className="text-xs text-stone-500 mt-0.5 truncate">{passwordTarget.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
                aria-label="Cerrar modal de contraseña"
              >
                <X size={16} />
              </button>
            </div>

            {passwordModalError && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                <AlertCircle size={15} className="shrink-0 text-rose-600" />
                <span>{passwordModalError}</span>
              </div>
            )}

            <form onSubmit={handlePasswordSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nueva contraseña * (mínimo 8 caracteres)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Confirmar contraseña *
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-stone-900 focus:border-[#183b32] focus:outline-hidden"
                />
              </div>

              <p className="text-[11px] text-stone-500">
                Al guardar, las sesiones activas de este usuario se cerrarán automáticamente.
              </p>

              <div className="pt-3 border-t border-stone-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPasswordTarget(null)}
                  disabled={isUpdatingPassword}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingPassword}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#183b32] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#122e27] disabled:opacity-50 cursor-pointer"
                >
                  {isUpdatingPassword && <Loader2 size={13} className="animate-spin" />}
                  <span>Guardar contraseña</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de confirmación de eliminación / revocación */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-stone-200 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-stone-900">Eliminar cuenta</h2>
                <p className="text-xs text-stone-500 mt-0.5">{deleteTarget.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
                aria-label="Cerrar confirmación"
              >
                <X size={16} />
              </button>
            </div>

            <p className="text-xs text-stone-600 leading-relaxed">
              ¿Deseas eliminar la cuenta de <strong>{deleteTarget.nombre}</strong>? Si el usuario
              tiene propiedades, pagos u operaciones históricas asociadas, se conservará su
              identidad histórica y se revocará su acceso de inmediato.
            </p>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={isDeleting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
              >
                {isDeleting && <Loader2 size={13} className="animate-spin" />}
                <span>Confirmar</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
