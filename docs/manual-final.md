# Manual final de instalación y defensa

## Ejecutar

Node.js 24, pnpm 11.25.0 y Docker Desktop/Compose con `up --wait`.

```sh
pnpm install --frozen-lockfile
pnpm setup:dev
docker compose config --quiet
docker compose up --build --wait --wait-timeout 180
pnpm personal:demo
pnpm postman:prepare
pnpm smoke:final
```

Abre http://127.0.0.1:8080. El portal permite registrar un huésped, reservar habitación, gestionar turnos, consultar la cuenta y simular el pago. Para personal, utiliza las credenciales privadas generadas en `.local/personal-demo.json`. No se incluyen en el código distribuido. `setup:dev` agrega la configuración que falta y conserva las contraseñas de los volúmenes existentes. No uses `--force` ni elimines volúmenes para actualizar.

## Probar en Postman

Importa `postman/Resort-Entregable-4.postman_collection.json` y `.local/Hotel-Resort-Local.postman_environment.json`. Selecciona ese entorno privado y ejecuta las 51 peticiones en orden (Runner, Functional, Local, una iteración). La petición 01 genera datos y claves nuevas; no la reinicies en medio de un flujo. El entorno contiene contraseñas locales y no debe exportarse para compartir. [Guía detallada, primero Postman y luego portal](guia-pruebas-flujo-cuenta.md).

La secuencia primero confirma habitación y tres turnos sin cargo. Después inicia sesión de personal para registrar el consumo de menú, masaje y kayak, comprueba la cuenta con cuatro cargos, simula rechazo/aprobación y consulta el aviso. Incluye prohibición de registrar consumos como huésped y monitoreo ADMIN. Si una mutación responde 202, conserva la misma clave y consulta el recurso hasta que termine; no asumas éxito por haber recibido la solicitud.

Antes de atender, la petición 22 intenta pagar y espera 409 TURNOS_PENDIENTES. La secuencia 33–40 crea y cancela un turno no utilizado, comprueba que no aumente el saldo y que el cierre se habilite después de resolverlo. Un pago nuevo consulta ambos dominios bajo lock; una dependencia caída impide cobrar. El pago aprobado cierra la cuenta y la estadía mantiene su confirmación. Los turnos históricos sin atender de cuentas ya pagadas pueden liberarse sin alterar el dinero.

## Guion de exposición

1. Presenta los seis dominios y sus seis bases. El portal es cliente; Nginx enruta y oculta rutas internas.
2. Registra e inicia sesión de huésped: Clientes firma RS256, los otros servicios validan con clave pública.
3. Consulta habitaciones y reserva: el precio viene de Habitaciones y el huésped del JWT. Muestra reserva confirmada con cargo pendiente, sin anticipo.
4. Reserva mesa/masaje/kayak: confirma cupo, aún sin cargo. La cuenta conserva únicamente alojamiento.
5. Inicia sesión de RESTAURANTE y registra productos/cantidades; como SPA, registra atención. El backend calcula y registra cargos únicos.
6. Vuelve al huésped y muestra su cuenta. Repite una operación con su clave: conserva identificador y cargo único.
7. Simula pago rechazado, verifica saldo, luego aprobado y saldo cero. Explica que no se mueve dinero ni se envía correo real.
8. En otra estadía sin consumos atendidos, cancela y comprueba que sus turnos también quedan CANCELADA. Una cuenta pagada o con consumos registrados rechaza cambios automáticos.
9. Como ADMIN muestra personal y monitoreo. Una baja invalida la autorización del empleado aunque su JWT no haya vencido.
10. Explica 202, fases durables, guard financiero y recuperación. Presenta la medición local con sus límites.

## Archivos para explicar código

| Archivo                                                  | Explicación                                                                      |
| -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `services/clientes/src/security/tokens.js`               | Firma y validación RS256; datos mínimos del JWT.                                 |
| `services/shared/security.js`                            | Autenticación, roles y consulta de vigencia del personal.                        |
| `services/clientes/src/personal.js`                      | Alta/baja, versión de autorización, auditoría y monitoreo ADMIN.                 |
| `services/habitaciones/src/repositories/habitaciones.js` | Inventario y bloqueos transaccionales, con restricción SQL contra solapamientos. |
| `services/reservas/src/saga.js`                          | Coordinación HTTP, fases, cancelación de turnos, compensación y recuperación.    |
| `services/shared/additional.js`                          | Turno sin cargo, registro de consumo, menú, cupos y worker durable por dominio.  |
| `services/pagos-notificaciones/src/repository.js`        | Cuenta, dinero exacto, idempotencia y locks compartidos.                         |
| `services/shared/metrics.js`                             | Métricas agregadas sin datos sensibles.                                          |
| `web/app.js`                                             | Formularios, vistas por rol y reintento conservando clave; JWT en memoria.       |
| `infra/nginx.conf`                                       | Rutas públicas, bloqueo interno, tipos MIME y CSP.                               |

## Ver bases y conservar datos

En Docker Desktop abre **Containers → serviciosintegrados → clientes-db**, seleccionando el nombre del contenedor, no el enlace de la imagen. En la pestaña Exec puedes usar `psql -U clientes_owner -d clientes`; `\dt clientes.*` muestra tablas. Para consultar huéspedes sin secretos:

```sql
SELECT cliente_id, nombre, email, rol, activo FROM clientes.huespedes;
```

Cada contenedor utiliza su propio usuario/base/esquema (`habitaciones_owner/habitaciones`, `reservas_owner/reservas`, `pagos_owner/pagos`, `restaurante_owner/restaurante`, `spa_owner/spa`). Los puertos locales son 5433–5438. Las contraseñas para pgAdmin provienen exclusivamente del `.env` local. No compartas hashes ni credenciales en capturas.

```sh
docker compose ps
docker compose logs --tail=50 reservas restaurante spa pagos
docker compose stop
```

`stop` y `down` conservan volúmenes. El comando de evidencia detiene/reinicia temporalmente dos APIs, sin borrar bases. Los detalles y resultados están en [operación y portal](operacion-y-portal.md) y [evidencia](evidencia-entregable-4.md).
