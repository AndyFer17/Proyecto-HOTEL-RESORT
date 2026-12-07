# Manual final de instalación y defensa

## Requisitos

Node.js 24, pnpm 11.25 y Docker Desktop con motor Linux.

```sh
pnpm install --frozen-lockfile
pnpm setup:dev
docker compose config --quiet
docker compose up --build --wait --wait-timeout 240
pnpm smoke:final
```

setup:dev agrega las dos configuraciones nuevas sin reemplazar secretos existentes. En una copia nueva genera todo. No usar --force para reparar volúmenes anteriores. Las migraciones verifican SHA-256 y no reescriben las publicadas.

## Postman

Importar postman/Resort-Entregable-4.postman_collection.json. Contiene 30 peticiones y variables de colección. Ejecutar desde 01 en orden. Runner: Functional, Local, una iteración. No reiniciar 01 en medio del flujo. Los scripts generan correo, fechas y claves y guardan identificadores y saldo. Si se usa Send manual y un turno devuelve PENDIENTE, consultar su GET hasta CONFIRMADA antes de pagar.

## Ver los datos

En Docker, entrar al contenedor *-db y usar Exec:

```sh
psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
```

Ejemplos SQL sin contraseñas ni hashes:

```sql
SELECT id, fecha, hora, personas, total, estado FROM restaurante.reservas ORDER BY creada_en DESC LIMIT 10;
SELECT id, fecha, hora, personas, total, estado FROM spa.reservas ORDER BY creada_en DESC LIMIT 10;
SELECT origen, concepto, monto, estado FROM pagos.cargos ORDER BY creado_en DESC LIMIT 10;
```

Cada consulta se ejecuta en la base propietaria, no entre esquemas de otras bases. PostgreSQL 17 usa puertos 5433 a 5438; las API usan 3001 a 3006. No publicar .env ni JWT.

## Calidad

```sh
pnpm check
pnpm audit --prod --audit-level=high
pnpm smoke
pnpm smoke:final
```

La suite usa PGlite cuando no se configuran TEST_*_DATABASE_URL. CI configura seis PostgreSQL 17 y ejecuta también Compose y ambos smoke. Las bases de prueba siempre deben ser descartables.

## Detención y conservación

```sh
docker compose stop
docker compose start
```

También puede usarse docker compose down, que conserva los volúmenes. No ejecutar down -v si se quieren mantener datos. El inicio de sesión se repite al vencer el JWT (15 minutos).

## Preguntas de defensa

- Son seis servicios por dominio, contrato y base propios. Compartir utilidades técnicas evita duplicación de código y no comparte datos.
- Los bloqueos protegen cupos en transacción y la idempotencia protege reintentos.
- Un timeout no prueba que la dependencia no aplicó el efecto: se reintenta con identidad estable.
- 202 significa operación pendiente, 201 turno/cargo confirmado y 409 conflicto controlado.
- El cargo no es un pago. Se cobra por separado al finalizar y mediante simulador.
- Más réplicas exigirían revisar workers, límites compartidos, observabilidad y carga antes de afirmar escalabilidad medida.
- TLS externo, proveedores reales y operación comercial forman parte del trabajo futuro, no de capacidades simuladas como terminadas.
