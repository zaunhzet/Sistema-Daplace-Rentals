import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reservationService } from '../src/features/reservations/services/reservationService';
import { guestService } from '../src/features/guests/services/guestService';
import { propertyService } from '../src/features/properties/services/propertyService';
import { MockReservationService } from '../src/features/reservations/services/reservationService';

describe('Reservation Email Notifications — Frontend Mock Service', () => {
  beforeEach(() => {
    propertyService.reset();
    guestService.reset();
    reservationService.reset();
  });

  it('envía automáticamente el resumen en modo mock cuando el huésped tiene correo registrado', async () => {
    const guests = await guestService.getGuests();
    const guestWithEmail = guests.find((g) => Boolean(g.email && g.email.trim().length > 0));
    assert.ok(guestWithEmail);

    const created = await reservationService.createReservation({
      propiedadId: 'prop-01',
      huespedId: guestWithEmail.id,
      ingreso: '2027-04-10',
      salida: '2027-04-13',
      cantidadHuespedes: 2,
      horaCheckIn: '15:00',
      horaCheckOut: '11:00',
      montoAcordado: 840,
      moneda: 'PEN',
      origen: 'WEB',
    });

    assert.equal(created.huespedEmail, guestWithEmail.email);
    assert.ok(created.notificacionCorreo);
    assert.equal(created.notificacionCorreo?.estado, 'ENVIADO');
    assert.equal(created.notificacionCorreo?.destinatario, guestWithEmail.email);
    assert.equal(created.notificacionCorreo?.origen, 'AUTOMATICO');
  });

  it('no impide registrar la reserva cuando el huésped no tiene correo y permite reenvío tras error simulado', async () => {
    const guestWithoutEmail = await guestService.createGuest({
      nombreCompleto: 'Huésped Sin Correo',
      telefono: '+51 999 000 111',
    });

    const createdNoEmail = await reservationService.createReservation({
      propiedadId: 'prop-01',
      huespedId: guestWithoutEmail.id,
      ingreso: '2027-05-01',
      salida: '2027-05-04',
      montoAcordado: 750,
      moneda: 'PEN',
      origen: 'WEB',
    });

    assert.equal(createdNoEmail.notificacionCorreo?.estado, 'OMITIDO_SIN_CORREO');
    await assert.rejects(
      () => reservationService.resendReservationSummaryEmail(createdNoEmail.id),
      /no tiene un correo electrónico registrado/
    );

    // Ahora probar fallo simulado seguido de reenvío exitoso con huésped con correo
    const guests = await guestService.getGuests();
    const guestWithEmail = guests.find((g) => Boolean(g.email && g.email.trim().length > 0));
    assert.ok(guestWithEmail);

    const mockSvc = reservationService as unknown as MockReservationService;
    mockSvc.setFailNextEmailSend('Timeout del proveedor');

    const createdFailed = await reservationService.createReservation({
      propiedadId: 'prop-02',
      huespedId: guestWithEmail.id,
      ingreso: '2027-06-10',
      salida: '2027-06-12',
      montoAcordado: 440,
      moneda: 'PEN',
      origen: 'WEB',
    });

    assert.equal(createdFailed.notificacionCorreo?.estado, 'FALLIDO');
    assert.equal(createdFailed.notificacionCorreo?.errorMensaje, 'Timeout del proveedor');

    const resent = await reservationService.resendReservationSummaryEmail(createdFailed.id);
    assert.equal(resent.notificacionCorreo.estado, 'ENVIADO');
    assert.equal(resent.notificacionCorreo.origen, 'MANUAL');
    assert.equal(resent.notificacionCorreo.destinatario, guestWithEmail.email);
  });
});
