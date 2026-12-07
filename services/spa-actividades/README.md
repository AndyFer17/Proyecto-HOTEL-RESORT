# Spa y Actividades

Dominio independiente, con proceso y PostgreSQL propios. Reservar un turno retiene cupo sin cargo; el personal del dominio o ADMIN registra el consumo/atención. La identidad del huésped procede del JWT y el servidor calcula el importe. Los turnos sin atender pueden cancelarse individualmente o mediante la coordinación de la estadía.

La operación conserva fases, guard financiero, lease, auditoría e idempotencia durable. Las migraciones versionadas mantienen los datos y las claves publicados por versiones anteriores.

Consulta [políticas y contratos de operación](../../docs/operacion-y-portal.md), [manual](../../docs/manual-final.md) y [OpenAPI](openapi.json). No acredita atención física ni usa proveedores bancarios o de mensajería reales.
