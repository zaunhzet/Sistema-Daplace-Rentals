import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { staffService } from '../src/features/staff';

describe('Users & Access Management — Frontend Tests', () => {
  beforeEach(() => {
    staffService.reset();
  });

  it('1. Obtiene usuarios y propietarios disponibles para vinculación', async () => {
    const users = await staffService.getStaffUsers();
    const owners = await staffService.getAvailableOwners();

    assert.ok(Array.isArray(users));
    assert.ok(users.length >= 2);
    assert.ok(Array.isArray(owners));
    assert.ok(owners.length >= 1);

    for (const u of users) {
      assert.ok(u.id);
      assert.ok(u.nombre);
      assert.ok(u.email);
      assert.ok(['ADMINISTRADOR', 'OPERADOR', 'PROPIETARIO', 'CLIENTE'].includes(u.rol));
      assert.equal(typeof u.isActive, 'boolean');
    }
  });

  it('2. Crea cuentas para los cuatro roles exigiendo dominio @daplace.pe y mínimo 8 caracteres', async () => {
    await assert.rejects(
      () =>
        staffService.createStaffUser({
          nombre: 'Correo Externo',
          email: 'usuario@gmail.com',
          password: 'PasswordSegura2026!',
          rol: 'CLIENTE',
        }),
      /@daplace\.pe/
    );

    await assert.rejects(
      () =>
        staffService.createStaffUser({
          nombre: 'Clave Corta',
          email: 'corta@daplace.pe',
          password: '1234567',
          rol: 'OPERADOR',
        }),
      /al menos 8 caracteres/
    );

    const createdOp = await staffService.createStaffUser({
      nombre: 'Elena Castro',
      email: 'elena.castro@daplace.pe',
      password: 'PasswordSegura2026!',
      rol: 'OPERADOR',
      cargo: 'Supervisora',
      telefono: '+51 912345678',
    });
    assert.equal(createdOp.rol, 'OPERADOR');
    assert.equal(createdOp.usuario?.rol, 'OPERADOR');

    const createdClient = await staffService.createStaffUser({
      nombre: 'Cliente Portal',
      email: 'cliente.portal@daplace.pe',
      password: 'PasswordSegura2026!',
      rol: 'CLIENTE',
    });
    assert.equal(createdClient.rol, 'CLIENTE');
    assert.equal(createdClient.usuarioId, null);

    const createdAdmin = await staffService.createStaffUser({
      nombre: 'Admin Respaldo',
      email: 'admin.respaldo@daplace.pe',
      password: 'PasswordSegura2026!',
      rol: 'ADMINISTRADOR',
    });
    assert.equal(createdAdmin.rol, 'ADMINISTRADOR');
    assert.equal(createdAdmin.usuario?.rol, 'ADMIN');
  });

  it('3. Vincula un propietario existente sin duplicar identidad y bloquea email duplicado', async () => {
    const owners = await staffService.getAvailableOwners();
    const targetOwner = owners[0];
    assert.ok(targetOwner);

    const linked = await staffService.createStaffUser({
      nombre: targetOwner.nombre,
      email: 'mariana.propietaria@daplace.pe',
      password: 'PasswordSegura2026!',
      rol: 'PROPIETARIO',
      usuarioId: targetOwner.id,
    });

    assert.equal(linked.rol, 'PROPIETARIO');
    assert.equal(linked.usuarioId, targetOwner.id);
    assert.equal(linked.usuario?.propiedadesCount, targetOwner.propiedadesCount);

    const ownersAfter = await staffService.getAvailableOwners();
    assert.equal(
      ownersAfter.some((o) => o.id === targetOwner.id),
      false
    );

    await assert.rejects(
      () =>
        staffService.createStaffUser({
          nombre: 'Duplicado Test',
          email: 'admin@daplace.pe',
          password: 'PasswordSegura2026!',
          rol: 'OPERADOR',
        }),
      /Ya existe una cuenta con el correo/
    );
  });

  it('4. Permite cambiar contraseña, alternar estado, cambiar rol y eliminar o revocar respetando el último administrador', async () => {
    const users = await staffService.getStaffUsers();
    const admin = users.find((u) => u.rol === 'ADMINISTRADOR' && u.isActive);
    const operador = users.find((u) => u.rol === 'OPERADOR' && u.isActive);
    assert.ok(admin && operador);

    // Protege último admin activo contra desactivación, cambio de rol y auto-eliminación
    await assert.rejects(() => staffService.updateStaffStatus(admin.id, false), /administrador activo/);
    await assert.rejects(() => staffService.updateStaffRole(admin.id, 'OPERADOR'), /administrador activo/);
    await assert.rejects(
      () => staffService.deleteUser(admin.id, admin.id),
      /tu propia cuenta/
    );

    // Cambio de contraseña
    await assert.rejects(() => staffService.updateUserPassword(operador.id, 'corta'), /8 caracteres/);
    const pwdResult = await staffService.updateUserPassword(operador.id, 'NuevaClave2026!');
    assert.equal(pwdResult.id, operador.id);

    // Desactivar / reactivar operador y cambiar rol interno compatible
    const deactivated = await staffService.updateStaffStatus(operador.id, false);
    assert.equal(deactivated.isActive, false);
    await assert.rejects(
      () => staffService.updateStaffRole(operador.id, 'PROPIETARIO'),
      /PROPIETARIO/
    );
    const roleUpdated = await staffService.updateStaffRole(operador.id, 'ADMINISTRADOR');
    assert.equal(roleUpdated.rol, 'ADMINISTRADOR');

    // Cuenta nueva sin historial -> eliminación física
    const temp = await staffService.createStaffUser({
      nombre: 'Temporal Sin Uso',
      email: 'temporal.sinuso@daplace.pe',
      password: 'PasswordSegura2026!',
      rol: 'CLIENTE',
    });
    const delTemp = await staffService.deleteUser(temp.id, admin.id);
    assert.equal(delTemp.mode, 'DELETED');

    // Cuenta con historial (operador@daplace.pe en mock) -> revoca acceso conservando identidad
    const delWithHistory = await staffService.deleteUser(operador.id, admin.id);
    assert.equal(delWithHistory.mode, 'REVOKED');
    assert.equal(delWithHistory.isActive, false);

    // Desactivar cuenta PROPIETARIO revoca su acceso pero conserva activa su identidad de dominio
    // y rechaza convertirla a ADMIN/OPERADOR o crear cuenta OPERADOR con correo de propietario disponible
    const ownerAccount = await staffService.createStaffUser({
      nombre: 'Propietario Acceso',
      email: 'owner.acceso@daplace.pe',
      password: 'PasswordSegura2026!',
      rol: 'PROPIETARIO',
    });
    await assert.rejects(
      () => staffService.updateStaffRole(ownerAccount.id, 'OPERADOR'),
      /PROPIETARIO/
    );
    await assert.rejects(
      () => staffService.updateStaffRole(ownerAccount.id, 'ADMINISTRADOR'),
      /PROPIETARIO/
    );
    const deactivatedOwner = await staffService.updateStaffStatus(ownerAccount.id, false);
    assert.equal(deactivatedOwner.isActive, false);
    assert.equal(deactivatedOwner.usuario?.activo, true);
    assert.equal(deactivatedOwner.usuario?.rol, 'PROPIETARIO');
  });

  it('5. Mock rechaza crear cuenta OPERADOR/ADMIN con correo de propietario disponible sin alterarlo', async () => {
    const ownersBefore = await staffService.getAvailableOwners();
    const mariana = ownersBefore[0];
    assert.ok(mariana);

    // Forzamos prueba con correo @daplace.pe registrando primero una cuenta PROPIETARIO sin historial y eliminando su acceso para dejarlo en availableOwners
    const tempOwnerAccess = await staffService.createStaffUser({
      nombre: 'Mateo Dueño',
      email: 'mateo.dueno@daplace.pe',
      password: 'PasswordSegura2026!',
      rol: 'PROPIETARIO',
    });
    await staffService.deleteUser(tempOwnerAccess.id);

    await assert.rejects(
      () =>
        staffService.createStaffUser({
          nombre: 'Mateo Operador',
          email: 'mateo.dueno@daplace.pe',
          password: 'PasswordSegura2026!',
          rol: 'OPERADOR',
        }),
      /PROPIETARIO/
    );

    const ownersAfter = await staffService.getAvailableOwners();
    assert.ok(ownersAfter.some((o) => o.email === 'mateo.dueno@daplace.pe'));
  });
});
