# Portal y operación del resort

La versión final incorpora las cinco mejoras: separación de turno y consumo, cancelación coordinada, personal con roles, portal web y mediciones de operación. Conserva seis servicios con seis PostgreSQL; el portal es un cliente estático del Gateway, sin acceso SQL.

## Inicio

```sh
pnpm install --frozen-lockfile
pnpm setup:dev
docker compose up --build --wait --wait-timeout 180
pnpm personal:demo
pnpm postman:prepare
```

Abre http://127.0.0.1:8080. Registra un huésped desde «Registrarme». Los accesos del personal están exclusivamente en `.local/personal-demo.json`, fuera de Git. `personal:demo` es una herramienta local del propietario que accede solo a Clientes; no existe un endpoint público para crear el primer administrador. Conserva ese archivo privado junto al entorno local. Si sus credenciales no corresponden a una base ya existente, el comando falla y no reemplaza contraseñas.

Para Postman importa la colección final y `.local/Hotel-Resort-Local.postman_environment.json`, selecciona ese entorno y ejecuta en orden las 40 peticiones. El entorno contiene contraseñas de demostración y no debe publicarse. La colección pública conserva únicamente datos ficticios y variables vacías para las credenciales del personal.

## Roles efectivos

| Rol         | Permisos                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------ |
| HUESPED     | Perfil, estadías, turnos y cuentas propios; pagos simulados.                                                 |
| RECEPCION   | Consulta de las últimas 100 estadías para seguimiento operativo.                                             |
| RESTAURANTE | Turnos de restaurante por fecha, cancelar turnos sin atender y registrar ítems consumidos.                   |
| SPA         | Turnos de Spa/Actividades por fecha, cancelar sin atender y registrar atención.                              |
| ADMIN       | Alta, cambio de rol y baja del personal; vistas de recepción, restaurante y Spa; monitoreo de las seis APIs. |

Los permisos se comprueban en cada API. Ocultar un botón no autoriza una operación. Cada acceso del personal verifica JWT RS256 y consulta en Clientes que el empleado continúe activo, con el mismo rol y versión de autorización. La baja o cambio de rol invalida su token vigente para operaciones del personal. Una caída de Clientes impide esa autorización; no se permite acceso por defecto. El administrador no modifica su propia cuenta. La consulta de perfil propio es independiente de las facultades del personal.

## Turno, consumo y cancelación

El cierre final requiere atender o cancelar todos los turnos. `GET /api/v1/cuentas/{id}` separa cargos de `cierre.turnos`, informa `cantidadPendientes` y solo permite pagar con `puedePagar=true`. Pagos comprueba por HTTP ambos resúmenes internos bajo el lock de cuenta; rechaza 409 TURNOS_PENDIENTES o 503 si no puede verificar las dependencias. No convierte estimaciones en consumos. El portal refresca el saldo antes de confirmar y distingue cuenta PAGADA de estadía CONFIRMADA.

El personal ve estadoCuenta en sus listados. No puede añadir consumos a una cuenta pagada. Puede liberar un turno antiguo sin atender mediante cancelación durable, sin cambiar cargos, pagos ni estadía. Las nuevas reservas siguen exigiendo cuenta abierta; las operaciones financieras no se reabren. [Guía de prueba en Postman y portal](guia-pruebas-flujo-cuenta.md).

Reservar una mesa, masaje o kayak retiene cupo, con estado CONFIRMADA y `cargoId=null`. El importe del turno es una estimación del catálogo; aún no es un cargo. El huésped proviene del `sub` validado y la fecha debe pertenecer a su estadía confirmada.

Restaurante publica un menú de productos. El personal envía `items: [{productoId,cantidad}]`; el servidor obtiene precios, calcula en centavos BigInt y conserva el detalle. Spa registra la atención al precio reservado. El sistema conserva actor, operación y auditoría. Es un registro académico declarado por el personal; no verifica atención física ni se conecta a una cocina o dispositivo externo.

