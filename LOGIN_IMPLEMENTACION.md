# Login de DAPLACE RENTALS: estado y guía de continuidad

**Estado revisado:** 30 de octubre de 2026. Este documento describe el código presente en la rama `dev/diego`. Sirve para que otra persona pueda ejecutar, entender y continuar el módulo. La autenticación ya usa PostgreSQL; los pendientes de la última sección impiden considerarla terminada para producción.

## 1. Qué se implementó

El formulario React dejó de validar usuarios simulados: envía correo y contraseña a una API Fastify. La API busca el usuario en PostgreSQL mediante Prisma, verifica la contraseña con Argon2id y devuelve un access token JWT. También crea una sesión de refresh en la base de datos y entrega el refresh token en una cookie `HttpOnly`. Al recargar la página, el frontend intenta restaurar la sesión con esa cookie.

Tecnologías del módulo: React 19, TypeScript, Vite, React Router, Fastify 5, Prisma 7, PostgreSQL 17, `@fastify/jwt`, `@fastify/cookie`, `@fastify/cors`, `@fastify/rate-limit` y `@node-rs/argon2`.

El diseño del formulario se conserva. La pantalla posterior al login es `AdminAreaPreview`, una vista de demostración; todavía no es un panel de propiedades, reservas ni pagos.

## 2. Mapa de archivos

| Archivo | Función |
| --- | --- |
| [`frontend/src/features/auth/LoginForm.tsx`](frontend/src/features/auth/LoginForm.tsx) | Formulario, validación visual, estado de carga y errores. |
| [`frontend/src/features/auth/AuthContext.tsx`](frontend/src/features/auth/AuthContext.tsx) | Estado de sesión, login, logout y restauración al abrir la aplicación. |
| [`frontend/src/features/auth/authClient.ts`](frontend/src/features/auth/authClient.ts) | Llamadas HTTP, access token en memoria, refresh compartido y reintento tras un 401. |
| [`frontend/src/features/auth/types.ts`](frontend/src/features/auth/types.ts) | Tipos de usuario, sesión y respuestas de la API. |
| [`frontend/src/app/App.tsx`](frontend/src/app/App.tsx) | Rutas `/` y `/login`, encabezado y vista de restauración. |
| [`frontend/src/features/auth/AdminAreaPreview.tsx`](frontend/src/features/auth/AdminAreaPreview.tsx) | Vista de bienvenida y botón de cierre de sesión. |
| [`backend/src/app/app.ts`](backend/src/app/app.ts) | Fastify, CORS, cookies, JWT, rate limit, errores y rutas de salud. |
| [`backend/src/server.ts`](backend/src/server.ts) | Carga de `.env`, conexión PostgreSQL y arranque de la API. |
| [`backend/src/modules/auth/auth.routes.ts`](backend/src/modules/auth/auth.routes.ts) | Endpoints `/auth/*` y opciones de cookie. |
| [`backend/src/modules/auth/auth.service.ts`](backend/src/modules/auth/auth.service.ts) | Contraseñas, tokens y reglas de login, refresh, perfil y logout. |
| [`backend/src/modules/auth/auth.repository.ts`](backend/src/modules/auth/auth.repository.ts) | Acceso Prisma a usuarios/sesiones; repositorio en memoria para pruebas. |
| [`backend/src/modules/auth/auth.middleware.ts`](backend/src/modules/auth/auth.middleware.ts) | Validación Bearer JWT, rol vigente y comprobación CSRF. |
| [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma) | Modelos `User` y `AuthSession`. |
| [`backend/prisma/migrations/20261029000000_auth_users_and_sessions/migration.sql`](backend/prisma/migrations/20261029000000_auth_users_and_sessions/migration.sql) | Creación de tablas, enum, índices y relación. |
| [`backend/src/scripts/seed-dev.ts`](backend/src/scripts/seed-dev.ts) | Creación controlada de cuatro cuentas locales de prueba. |
| [`backend/test/auth.test.ts`](backend/test/auth.test.ts) | Pruebas de autenticación y autorización con repositorio en memoria. |
| [`backend/test/client-coordination.test.ts`](backend/test/client-coordination.test.ts) | Pruebas del cliente HTTP y coordinación del refresh. |

