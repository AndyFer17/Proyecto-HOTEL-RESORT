# Hotel Resort Bahía Azul

Prototipo académico SOA con seis servicios de negocio: **Clientes, Habitaciones, Reservas, Pagos/Notificaciones, Restaurante y Spa/Actividades**. Integra registro y autenticación, disponibilidad, reserva, cuenta de alojamiento, cobro simulado y avisos persistentes. Cada servicio ejecuta su proceso y conserva su propia base PostgreSQL.

La política de esta demostración es **reserva confirmada con cargo pendiente y cobro al finalizar**. No se exige un pago para crear la reserva. Las reservas pagadas no pueden cancelarse automáticamente: responden 409 y requieren gestión manual. El flujo con anticipos o reembolsos reales queda fuera del prototipo.

Los pagos y avisos son simulados, requieren `ALLOW_SIMULATED_PROVIDERS=true` y Pagos rechaza arrancar con `NODE_ENV=production`. El prototipo no mueve dinero ni envía correo/SMS real. Restaurante y Spa/Actividades integran turnos y consumos de paquetes con la cuenta de la estadía. El portal web funciona en el Gateway y Postman conserva una demostración reproducible. El personal tiene roles de recepción, restaurante, Spa y administración.

| Componente           | Función                                             | Acceso local            |
| -------------------- | --------------------------------------------------- | ----------------------- |
| Gateway Nginx        | Enrutamiento público; bloquea rutas internas        | `http://127.0.0.1:8080` |
| Clientes             | Registro, login RS256 y perfil propio               | `127.0.0.1:3001`        |
| Habitaciones         | Inventario, disponibilidad y bloqueos               | `127.0.0.1:3002`        |
| Reservas             | Estadías, idempotencia, coordinación y recuperación | `127.0.0.1:3003`        |
| Pagos/Notificaciones | Cuenta, cargos, pagos y avisos con reintento        | `127.0.0.1:3004`        |
| Restaurante          | Turnos y consumo de menú                            | `127.0.0.1:3005`        |
| Spa/Actividades      | Masaje y kayak con cupos                            | `127.0.0.1:3006`        |

## Entregable 4 — Semana 18

La entrega final incorpora Restaurante (API 3005, PostgreSQL 5437) y Spa/Actividades (API 3006, PostgreSQL 5438). Ejecuta `pnpm smoke:final` o importa [la colección final de 51 peticiones](postman/Resort-Entregable-4.postman_collection.json). El recorrido incluye habitación, turnos sin cargo, bloqueo del pago anticipado, consumos registrados por personal, cancelación de un turno sin usar, cuenta consolidada, pago y aviso simulados. [Guía para comprobarlo primero en Postman y luego en el portal](docs/guia-pruebas-flujo-cuenta.md).

Reservar mesa o turno retiene cupo sin generar cargo. El personal de Restaurante registra productos y cantidades con precios del servidor; Spa registra la atención al precio reservado. Cancelar una estadía cancela sus turnos sin atender; modificar fechas también cancela esos turnos una vez ajustado el alojamiento. Los consumos ya registrados y las cuentas pagadas protegen cambios con 409. [Políticas, roles, portal y métricas](docs/operacion-y-portal.md).

