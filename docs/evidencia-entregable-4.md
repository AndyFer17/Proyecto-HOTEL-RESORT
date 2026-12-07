# Evidencia de la entrega final

Fecha de revisión: 6 de diciembre de 2026 (America/Bogota).

| Comprobación                         | Resultado observado                                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| pnpm install --frozen-lockfile       | Correcto, sin cambiar dependencias                                                                                    |
| pnpm check                           | ESLint, Prettier, seis OpenAPI y 94 pruebas aprobadas, 0 fallidas, 0 omitidas                                         |
| pnpm audit --prod --audit-level=high | Sin vulnerabilidades conocidas en esta ejecución                                                                      |
| docker compose config --quiet        | Configuración válida                                                                                                  |
| docker compose up --build --wait     | Seis PostgreSQL 17, seis APIs y Nginx saludables                                                                      |
| pnpm smoke                           | Flujo anterior de cuatro dominios aprobado sobre Docker                                                               |
| pnpm smoke:final                     | Seis APIs, restaurante, masaje, kayak, cuatro cargos, pago rechazado/aprobado, aviso y rechazos controlados aprobados |

La suite focalizada de Restaurante y Spa/Actividades usa JWT real, SQL y HTTP, con dependencias simuladas para inducir pérdida de respuesta y fallos. El smoke final usa las seis APIs reales por Gateway, procesos Docker y PostgreSQL. No se suman peticiones, aserciones y pruebas como si fueran la misma métrica.

Desglose de pruebas: Clientes 16, Habitaciones 20, Reservas 14, Pagos/Notificaciones 20, adicionales 14 (7 por dominio), integración/seguridad 10. Total 94.

La evidencia SQL agregada no contiene identidades ni credenciales. La ejecución [47747584825 de GitHub Actions](https://github.com/AndyFer17/Proyecto-HOTEL-RESORT/actions/runs/47747584825) concluyó success para el commit 2c20171, con seis PostgreSQL por TCP y ambos smoke. Los resultados locales se observaron directamente. La comparación antes/después de reiniciar Restaurante y Spa conservó todos los agregados; véase evidencia-datos-final.json.

## Ejecución de la colección final

Newman ejecutó Resort-Entregable-4.postman_collection.json: 30 peticiones, 49 aserciones, cero fallos y cero pendientes. El resumen sanitizado está en evidencia-postman-final.json. El reporte crudo queda fuera de Git porque contiene variables de autenticación. No se incorporó Newman a las dependencias de producción.