## 3. Cómo funciona el flujo

### Inicio de sesión

1. `LoginForm` comprueba que haya correo con formato básico y contraseña no vacía. Bloquea el doble envío y muestra errores. Recorta espacios del correo, pero no cambia la contraseña.
2. `loginApi` hace `POST /auth/login` con JSON y `credentials: 'include'`.
3. Fastify valida el cuerpo y limita esta ruta a 10 solicitudes por minuto. El repositorio normaliza el correo a minúsculas y busca el usuario.
4. `AuthService` rechaza credenciales incorrectas o usuarios desactivados. Una contraseña correcta se verifica contra su hash Argon2id.
5. El servidor crea una fila en `auth_sessions`, firma el access token y responde con `{ accessToken, user }`. La cookie `refreshToken` contiene el token de renovación; la base guarda solamente su SHA-256.
6. El cliente guarda el access token **en memoria del módulo**, actualiza `AuthContext` y navega a `/`.

El JWT usa HS256, `iss: daplace-rentals`, `aud: daplace-rentals-app` y vencimiento configurable mediante `JWT_EXPIRES_IN` (15 minutos en el ejemplo). El refresh token se genera con 40 bytes aleatorios y tiene duración de 7 días. La cookie tiene `HttpOnly`, `SameSite=Lax`, ruta `/auth` y `Secure` cuando `COOKIE_SECURE=true` o `NODE_ENV=production`.

### Restauración y solicitudes autenticadas

Al montar `AuthProvider`, el cliente llama a `POST /auth/refresh` con la cookie. Si funciona, recibe un JWT nuevo y actualiza el usuario en memoria. `authClient` comparte una promesa de refresh entre llamadas simultáneas de la **misma instancia del cliente**. `authenticatedFetch` añade `Authorization: Bearer <token>`; ante un 401 con token previo intenta renovar y repite la petición una sola vez.

El refresh marca la sesión anterior como revocada y crea otra de la misma familia. Un token rotado usado otra vez dentro de 15 segundos recibe `409 CONCURRENT_ROTATION`. Si se reutiliza después, el servicio intenta revocar las sesiones activas de esa familia. Esta descripción refleja la intención y los caminos implementados; la garantía de concurrencia real en PostgreSQL sigue pendiente de prueba y corrección (sección 9).

### Consulta de perfil y roles

`GET /auth/me` exige JWT. El middleware valida firma, algoritmo, emisor y audiencia; luego consulta el usuario vigente en PostgreSQL. Una cuenta desactivada recibe 401 y un cambio de rol se refleja en la siguiente petición autenticada. Existe `requireRoles(...)` para rutas que quieran restringir roles, pero todavía no hay endpoints de propiedades, reservas o pagos que lo utilicen. Roles disponibles: `ADMINISTRADOR`, `OPERADOR`, `PROPIETARIO` y `CLIENTE`.

### Cierre de sesión

`POST /auth/logout` busca el refresh token de la cookie, revoca esa fila y borra la cookie. El cliente elimina el access token en memoria solamente después de una respuesta exitosa; si falla la red o la API, muestra un error y permite reintentar. **La revocación del refresh token no invalida de inmediato un JWT ya emitido:** el middleware consulta usuario/rol, pero no vincula el JWT a una sesión revocada (sección 9).

## 4. Contrato HTTP actual

| Método y ruta | Uso | Respuesta principal |
| --- | --- | --- |
| `POST /auth/login` | `{ "email": "...", "password": "..." }` | 200 con `accessToken`, `user` y cookie de refresh; 401 si falla. |
| `POST /auth/refresh` | Cookie `refreshToken` y cabecera `X-Requested-With` | 200 con JWT/usuario nuevos y cookie rotada; 401 por token inválido; 409 por rotación repetida durante la gracia. |
| `POST /auth/logout` | Cookie `refreshToken` y cabecera `X-Requested-With` | 200 con `success: true`; borra la cookie. |
| `GET /auth/me` | Cabecera `Authorization: Bearer <JWT>` | 200 con `{ user }`; 401 si falta/falla el token o la cuenta está inactiva. |
| `GET /health` | Sin autenticación | Estado básico de la API. |
| `GET /health/ready` | Sin autenticación | Comprueba PostgreSQL; 503 si la base no responde. |