El registro de consumo adquiere el mismo guard financiero que pagos y cambios de estadía. Persiste fases, claves y lease antes de los efectos remotos; responde 202 si faltan efectos. Un resultado de cargo perdido se repite con la misma identidad. El detalle y estado local se guardan antes de liberar el guard. Después solo finaliza la operación, por lo que un reintento de liberación no resucita un turno cancelado. Solo una operación pendiente puede modificar cada turno.

Un turno sin atender se cancela individualmente y libera cupo. Al cancelar una estadía, Reservas bloquea la cuenta, cancela los turnos sin atender en ambos dominios por HTTP, anula el cargo de alojamiento y libera inventario. Solo concluye al completar los pasos. Al cambiar fechas, primero ajusta inventario y cargo; después cancela todos los turnos sin atender para que el huésped elija nuevos horarios. Un cambio rechazado por inventario conserva los turnos originales.

Un consumo ya registrado conserva su obligación: los cambios/cancelaciones automáticos de estadía responden 409 `CONSUMOS_COMPROMETIDOS`. Una cuenta pagada también rechaza cambios. No se anulan alimentos atendidos ni se simulan devoluciones automáticas. Los turnos y cargos publicados por la versión anterior conservan su historial e idempotencia; una nueva migración clasifica los turnos con cargo previo como CONSUMIDA y recupera los que seguían pendientes con su contrato original.

## Portal y seguridad

El portal incluye registro/login, consulta y reserva de habitaciones, cambio/cancelación de estadía, turnos, consulta de cuenta y pagos simulados, vistas del personal, administración y monitoreo. Utiliza el mismo origen HTTP local; no necesita CORS. Nginx sirve HTML/CSS/JS con tipos MIME explícitos y CSP limitada a recursos propios, sin scripts en línea ni CDN.

El JWT permanece en memoria; actualizar la página requiere iniciar sesión otra vez. Web Storage conserva únicamente el UUID y la huella de solicitudes pendientes para repetirlas sin duplicar, sin token ni cuerpo sensible. Los errores y datos recibidos se muestran como texto, sin interpretar HTML. Las pruebas DOM comprueban formularios, permisos visuales, reintento estable y ausencia de almacenamiento del JWT. Esta validación de lógica no reemplaza una revisión visual en todos los navegadores. La herramienta de control visual interrumpió la revisión de Brave al no identificar con seguridad su URL.

## Monitoreo y pruebas reproducibles

ADMIN accede a «Monitoreo»: disponibilidad, tiempo activo, memoria RSS y contadores por método/ruta/HTTP, con duración acumulada y máxima. Son métricas en memoria desde el arranque; se reinician con el proceso. `/api/v1/interno/metricas` requiere identidad de servicio y no se publica en Gateway. No se registran cuerpos, correos, contraseñas o tokens. No hay alertas externas ni retención histórica de métricas.

```sh
pnpm check
pnpm audit --prod --audit-level=high
pnpm smoke
pnpm smoke:final
pnpm smoke:operacion
pnpm evidence:operacion
```

El último comando detiene temporalmente Pagos, solicita un consumo, detiene Restaurante y vuelve a iniciar ambos en un `finally`, sin borrar volúmenes. Verifica 202, recuperación y cargo único, y mide 180 lecturas a concurrencias 1, 5 y 10. Ejecútalo en la demostración local, sin otras pruebas simultáneas. CI ejecuta también el escenario de recuperación con PostgreSQL y contenedores reales. `docs/evidencia-operacion.json` conserva el resultado local sanitizado y los percentiles; sus cifras no acreditan carga sostenida ni capacidad de producción.

Los pagos y avisos siguen siendo simuladores explícitos. Proveedores reales, conciliación, devoluciones, TLS remoto, copias administradas y alertas requieren un alcance de operación comercial separado.
