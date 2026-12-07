# Entregable 4 — Semana 18

## Avance respecto de Semana 15

La entrega anterior integró cuatro servicios. La final incorpora Restaurante y Spa/Actividades, cada uno con su proceso, contrato y PostgreSQL, sin consultar tablas ajenas. El recorrido incluye alojamiento, menú, masaje y kayak en una cuenta única. Se mantienen los cuatro dominios anteriores y sus pruebas.

## Arquitectura final

```mermaid
flowchart TB
  U[Postman] --> G[Nginx 8080]
  G --> C[Clientes 3001]
  G --> H[Habitaciones 3002]
  G --> R[Reservas 3003]
  G --> P[Pagos y avisos 3004]
  G --> T[Restaurante 3005]
  G --> S[Spa y Actividades 3006]
  R --> H
  R --> P
  T --> R
  T --> P
  S --> R
  S --> P
  P --> R
  C --> DC[(BD Clientes)]
  H --> DH[(BD Habitaciones)]
  R --> DR[(BD Reservas)]
  P --> DP[(BD Pagos)]
  T --> DT[(BD Restaurante)]
  S --> DS[(BD Spa)]
```

El Gateway es infraestructura. Las bases se aíslan mediante redes y roles propios, puertos loopback 5433 a 5438. Solo Clientes recibe la clave privada. Los seis contratos se encuentran en services/*/openapi.json.

## Turnos y consumos adicionales

Restaurante ofrece un paquete de menú con reserva de mesa (PEN 85.00 por persona, cupo 20 por turno). Spa ofrece masaje (PEN 120.00, cupo 4) y actividad kayak (PEN 75.00, cupo 8). Los horarios son fijos de una hora. La confirmación compromete el paquete y registra su consumo pendiente, sin simular cocina, atención física ni entrega real.

GET /api/v1/{dominio}/catalogo devuelve tarifas y horarios. GET /disponibilidad acepta servicioId y fecha. POST /reservas requiere JWT, Idempotency-Key y {reservaId,servicioId,fecha,hora,personas}. GET /reservas/{id} protege la propiedad del turno. Los dominios son restaurante y spa-actividades. La fecha pertenece a [desde,hasta) de una estadía propia confirmada.

Un lock transaccional del catálogo protege la suma de cupos. El importe se calcula en centavos BigInt. La operación PENDIENTE retiene cupo y se persiste antes del HTTP a Pagos. El UUID del turno identifica el cargo de forma estable. Solo el cargo confirmado permite devolver 201. La respuesta 202 conserva trabajo pendiente, y un worker con lease recupera tras caída o respuesta perdida. Un rechazo definitivo deja FALLIDA y libera cupo.

## Cuenta y consistencia

Los cargos de los tres orígenes se consolidan en Pagos. Se revalida el estado de Reservas bajo el lock de la cuenta al registrar un cargo. Pago, modificación y cancelación respetan ese lock. Con consumos adicionales activos, un cambio de estadía responde 409 CONSUMOS_COMPROMETIDOS. Así se evita conservar turnos fuera de las nuevas fechas o anular solo alojamiento. Una cuenta pagada tampoco admite cargos nuevos. El replay de un cargo anterior no lo duplica.

No se ofrece anulación automática de paquetes, reembolsos ni pasarela bancaria. Son límites explícitos del prototipo final. La consigna admite APIs y Postman, por lo que la entrega no depende de un frontend.

## Flujo de defensa

1. Gateway y seis APIs saludables.
2. Registro e inicio de sesión del huésped ficticio.
3. Disponibilidad y reserva de habitación confirmada con cargo pendiente.
4. Catálogo, cupos y turno de restaurante con consumo de menú.
5. Masaje y actividad kayak de la misma estadía.
6. Repetir claves sin duplicar turnos ni cargos.
7. Cuenta con cuatro cargos y total exacto.
8. Pago rechazado conserva saldo. Pago aprobado simulado deja 0.00.
9. Aviso persistente ENVIADA por simulador.
10. Rechazos de cancelación pagada, acceso sin JWT y rutas internas.

Las pruebas focalizadas incluyen dependencias simuladas. El smoke:final atraviesa seis APIs reales por Nginx y PostgreSQL Docker. No confundir el número de aserciones con peticiones ni las pruebas definidas con ejecuciones aprobadas.
