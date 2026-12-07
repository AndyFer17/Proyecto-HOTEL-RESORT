# Evidencia final verificable

Las evidencias de cada revisión se identifican por ejecución. Los archivos crudos con JWT, cuerpos o contraseñas permanecen en `.local`, excluidos de Git y del ZIP.

| Verificación                           | Resultado local de la versión operativa                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Calidad completa                       | pnpm check: 110 pruebas aprobadas, 0 fallidas/omitidas; ESLint, formato y seis contratos válidos.                               |
| Pruebas focalizadas de Restaurante/Spa | 20 aprobadas: JWT, propiedad, precios, consumo único, recuperación, cupos, cancelación y compatibilidad v1.                     |
| Personal y métricas                    | 5 aprobadas: ADMIN, alta idempotente, revocación, auditoría y protección de métricas.                                           |
| Portal DOM                             | 5 aprobadas: sesión sin JWT en Storage, formularios, reintento con la misma clave, menú y prevención de interpretación de HTML. |
| Postman/Newman                         | 40 peticiones definidas; 41 ejecutadas por una consulta de espera; 69 aserciones aprobadas; 0 fallos.                           |
| Smoke final                            | Seis APIs reales, PostgreSQL y Gateway; turnos sin cargo, consumo por personal, cuenta y simuladores.                           |
| Cancelación coordinada                 | Habitación y turnos sin atender cancelados; saldo 0.00; replay 204.                                                             |
| Recuperación con contenedores          | Pagos detenido y Restaurante reiniciado; respuesta inicial 202; recuperación CONSUMIDA y un solo cargo.                         |
| Monitoreo                              | ADMIN consultó los seis servicios disponibles, con métricas internas protegidas.                                                |

La ejecución de recuperación del 7 de diciembre de 2026 a las 00:24 (Bogotá; 05:24 UTC) tardó 8836 ms desde la orden de volver a iniciar las APIs hasta observar CONSUMIDA. Es una medición del escenario descrito, no un compromiso de tiempo de recuperación para producción. [Datos sanitizados](evidencia-operacion.json).

La medición de lecturas utilizó 60 consultas en cada nivel de concurrencia (1, 5 y 10), repartidas entre catálogo de Restaurante, catálogo de Spa y disponibilidad de Habitaciones. Todas las 180 respuestas fueron 200. p95: 3.47, 10.54 y 17.99 ms; p99: 4.55, 14.59 y 25.36 ms. Equipo: Windows, i7-13620H, 16 procesadores lógicos, 16 GiB, Node 24.21, Docker y PostgreSQL 17. Es una muestra corta en loopback, sin TLS ni tráfico externo; no acredita carga sostenida, escrituras masivas ni escalabilidad comercial.

Reproducción: `pnpm evidence:operacion`, después de iniciar Compose y preparar el personal. El comando detiene temporalmente dos APIs y las vuelve a iniciar en un `finally`; no elimina volúmenes. CI ejecuta la recuperación sin publicar secretos ni modificar el repositorio.

[Resumen de Newman](evidencia-postman-final.json). [Políticas y límites de la validación del portal](operacion-y-portal.md). Las pruebas DOM validan lógica; la comprobación visual en Brave quedó interrumpida por la herramienta al no identificar con seguridad su URL.

La ejecución anterior de la primera integración de seis servicios aprobó 94 pruebas, 30 peticiones y 49 aserciones; es histórica y queda trazada en PR 3. El resultado completo de calidad y CI de la revisión actual se registra en su PR, sin mezclar cifras de revisiones diferentes.

GitHub Actions de la revisión funcional: [47755465917](https://github.com/AndyFer17/Proyecto-HOTEL-RESORT/actions/runs/47755465917), SUCCESS en 8ac05d0. La comprobación de DNS dinámico posterior recreó Restaurante conservando el contenedor Gateway y verificó respuesta correcta. El PR 4 conserva los checks de la revisión final.
