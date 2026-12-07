# Entregable 4 — Semana 18: solución final

La solución integra Clientes, Habitaciones, Reservas, Pagos/Notificaciones, Restaurante y Spa/Actividades. Cada dominio ejecuta su API y administra una base PostgreSQL propia. El portal y Postman consumen contratos HTTP a través del Gateway Nginx.

## Correspondencia con la consigna

| Requisito final             | Implementación verificable                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Solución completa integrada | Seis servicios y seis bases, portal de huésped y personal.                                                     |
| Flujo extremo a extremo     | Registro/login → disponibilidad → estadía → turnos → consumo/atención → cuenta → pago y aviso simulados.       |
| Arquitectura final          | Responsabilidades por dominio, datos separados, seis OpenAPI y fases recuperables.                             |
| Evidencias técnicas         | Pruebas HTTP y DOM, Postman/Newman, smoke con PostgreSQL y contenedores reales, recuperación y medición local. |
| Problemas y decisiones      | Idempotencia, cupos transaccionales, guard financiero, revocación del personal y conservación de historial.    |
| Conclusiones y defensa      | Informe Word, manual, límites y evidencia sanitizada.                                                          |

## Integración y contratos

| Dominio              | Función                                                  | API / PostgreSQL local |
| -------------------- | -------------------------------------------------------- | ---------------------- |
| Clientes             | Registro, identidad RS256, perfil y gestión de personal  | 3001 / 5433            |
| Habitaciones         | Catálogo, tarifa, estado operativo y bloqueos            | 3002 / 5434            |
| Reservas             | Estadías, saga, cancelación coordinada y outbox          | 3003 / 5435            |
| Pagos/Notificaciones | Cargos, cuenta, guard financiero, pago y aviso simulados | 3004 / 5436            |
| Restaurante          | Mesa, menú por producto y consumo declarado por personal | 3005 / 5437            |
| Spa/Actividades      | Turnos de masaje/kayak y atención declarada por personal | 3006 / 5438            |

Los identificadores y permisos se validan en el dominio propietario. Las claves privadas quedan solo en Clientes. No hay joins entre dominios ni acceso del portal a PostgreSQL. El componente compartido de turnos recibe exclusivamente la conexión del dominio que ejecuta su proceso.

La reserva de un turno confirma cupo sin cargo. Su consumo requiere personal del dominio o ADMIN y genera un único cargo persistente por origen. Restaurante calcula el precio de ítems y cantidades desde el menú; Spa conserva la tarifa reservada. Los importes usan cadenas decimales y centavos BigInt.

Cancelar una estadía cancela por HTTP los turnos sin atender y anula alojamiento antes de liberar inventario. Un cambio exitoso de fechas cancela esos turnos para que se elijan horarios nuevos. Consumos registrados y cuentas pagadas rechazan cambios automáticos. Las operaciones conservan su guard durable y responden 202 si falta algún efecto; un worker las retoma sin duplicar.

## Evidencia y uso

- [Portal, roles, seguridad y políticas detalladas](operacion-y-portal.md).
- [Manual de ejecución y defensa](manual-final.md).
- [Resultados identificables y límites](evidencia-entregable-4.md).
- [Informe final Word](entregables/Informe_Final_SOA_Hotel_Resort.docx).

Las colecciones antiguas reproducen entregas anteriores; la colección final es `postman/Resort-Entregable-4.postman_collection.json`. Los contratos completos están en `services/*/openapi.json`. La API actual conserva las claves y efectos históricos mediante migraciones nuevas; no se editan las publicadas.

Pagos y avisos siguen siendo simuladores académicos. La operación comercial con proveedores reales, conciliación, devoluciones, TLS remoto, alertas externas y backups administrados es una ampliación distinta.
