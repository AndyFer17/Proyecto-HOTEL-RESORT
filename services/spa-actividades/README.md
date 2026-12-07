# spa-actividades

Servicio independiente del Entregable 4. Base propia spa, API 3006, JWT RS256 y catalogo con precio por persona en PEN. Turnos de una hora con cupo por horario fijo.

GET /api/v1/spa-actividades/catalogo y /disponibilidad?servicioId=UUID&fecha=AAAA-MM-DD. POST /api/v1/spa-actividades/reservas con JWT e Idempotency-Key: {reservaId,servicioId,fecha,hora,personas}. GET /api/v1/spa-actividades/reservas/{id} verifica propietario.

La reserva de turno incluye el consumo de un paquete del catalogo y genera un cargo pendiente en Pagos. No admite precio ni huespedId del cliente. No se afirma una orden de cocina o atencion fisica. Los consumos comprometidos no admiten anulacion automatica en esta version academica.

Una respuesta 202 conserva turno e identidad de cargo. El worker recupera tras reinicio. Si Pagos rechaza por regla de negocio, el turno pasa a FALLIDA y libera cupo.
