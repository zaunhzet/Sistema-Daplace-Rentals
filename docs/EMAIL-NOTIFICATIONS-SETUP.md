# Configuración de Notificaciones por Correo — Daplace Rentals

Este documento describe la arquitectura, adaptadores disponibles (Gmail SMTP, Resend opcional y Mock) y variables de entorno requeridas en Vercel para el envío automático y reenvío manual de resúmenes de reserva.

## 1. Proveedores disponibles

1. **Gmail SMTP (`EMAIL_PROVIDER=gmail`)**
   - Implementado mediante `GmailSmtpEmailProvider` (`nodemailer`) sobre `smtp.gmail.com:465` (TLS implícito).
   - **Sin dominio propio requerido:** ideal para pruebas integradas o puesta en marcha inicial usando una cuenta Gmail con **Verificación en 2 pasos** y **Contraseña de aplicación** de 16 caracteres.
   - Cuota estándar gratuita de Gmail: ~500 correos/día.
2. **Resend (`EMAIL_PROVIDER=resend`) — Opcional**
   - Implementado mediante `ResendEmailProvider` vía API HTTP REST (`https://api.resend.com/emails`), útil cuando se configure un dominio propio verificado en Vercel (hasta 3,000 correos/mes gratis).
3. **Mock (`EMAIL_PROVIDER=mock`) — Desarrollo y pruebas**
   - Activo por defecto cuando `EMAIL_PROVIDER` es `mock`, cuando faltan credenciales o cuando `NODE_ENV=test`. No abre sockets ni envía correos reales.

---

## 2. Redirección segura en ambientes de prueba (`EMAIL_TEST_RECIPIENT`)

Para probar envíos reales sin enviar correos accidentalmente a huéspedes históricos o reales:

```text
EMAIL_TEST_RECIPIENT=zaunhzet@gmail.com
```

Cuando esta variable tiene un correo configurado en backend:
- `EmailService` redirige todo envío saliente hacia `EMAIL_TEST_RECIPIENT` (`zaunhzet@gmail.com`).
- Prefija el asunto con `[PRUEBA -> <correo-original>]` para trazabilidad.
- Registra en `notificaciones_correo.destinatario` la dirección a la que realmente se entregó y deja constancia en auditoría (`REENVIAR_RESUMEN_RESERVA`).
- Al pasar a producción real para huéspedes, basta con eliminar o dejar vacía `EMAIL_TEST_RECIPIENT`.

---

## 3. Variables de entorno en Backend (Vercel / API)

Configurar exclusivamente en el proyecto **backend** (jamás en variables `VITE_*` del frontend):

### Opción A — Gmail SMTP (recomendada inicialmente)

| Variable | Requerida | Ejemplo / valor | Descripción |
| --- | --- | --- | --- |
| `EMAIL_PROVIDER` | Sí | `gmail` | Activa `GmailSmtpEmailProvider` |
| `GMAIL_SMTP_USER` | Sí | `tu-cuenta@gmail.com` | Cuenta Gmail remitente |
| `GMAIL_SMTP_APP_PASSWORD` | Sí | *(Contraseña de aplicación Google)* | Clave de aplicación de 16 caracteres (nunca la contraseña normal) |
| `EMAIL_FROM` | Opcional | `Daplace Rentals <tu-cuenta@gmail.com>` | Remitente visible (por defecto usa `GMAIL_SMTP_USER`) |
| `EMAIL_REPLY_TO` | Opcional | `reservas@daplace.pe` | Dirección de respuesta |
| `EMAIL_TEST_RECIPIENT` | Opcional (Pruebas) | `zaunhzet@gmail.com` | Redirige todos los correos al buzón de pruebas |
| `GMAIL_SMTP_HOST` | Opcional | `smtp.gmail.com` | Host SMTP |
| `GMAIL_SMTP_PORT` | Opcional | `465` | Puerto SMTP (`465` TLS o `587` STARTTLS) |

### Opción B — Resend (opcional)

| Variable | Requerida | Ejemplo / valor | Descripción |
| --- | --- | --- | --- |
| `EMAIL_PROVIDER` | Sí | `resend` | Activa `ResendEmailProvider` |
| `RESEND_API_KEY` | Sí | `re_...` | API Key privada de Resend |
| `EMAIL_FROM` | Sí | `Daplace Rentals <reservas@tudominio.pe>` | Remitente con dominio verificado |
| `EMAIL_REPLY_TO` | Opcional | `reservas@tudominio.pe` | Dirección de respuesta |
| `EMAIL_TEST_RECIPIENT` | Opcional (Pruebas) | `zaunhzet@gmail.com` | Redirige correos mientras esté definida |

---

## 4. Preservación de plantilla, auditoría, idempotencia y migración

- Ambos proveedores (`gmail` y `resend`) comparten exactamente el mismo `EmailService`, la plantilla HTML responsive `buildReservationSummaryEmail`, la tabla `notificaciones_correo`, la clave única de idempotencia `reserva-resumen-creacion-<reservaId>` y la auditoría en PostgreSQL.
- La migración aditiva `backend/prisma/migrations/20261129170000_add_email_notifications/migration.sql` debe aplicarse cuando el equipo autorice el despliegue.