El pago final exige que todos los turnos estén atendidos o cancelados. La cuenta devuelve `cierre.puedePagar` y los turnos por resolver; un intento anticipado responde `409 TURNOS_PENDIENTES` sin crear un pago. La verificación se hace en Pagos bajo lock, por HTTP a cada dominio, y una dependencia caída impide cerrar. El portal separa estimaciones de cargos reales y deja de ofrecer nuevos turnos para cuentas pagadas. Los turnos sin atender de cuentas antiguas pagadas pueden liberarse sin tocar cargos ni pagos. [Decisión del cierre](docs/decisiones.md#adr-012--resolver-atenciones-antes-del-pago-final).

- [Informe final Word, Entregables 1 a 4](docs/entregables/Informe_Final_SOA_Hotel_Resort.docx).
- [Arquitectura final y contratos](docs/entregable-4.md).
- [Manual de instalación y defensa](docs/manual-final.md).
- [Evidencia reproducible](docs/evidencia-entregable-4.md).

## Ejecutar la demostración

Requisitos: Node.js 24, pnpm 11.25.0 y Docker con Compose que admita `up --wait`.

```sh
pnpm install --frozen-lockfile
pnpm setup:dev
docker compose config --quiet
docker compose up --build --wait --wait-timeout 180
pnpm personal:demo
pnpm postman:prepare
pnpm smoke:final
```

`setup:dev` crea `.env` con claves RSA, token interno y contraseñas distintas de propietario y aplicación para cada base. No sobrescribe un archivo existente y no imprime secretos. Para regenerar explícitamente se puede ejecutar `pnpm setup:dev --force`; hacerlo no cambia contraseñas de volúmenes PostgreSQL existentes. Conserva las credenciales asociadas a los datos que necesites mantener.

Las migraciones se ejecutan con el propietario de cada base. Después se crea un usuario de aplicación con permisos de datos sobre su propio esquema, sin privilegios de superusuario ni creación de objetos. Los procesos API reciben únicamente su URL de aplicación; solo Clientes recibe la clave privada de firma. Las bases tienen redes separadas. Los puertos publicados se limitan a `127.0.0.1`.

Las redes son bridges independientes por dominio. No se marca `internal: true` porque la demostración necesita acceder a los puertos publicados desde el host, tanto para el smoke como para desarrollar las APIs con Node. El aislamiento entre bases se mantiene mediante redes distintas, credenciales propias y permisos SQL; no se afirma que los contenedores carezcan de salida a Internet.

```sh
docker compose ps
docker compose logs reservas pagos
docker compose down
```

`down` conserva los seis volúmenes. No uses `down -v` si necesitas conservar huéspedes, reservas, cuentas o pagos. Una base creada por versiones anteriores con otro usuario/contraseña requiere migración explícita o un entorno nuevo; el setup no transforma esos volúmenes.

El Gateway expone HTTP solo en loopback. Para acceso remoto debe agregarse terminación TLS con certificado válido en un proxy de confianza y controlar los puertos directos; no se ofrece HTTPS comercial en esta demo. El acceso directo a 3001–3004 permite depuración local y debe mantenerse privado. El Gateway bloquea `/api/v1/interno`, pero las llamadas entre servicios usan sus direcciones internas y token compartido.

## Portal y personal

Abre `http://127.0.0.1:8080`. Regístrate como huésped para reservar, consultar la cuenta y simular el pago. Los accesos del personal están en `.local/personal-demo.json`, generado por `pnpm personal:demo` y excluido de Git. ADMIN gestiona el personal y consulta el monitoreo; RECEPCION consulta estadías; RESTAURANTE y SPA registran sus atenciones. La autorización está en las APIs y la baja del personal invalida su autorización vigente.

## Probar con Postman

Importa [la colección final de seis servicios](postman/Resort-Entregable-4.postman_collection.json) y el entorno privado `.local/Hotel-Resort-Local.postman_environment.json` generado por `pnpm postman:prepare`. Selecciona ese entorno y ejecútala en orden con `baseUrl=http://127.0.0.1:8080`. Genera datos ficticios, guarda el JWT y los identificadores en variables y recorre registro → login → disponibilidad → reserva → turnos → login de personal → consumo de restaurante/atención de Spa → cuenta → pago rechazado → pago aprobado → aviso → cancelación rechazada de una reserva pagada.

El pago usa `metodo=SIMULADO` y `tokenPago=tok_aprobado` o `tok_rechazado`. Son instrucciones del proveedor de prueba y no credenciales reales. Elimina `accessToken` y datos de ejecución antes de exportar una colección para compartirla. La colección antigua de Clientes se conserva para sus escenarios específicos.

La colección de cuatro servicios se conserva para reproducir la Semana 15. Los contratos completos están en `services/*/openapi.json`. Las operaciones públicas principales son:

| Servicio             | Operaciones                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------ |
| Clientes             | `POST /api/v1/clientes`, `POST /api/v1/auth/login`, `GET /api/v1/clientes/{id}`            |
| Habitaciones         | `GET /api/v1/habitaciones/disponibilidad`, `GET /api/v1/habitaciones/{id}`                 |
| Reservas             | `POST /api/v1/reservas`, `GET/PATCH/DELETE /api/v1/reservas/{id}`                          |
| Pagos/Notificaciones | `GET /api/v1/cuentas/{reservaId}`, `POST /api/v1/pagos`, `GET /api/v1/notificaciones/{id}` |

Reservas toma al huésped del `sub` del JWT; el cliente no envía `huespedId`. Las escrituras de reserva y pago necesitan `Idempotency-Key` UUID. Las respuestas monetarias son cadenas decimales en PEN. Los endpoints internos usan Bearer de servicio y nunca el token de un huésped.

## Desarrollo con Node.js y bases Docker

```sh
pnpm install --frozen-lockfile
pnpm setup:dev
docker compose up -d clientes-db habitaciones-db reservas-db pagos-db restaurante-db spa-db
pnpm db:migrate
pnpm db:migrate:habitaciones
pnpm db:migrate:reservas
pnpm db:migrate:pagos
pnpm db:migrate:restaurante
pnpm db:migrate:spa-actividades
```

Abre seis terminales y ejecuta respectivamente `pnpm start`, `pnpm start:habitaciones`, `pnpm start:reservas`, `pnpm start:pagos`, `pnpm start:restaurante` y `pnpm start:spa-actividades`. Sus variantes `dev`, `dev:habitaciones`, `dev:reservas` y `dev:pagos` activan watch. El lanzador filtra el entorno de cada proceso para que no herede claves privadas ni credenciales de otros dominios. Para ejecutar el smoke sin Gateway, configura `TEST_GATEWAY_URL` como cadena vacía. El smoke base conserva el recorrido de cuatro dominios; `pnpm smoke:final` comprueba las seis APIs y los cargos adicionales.

Las bases locales se publican en 5433–5438. Cada `*_MIGRATION_DATABASE_URL` usa propietario; `DATABASE_URL` y los otros `*_DATABASE_URL` usan roles de aplicación. `.env.example` documenta todas las variables sin proporcionar secretos válidos.

## Comprobaciones y evidencia

```sh
pnpm check
pnpm test:coverage
pnpm audit --prod --audit-level=high
```

`check` ejecuta ESLint, Prettier, validación de los seis OpenAPI y suites por servicio más integración. Las suites pueden usar PGlite sin servidor externo; CI configura seis bases PostgreSQL reales mediante `TEST_DATABASE_URL`, `TEST_HABITACIONES_DATABASE_URL`, `TEST_RESERVAS_DATABASE_URL` `TEST_PAGOS_DATABASE_URL`, `TEST_RESTAURANTE_DATABASE_URL` y `TEST_SPA_DATABASE_URL`.

GitHub Actions también construye e inicia Compose y ejecuta el smoke contra APIs y Gateway. La presencia de archivos y pruebas no acredita una ejecución aprobada: consulta el resultado de esta rama y [las pautas de evidencia](docs/pruebas.md). Solo apunta las suites a bases exclusivas de prueba.

## Organización y continuidad

```text
services/clientes/              Identidad y huéspedes
services/habitaciones/          Inventario y bloqueos
services/reservas/              Estadías y coordinación recuperable
services/pagos-notificaciones/  Cargos, cobros y avisos
services/restaurante/           Turnos y consumo de menú
services/spa-actividades/       Turnos de masaje y kayak
test/final/                    Reintentos, cupos, personal y pruebas DOM
web/                           Portal de huésped y personal
services/shared/                Errores, HTTP, seguridad y utilidades comunes
test/integration/               Escenarios entre los cuatro servicios
scripts/                       Setup, migraciones, lanzadores, contratos y smoke
infra/                         Gateway local
postman/                       Colecciones de demostración
docs/                          Arquitectura, decisiones y evidencia
```

- [Arquitectura y consistencia](docs/arquitectura.md).
- [Decisiones y límites](docs/decisiones.md).
- [Pruebas y reproducción](docs/pruebas.md).
- [Guion de defensa](docs/entrega-y-defensa.md).
- [Colaboración](CONTRIBUTING.md).

El informe académico plantea seis servicios; la tercera entrega implementó cuatro y la cuarta completa los dos dominios adicionales. La implementación debe comprobarse con persistencia, comunicación, escenarios de fallo y evidencia reproducible. Quedan fuera los proveedores reales, reembolsos, verificación externa de atención física, backups administrados y gestión comercial avanzada. No se presenta como plataforma lista para operación comercial.