Los errores se envían como `{ "error": { "code", "message", "requestId" } }`. Los endpoints que usan la cookie para refresh/logout exigen `X-Requested-With` o `X-CSRF-Token` y comprueban `Origin` o `Referer` cuando están presentes. CORS admite solamente los orígenes declarados; no admite `*` con credenciales.

## 5. Datos y migraciones

`users` contiene correo único, hash de contraseña, nombre, cargo opcional, rol y `isActive`. `auth_sessions` contiene usuario, hash SHA-256 del refresh token, familia, fechas de expiración/revocación, hash del token reemplazante y metadatos de agente/IP. Una sesión pertenece a un usuario; borrar el usuario elimina sus sesiones por cascada.

La migración `20261028000000_bootstrap` es el arranque inicial; `20261029000000_auth_users_and_sessions` crea el enum y las tablas del login. El volumen `daplace-postgres` de Docker conserva la base aunque se use `npm run db:down`. La instalación PostgreSQL portátil hecha en esta computadora es **otra instancia**, fuera del repositorio, con datos separados de Docker; no forma parte de lo que GitHub compartirá.

## 6. Preparar el proyecto en otra computadora (PowerShell)

Requisitos declarados en el repositorio: Node.js 24, npm 11, Git, Docker Desktop con motor Linux y WSL 2 en Windows.

```powershell
git clone <URL_DEL_REPOSITORIO>
cd <CARPETA_DEL_REPOSITORIO>
npm ci
Copy-Item .env.example .env
```

En `.env`, establecer un `JWT_SECRET` aleatorio propio de al menos 32 caracteres y una `DEV_DEFAULT_PASSWORD` de al menos 8 caracteres. **No usar como secreto real el texto de ejemplo de `.env.example`: tiene longitud suficiente para pasar la validación, pero es público y predecible.** Confirmar que `DATABASE_URL` coincide con `compose.yaml`. `.env` está excluido por `.gitignore`; no copiar secretos al documento ni subirlos a GitHub.

Con Docker Desktop abierto:

```powershell
npm run db:up
npm run db:generate
npm run db:validate
npm run db:migrate:deploy
npm run db:status
```

El seed es opcional y solo para desarrollo local. Requiere `DEV_DEFAULT_PASSWORD` configurada; no sobrescribe usuarios existentes. Se puede habilitar temporalmente sin modificar `.env`:

```powershell
$env:ALLOW_DEV_SEED = 'true'
npm run db:seed
Remove-Item Env:ALLOW_DEV_SEED
```

Luego:

```powershell
npm run dev
```

Abrir `http://127.0.0.1:5173`. Comprobar la API en `http://127.0.0.1:3000/health/ready`. `npm run db:down` detiene el contenedor y conserva el volumen. No ejecutar el seed en producción.

### Cuentas creadas por el seed

| Correo | Rol |
| --- | --- |
| `admin.dev@daplace.pe` | `ADMINISTRADOR` |
| `operador.dev@daplace.pe` | `OPERADOR` |
| `propietario.dev@daplace.pe` | `PROPIETARIO` |
| `cliente.dev@daplace.pe` | `CLIENTE` |

Las cuatro reciben el valor local de `DEV_DEFAULT_PASSWORD`; el repositorio no contiene esa contraseña. No existe todavía un flujo de registro o recuperación de contraseña para usuarios finales.

## 7. Configuración relevante

| Variable | Uso |
| --- | --- |
| `DATABASE_URL` | Conexión PostgreSQL para API y migraciones. |
| `API_HOST`, `API_PORT` | Dirección y puerto de Fastify; ejemplo `127.0.0.1:3000`. |
| `VITE_API_BASE_URL` | URL de la API para el frontend. |
| `JWT_SECRET` | Clave de firma; obligatoria cuando se registra el módulo auth, mínimo 32 caracteres. |
| `JWT_EXPIRES_IN` | Vigencia del access token; ejemplo `15m`. |
| `CORS_ORIGIN` | Lista de orígenes del frontend separada por comas. |
| `COOKIE_SECURE` | `false` para HTTP local; `true` con HTTPS. |
| `ALLOW_DEV_SEED` | Debe ser `true` para crear cuentas de prueba. |
| `DEV_DEFAULT_PASSWORD` | Contraseña local para las cuatro cuentas de prueba. |

## 8. Verificación realizada

El 30 de octubre de 2026 se ejecutó `npm run verify`: validación Prisma, TypeScript, **18 pruebas aprobadas** y build de backend/frontend. Las pruebas de auth emplean `InMemoryAuthRepository` y `Fastify.inject`; prueban login, errores, JWT, cambio de rol/cuenta activa, refresh, logout, CSRF y rate limit. Las pruebas del cliente revisan coordinación del refresh, error en logout y reintento tras 401. También existen pruebas de salud de la API.

Estas pruebas no ejercitan la carrera de rotación con transacciones reales de PostgreSQL ni sustituyen una prueba manual de la interfaz en navegador.

## 9. Pendientes conocidos antes de producción

| Prioridad | Pendiente | Dónde y efecto |
| --- | --- | --- |
| **Crítica** | Corregir el orden de los hooks en `AppContent`. | [`App.tsx`](frontend/src/app/App.tsx) hace `return` durante `isRestoringSession` antes de llamar a `useState`; al terminar la restauración cambia el número de hooks y React puede fallar al renderizar. |
| **Alta** | Vincular el access token a una sesión revocable. | [`auth.middleware.ts`](backend/src/modules/auth/auth.middleware.ts) consulta el usuario, pero no el estado de la sesión que emitió el JWT. Tras logout, un JWT copiado puede seguir funcionando hasta expirar (15 minutos según el ejemplo). |
| **Alta** | Hacer la rotación verdaderamente segura ante concurrencia en PostgreSQL. | [`auth.repository.ts`](backend/src/modules/auth/auth.repository.ts) lee la sesión y luego hace una actualización sin condición `revokedAt: null` ni bloqueo explícito. Dos transacciones simultáneas pueden competir; las pruebas actuales usan el repositorio en memoria. La afirmación de atomicidad absoluta del README aún no está demostrada. |
| **Alta** | Sustituir el hash Argon2id sintético por uno válido. | [`auth.service.ts`](backend/src/modules/auth/auth.service.ts) intenta verificar `DUMMY_HASH` para usuarios inexistentes; la biblioteca devuelve `Decoding failed`, error que se captura enseguida. No se iguala el coste de verificación y puede filtrarse la existencia de cuentas por tiempo. |
| **Alta** | Exigir un secreto JWT realmente aleatorio en cada entorno. | [`.env.example`](.env.example) contiene un valor de ejemplo público con más de 32 caracteres que supera la comprobación actual. Debe reemplazarse en cada `.env` y evitar que una instalación lo use como clave real. |
| **Media** | Diferenciar errores de refresh y coordinar refresh/logout. | [`authClient.ts`](frontend/src/features/auth/authClient.ts) borra la sesión local ante **cualquier** fallo de refresh, incluido `409 CONCURRENT_ROTATION` o una falla temporal de red. Una respuesta tardía de refresh también puede interferir con logout. |
| **Media** | Conectar permisos a rutas de negocio cuando existan. | `requireRoles` ya está implementado, pero todavía no protege endpoints de propiedades, reservas, huéspedes o pagos porque esos módulos no aparecen en este código. Definir la matriz de permisos por rol antes de agregarlos. |

`npm run verify` puede seguir pasando con estos pendientes: son riesgos de renderizado, integración y concurrencia que las pruebas actuales no cubren. Corregirlos y probar los flujos reales de navegador y PostgreSQL antes de declarar el login listo para producción.

## 10. Revisión de la rama de integración de André (30 de octubre de 2026)

Después de escribir la guía de `dev/diego`, se revisó **sin fusionar ni modificar** la rama remota `integration/andre-diego-20261029` (commit `77d567c`). Esta rama contiene el commit `4b4e0eb` del login y el merge de los módulos transaccionales. **Todavía no forma parte de `main`** en el corte revisado. La copia aislada pasó `npm run db:generate`, `npm run typecheck`, `npm run build`, las **140 pruebas del frontend** y **18 pruebas backend sin PostgreSQL**. Las pruebas con PostgreSQL no pudieron ejecutarse en este corte porque el motor Docker estaba apagado; no se usó ni reinició `daplace_dev`.

### Avances reutilizables de la integración

- La migración `20261030080000_int01_user_usuario_link` agrega `users.usuarioId` único y una FK a `usuarios.id`. Distingue al usuario que inicia sesión (`User`) del actor del negocio (`Usuario`).
- El hook de `backend/src/app/app.ts` valida JWT, usuario activo y `sid` de la sesión vigente. Mapea `ADMINISTRADOR` a `ADMIN` para las rutas antiguas. El logout revoca la familia de refresh tokens.
- `frontend/src/shared/api/client.ts` añade Bearer, conserva encabezados de idempotencia, intenta un refresh ante 401 y descarta respuestas de peticiones de negocio cuando cambia `authEpoch`.
- Las rutas de negocio aplican `requireAuth` y roles. Propiedades y calendario restringen al propietario a su `usuarioId`; varias suites nuevas prueban identidad, autorización y cliente HTTP.

### Bloqueos que deben resolverse en esa rama

1. **Alta — cuentas locales sin vínculo de negocio.** `backend/src/scripts/seed-dev.ts` crea cuatro `User` sin `usuarioId`; `backend/src/scripts/seed.ts` crea `Usuario` distintos. El hook usa `User.id` como actor sustituto cuando falta vínculo. En pagos, `registradoPorId` referencia `usuarios.id`, por lo que un usuario de login sin vínculo puede provocar error de FK al registrar pagos. Vincular cuentas existentes y exigir identidad transaccional donde se escriben relaciones de negocio.
2. **Alta — panel visible sin sesión.** `frontend/src/app/App.tsx` monta `AdminLayout` y páginas operativas sin un guard de `session.isAuthenticated`; `AdminLayout` solo cambia el botón del encabezado. El backend rechaza llamadas anónimas, pero la interfaz y las rutas administrativas siguen accesibles visualmente. Redirigir a `/login` antes de montar esos módulos y probarlo.
3. **Alta — rotación concurrente no garantizada por la implementación.** `PrismaAuthRepository.rotateSessionAtomic` usa `findUnique` y luego `update` por ID, sin condición sobre `revokedAt` ni `SELECT ... FOR UPDATE`, aunque la documentación remota afirma que existe tal bloqueo. La prueba concurrente debe ejecutarse y reforzarse con una actualización condicional o bloqueo real.
4. **Alta — estado de `Usuario` no gobierna la sesión.** El hook comprueba `User.isActive` y `User.rol`, pero no el `activo` ni el `rol` de `Usuario` vinculado. Definir cuál entidad es la fuente de verdad y evitar que se contradigan.
5. **Media — refresh puede actualizar la sesión tras logout.** `authEpoch` protege `apiClient`, pero `refreshApi` no comprueba el epoch antes de guardar el token y avisar a `AuthContext`. Una respuesta tardía puede volver a mostrar una sesión autenticada aunque el backend ya la haya revocado.
6. **Media — configuración de API distinta entre clientes.** `authClient` usa `VITE_API_BASE_URL`; el cliente de negocio usa `/api` relativo en cualquier navegador. En desarrollo Vite tiene proxy para `/api`, pero un despliegue necesitará un proxy equivalente o unificar la URL base.
7. **Pendientes heredados.** El hash sintético Argon2id inválido y el secreto público de `.env.example` continúan en la rama integrada. También conviene verificar que `POST /auth/logout` no use un `sid` obtenido mediante `jwt.decode` sin validar firma.

Las descripciones de esta sección corresponden a la rama de integración. **No son instrucciones para aplicar sus migraciones sobre la base actual de `dev/diego` sin antes actualizar el código y revisar el plan de migración.**
