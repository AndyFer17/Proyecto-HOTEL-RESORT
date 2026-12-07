# Guía para comprobar el flujo del hotel

Primero Postman, después el portal local. Versión de cierre de cuenta 2.1, 7 de diciembre de 2026.

La prueba termina correctamente cuando existen una estadía confirmada, cuatro cargos efectivos, un turno adicional cancelado sin cargo, un pago simulado aprobado y saldo cero. Antes de pagar, cada turno debe estar atendido o cancelado. La aplicación impide cerrar una cuenta con turnos pendientes.

Esta guía usa datos ficticios. Los pagos y los avisos son simulados: no se mueve dinero ni se envían mensajes reales. Las contraseñas del personal están en el archivo local privado, no en esta guía ni en GitHub.

## 1. Preparar la demostración

Abre Docker Desktop y espera a que el motor esté iniciado. Los programas que usarás son Postman, un navegador y, para explicar el código, VS Code. La aplicación está en http://127.0.0.1:8080.

La carpeta del proyecto en esta laptop es `C:\Users\andyf\Documents\ChatGPT\servicios integrados`. La carpeta del escritorio con los archivos para importar es `C:\Users\andyf\Desktop\Hotel Resort - Postman`.

Si el sistema no está iniciado, ejecuta estos comandos en una terminal situada en la carpeta del proyecto:

```sh
pnpm install --frozen-lockfile
pnpm setup:dev
docker compose up -d --build --wait --wait-timeout 180
pnpm personal:demo
pnpm postman:prepare
docker compose ps
```

Debes ver seis APIs, seis bases PostgreSQL y el Gateway en ejecución y con estado healthy. Los contenedores con nombre terminado en migrate finalizan después de aplicar las migraciones; que estén detenidos con salida 0 es correcto. No borres volúmenes ni uses setup con --force para actualizar esta demostración.

Los puertos de las APIs son 3001–3006. Los de PostgreSQL son 5433–5438. Para las pruebas utiliza el Gateway en 8080; no debes conectarte desde Postman a un puerto de PostgreSQL.

### Qué significa cada estado

| Lo que observas          | Qué significa                                 | Efecto en la cuenta                                |
| ------------------------ | --------------------------------------------- | -------------------------------------------------- |
| Estadía CONFIRMADA       | Habitación reservada con cargo pendiente      | Incluye alojamiento; todavía puede faltar el pago  |
| Turno CONFIRMADA         | Cupo reservado en Restaurante o Spa           | Solo estimación; falta atención o cancelación      |
| Turno CONSUMIDA          | Personal registró productos o atención        | Existe un cargo efectivo                           |
| Turno CANCELADA          | Se liberó un turno sin atender                | No genera cargo                                    |
| Turno FALLIDA            | No se pudo confirmar la solicitud             | No genera un cargo nuevo; se conserva el historial |
| Cierre TURNOS_PENDIENTES | Quedan turnos sin resolver                    | No se permite pagar                                |
| Cierre LISTA_PARA_PAGAR  | No quedan turnos ni coordinaciones pendientes | Se permite el pago por el saldo calculado          |
| Cuenta PAGADA            | Pago aprobado y saldo liquidado               | No admite nuevos cargos ni reapertura automática   |

Un cargo es lo que debes. Un pago liquida esa deuda. Reservar una mesa no declara qué alimentos se consumieron: por eso su estimación se muestra separada del saldo.

## 2. Postman: importar y ejecutar

### Importar los archivos correctos

1. Abre Postman y pulsa Import. Selecciona `Resort-Entregable-4.postman_collection.json` de la carpeta del escritorio. La copia del repositorio está en `postman`.
2. Comprueba que la colección se llame **Hotel Resort - Cierre de cuenta - Seis servicios** y tenga 51 peticiones numeradas. La colección antigua de cuatro servicios corresponde a otra entrega.
3. Importa `Hotel-Resort-Local-PRIVADO.postman_environment.json` del escritorio. Su equivalente preparado por el proyecto es `.local/Hotel-Resort-Local.postman_environment.json`.
4. En el selector superior derecho, elige **Bahía Azul, LOCAL PRIVADO, no compartir**. En Postman el nombre puede mostrarse con puntos separadores. No lo dejes en No Environment.
5. La variable baseUrl debe ser `http://127.0.0.1:8080`. El entorno proporciona las credenciales de ADMIN, RESTAURANTE y SPA. No copies esos valores a la colección pública.

### Primera ejecución completa

1. Selecciona la colección nueva y pulsa Run.
2. Elige Functional, Local, una iteración y las 51 peticiones seleccionadas en orden.
3. Conserva las respuestas de la sesión y los valores de las variables para poder revisarlos después. Pulsa Start run.
4. Revisa que todas las aserciones estén aprobadas y que Failed y Errors sean cero. Puede ejecutarse alguna solicitud más de 51 porque hay consultas de espera.

La petición 01 genera correo ficticio, fechas futuras y claves nuevas. Los scripts guardan identificadores y JWT a medida que avanzas. Para una prueba manual completa, empieza por 01 y pulsa Send en cada petición, respetando el orden. No ejecutes otra vez 01 a mitad del recorrido: estarías cambiando sus datos.

Para repetir una operación y demostrar idempotencia, usa la petición de repetición preparada. Una repetición conserva la clave y el cuerpo. Una nueva intención utiliza una clave diferente.

### Orden de las 51 peticiones

| Peticiones | Acción                                                    | Qué debes comprobar                                                                                     |
| ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 01         | Consultar Gateway                                         | HTTP 200. Comprueba el punto de entrada; no demuestra por sí solo que todas las bases estén disponibles |
| 02–04      | Registrar huésped, iniciar sesión y consultar su perfil   | 201, 200 y 200. Se guarda el JWT del huésped sin intervención manual                                    |
| 05–08      | Disponibilidad, reserva, repetición y consulta            | Estadía CONFIRMADA con cargo de alojamiento; repetir conserva reservaId                                 |
| 09–12      | Reservar restaurante y repetir                            | Turno CONFIRMADA, cargoId null. Aún no se cobra el menú                                                 |
| 13–16      | Reservar masaje y repetir                                 | Turno CONFIRMADA, cargoId null                                                                          |
| 17–20      | Reservar kayak y repetir                                  | Turno CONFIRMADA, cargoId null                                                                          |
| 21         | Consultar cuenta antes de atender                         | Un cargo de alojamiento; cierre con tres pendientes y puedePagar false                                  |
| 22         | Intentar pagar demasiado pronto                           | HTTP 409, TURNOS_PENDIENTES. Es un rechazo esperado y una prueba correcta                               |
| 23–25      | Login de RESTAURANTE, dos menús y repetición del consumo  | CONSUMIDA y cargo de S/ 170.00; repetir conserva un único cargo                                         |
| 26         | Intentar registrar consumo con token del huésped          | HTTP 403. El huésped no puede declarar atenciones del personal                                          |
| 27–29      | Login de SPA y atención de masaje y kayak                 | Ambos turnos CONSUMIDA, con sus cargos                                                                  |
| 30–31      | Login de ADMIN y monitoreo                                | Seis servicios disponibles; se conserva aparte el token del huésped                                     |
| 32         | Consultar cuenta consolidada                              | Cuatro cargos efectivos, suma exacta y cuenta lista para pagar                                          |
| 33–34      | Reservar otra mesa que no se utilizará                    | Turno adicional confirmado sin cargo                                                                    |
| 35–36      | Consultar cuenta e intentar pagar con ese turno pendiente | El saldo no aumenta; el pago vuelve a rechazarse con 409                                                |
| 37–39      | Cancelar ese turno, esperar y repetir la cancelación      | CANCELADA, sin cargo ni efecto duplicado                                                                |
| 40         | Consultar nuevamente la cuenta                            | Cero pendientes, cuatro cargos, mismo saldo y puedePagar true                                           |
| 41–42      | Simular rechazo y consultar saldo                         | Se crea intento RECHAZADO, pero la deuda no disminuye                                                   |
| 43–45      | Aprobar, repetir el pago y consultar la cuenta            | APROBADO, mismo pagoId al repetir, saldo 0.00 y cierre PAGADA                                           |
| 46         | Esperar aviso simulado                                    | ENVIADA dentro del simulador persistente                                                                |
| 47–49      | Cancelación pagada, ausencia de JWT y ruta interna        | Rechazos esperados 409, 401 y 404                                                                       |
| 50–51      | Intentar nuevo turno después de pagar y revisar cuenta    | 409 CUENTA_PAGADA; saldo cero, sin cargos nuevos ni pendientes                                          |

### Datos que se envían en los pasos principales

Los siguientes cuerpos ya están preparados en la colección. En Body se utiliza raw y JSON. Mantén las llaves dobles: Postman sustituye las variables con los resultados de tus peticiones anteriores.

Para crear la estadía se usa POST `{{baseUrl}}/api/v1/reservas`, Authorization de tipo Bearer Token con `{{accessToken}}`, y cabecera Idempotency-Key con `{{reservaKey}}`:

```json
{
  "habitacionId": "{{habitacionId}}",
  "desde": "{{desde}}",
  "hasta": "{{hasta}}",
  "personas": 2
}
```

El huésped no se envía en el cuerpo: el servidor lo obtiene del JWT. Tampoco se envía el precio de la habitación; lo calcula Habitaciones.

En la atención del restaurante se usa POST `{{baseUrl}}/api/v1/restaurante/personal/reservas/{{restId}}/consumo`, Bearer Token `{{restauranteToken}}` e Idempotency-Key `{{restConsumoKey}}`:

```json
{
  "items": [
    {
      "productoId": "44444444-4444-4444-8444-444444444401",
      "cantidad": 2
    }
  ]
}
```

Esto registra dos menús. El precio lo obtiene el servidor de su catálogo: S/ 85.00 por menú y S/ 170.00 de consumo. El huésped no puede reemplazar ese precio desde el navegador.

Para masaje y kayak se usa POST `{{baseUrl}}/api/v1/spa-actividades/personal/reservas/{{spaId}}/consumo` y el equivalente con `{{kayakId}}`, con token `{{spaToken}}`. El cuerpo es `{}` y la clave es la preparada para cada atención. Spa toma la tarifa de su turno reservado.

Para aprobar el pago se usa POST `{{baseUrl}}/api/v1/pagos`, token del huésped `{{accessToken}}` e Idempotency-Key `{{pagoKey}}`:

```json
{
  "reservaId": "{{reservaId}}",
  "monto": "{{saldo}}",
  "metodo": "SIMULADO",
  "tokenPago": "tok_aprobado"
}
```

Para la prueba de rechazo se utiliza tok_rechazado y rechazoKey. Un rechazo simulado puede devolver HTTP 201 porque creó el registro del intento; lee estado para distinguir RECHAZADO de APROBADO. No confundas ese rechazo con 409 TURNOS_PENDIENTES: en ese caso el pago ni siquiera puede iniciarse.

### Cuánto debe sumar la cuenta

La colección atiende a dos personas y registra dos menús, masaje para dos y kayak para dos. Sus adicionales efectivos son S/ 170.00 + S/ 240.00 + S/ 150.00 = S/ 560.00. El turno de prueba que luego cancelas no agrega los S/ 85.00 de su estimación.

| Concepto                                     | Importe del ejemplo |
| -------------------------------------------- | ------------------- |
| Habitación estándar, dos noches de S/ 280.00 | S/ 560.00           |
| Dos menús de S/ 85.00                        | S/ 170.00           |
| Masaje, dos personas de S/ 120.00            | S/ 240.00           |
| Kayak, dos personas de S/ 75.00              | S/ 150.00           |
| Turno adicional cancelado sin atención       | S/ 0.00             |
| Total efectivo del ejemplo                   | S/ 1120.00          |

La colección elige una habitación disponible. Si obtiene otra categoría, cambia el alojamiento y el total. La referencia correcta es total en la reserva más los tres consumos efectivos, no una cifra escrita a mano. Para Suite Vista al Mar por dos noches, el alojamiento es S/ 1320.00 y el total equivalente es S/ 1880.00.

## 3. Portal local: preparar huésped y personal

Realiza este recorrido después de probar Postman. Usa una nueva estadía para demostrar el flujo desde el comienzo. No hace falta eliminar ninguna cuenta o reserva anterior.

1. Abre http://127.0.0.1:8080 en dos pestañas. Usa una para el huésped y otra para ADMIN. Cada pestaña conserva su JWT en memoria y puede mantener un rol distinto.
2. En la pestaña del huésped pulsa Registrarme. Escribe un nombre ficticio, un correo nuevo de demostración y una contraseña de al menos 12 caracteres. Conserva estos datos para tu exposición.
3. Inicia sesión con el huésped. No se elige un rol al registrarse: el registro público siempre crea un huésped.
4. En la segunda pestaña inicia sesión con ADMIN. Copia el correo y la contraseña desde `PASOS-Y-ACCESOS-LOCALES-PRIVADO.txt` del escritorio. ADMIN puede abrir Restaurante, Spa y actividades, Recepción, Personal y Monitoreo. No publiques ese archivo en la presentación.

Si prefieres mostrar la separación de empleados, usa una pestaña para RESTAURANTE y otra para SPA, con los accesos del mismo archivo privado. El resultado de los cargos es el mismo; cambia quién queda registrado como actor de la atención.

### Reservar habitación y turnos como huésped

1. Abre Habitaciones. Elige llegada y salida futuras de dos noches y dos personas. Pulsa Consultar disponibilidad.
2. Escoge una habitación disponible y pulsa Reservar habitación. En Mi estadía debe aparecer CONFIRMADA y cuenta abierta. Anota llegada, salida y el identificador de la reserva.
3. Abre Restaurante y bienestar. Selecciona la estadía recién creada, no otra que ya esté pagada. Las cuentas pagadas ya no se ofrecen para nuevos turnos.
4. En Restaurante elige la experiencia de menú y mesa, la fecha de llegada, 12:00 y dos personas. Pulsa Reservar turno.
5. En Spa y actividades elige Masaje relajante, la misma fecha, 10:00 y dos personas. Reserva. Después elige Actividad kayak, 14:00 y dos personas, y reserva.
6. Regresa a Mi estadía y pulsa Ver cuenta. Debes ver alojamiento y los tres turnos por resolver, con sus estimaciones separadas. El pago estará bloqueado y se explicará qué falta.

La fecha de los turnos debe estar dentro de la estadía. La salida queda excluida: si te alojas del 15 al 17, puedes reservar atención el 15 o el 16. Para una reserva nueva no se permiten fechas pasadas. Los horarios disponibles dependen de cada experiencia; consulta cupos si no puedes confirmar uno.

## 4. Portal local: registrar, cancelar y pagar

### Registrar el restaurante como personal

1. En la pestaña de ADMIN abre Restaurante.
2. En Fecha de atención selecciona la fecha del turno del huésped. Pulsa Consultar turnos.
3. Identifica el turno por la estadía anotada y el horario 12:00. La pantalla muestra ambos identificadores para no confundir huéspedes.
4. En Menú resort coloca cantidad 2. Deja bebida y postre en 0 para reproducir el ejemplo de esta guía.
5. Pulsa Registrar consumo. Vuelve a Consultar turnos y verifica CONSUMIDA y el detalle de S/ 170.00.

Registrar consumo declara que se realizó la atención. El prototipo no verifica físicamente la entrega del alimento. No uses este botón para simular que se atendió algo que en tu recorrido decidiste cancelar.

### Registrar masaje y kayak como personal

1. En la misma pestaña ADMIN abre Spa y actividades.
2. Selecciona la fecha de atención del huésped y pulsa Consultar turnos.
3. Identifica sus turnos de masaje y kayak por estadía y horarios.
4. Pulsa Registrar atención en cada turno. Consulta de nuevo para verificar que ambos queden CONSUMIDA.

La tarifa del masaje para dos es S/ 240.00 y la del kayak para dos es S/ 150.00. No escribes precios en el formulario: la API utiliza la tarifa reservada.

### Comprobar el saldo y cancelar un turno no utilizado

1. En la pestaña del huésped vuelve a Mi estadía y pulsa Ver cuenta o Actualizar cuenta. Deben aparecer cuatro cargos y Cuenta lista para pagar.
2. Antes de pagar, reserva como huésped otra mesa a las 14:00 para una persona, en la fecha de la estadía. Es el turno que vas a cancelar, no una atención realizada.
3. Consulta la cuenta otra vez. El saldo debe ser el mismo, con un turno por resolver y sin botón para aprobar el pago.
4. En esa cuenta pulsa Cancelar turno sin atender sobre el turno adicional. También puedes cancelarlo desde Mis turnos en Restaurante y bienestar.
5. Actualiza la cuenta. El turno debe quedar CANCELADA; siguen cuatro cargos, el saldo no aumentó y se habilita el cierre.

Una cancelación que siga en recuperación puede responder 202. Espera y actualiza: no la presentes como terminada hasta ver CANCELADA y cero pendientes.

### Simular el pago final

1. En la cuenta lista para pagar pulsa Simular rechazo. Debe indicarse RECHAZADO y conservarse todo el saldo.
2. Revisa el total y pulsa Pagar y cerrar cuenta (simulado). La aplicación vuelve a consultar la cuenta antes de enviarlo; si cambió, te pide revisar los importes y no paga automáticamente un valor diferente.
3. Debe mostrarse APROBADO, saldo S/ 0.00 y Cuenta pagada y cerrada. La confirmación del alojamiento puede seguir siendo CONFIRMADA: eso no significa que falte el pago.
4. Regresa a Restaurante y bienestar. La estadía pagada no debe aparecer disponible para reservar nuevos turnos. Sus consumos se mantienen como historial.
5. Como ADMIN abre Monitoreo y comprueba seis servicios disponibles.

### Resolver los turnos antiguos de una cuenta ya pagada

La corrección no altera pagos ni cargos anteriores. Si una cuenta antigua muestra un turno CONFIRMADA que nunca se atendió, el huésped puede usar Cancelar turno sin atender desde su cuenta. En la pantalla del personal, una cuenta PAGADA ofrece Liberar turno sin atender en lugar de Registrar consumo.

Después de liberar el turno, comprueba CANCELADA y el mismo total, pagado y saldo. No se debe crear un cargo ni un reembolso. Una atención ya CONSUMIDA no se cancela por esta opción y la estadía pagada tampoco se reabre.

## 5. Errores esperados y cómo continuar

| Resultado                                  | Interpretación                                                    | Acción                                                                             |
| ------------------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 409 TURNOS_PENDIENTES                      | Intentaste pagar antes de resolver atenciones                     | Registrar lo atendido o cancelar lo no utilizado; consultar la cuenta y reintentar |
| 409 CUENTA_PAGADA                          | Intentaste agregar consumo o turno a una cuenta cerrada           | No reabrir el pago; liberar únicamente turnos sin atender o usar una nueva estadía |
| 202                                        | Operación guardada que aún se está completando                    | Conservar clave y cuerpo, esperar y consultar hasta el estado final                |
| 503 al cerrar                              | No se pudo verificar Restaurante, Spa o una dependencia necesaria | Comprobar Docker, restablecer la dependencia y reintentar; no asumir que se cobró  |
| 401                                        | No hay JWT válido o venció la sesión                              | Volver a iniciar sesión con el rol del paso                                        |
| 403                                        | Cuenta o recurso ajeno, o rol sin permiso                         | Usar al huésped propietario o al personal autorizado                               |
| 409 SIN_CUPO                               | Horario completo                                                  | Consultar disponibilidad y elegir otra fecha u hora válida                         |
| 422 FECHA_FUERA_ESTADIA                    | Fecha fuera de la estadía o reserva nueva en el pasado            | Usar fecha desde llegada hasta el día anterior a salida                            |
| 409 al registrar un correo                 | El huésped ya está registrado                                     | Iniciar sesión con ese huésped o usar otro correo ficticio para la prueba          |
| Fallos de conexión en todas las peticiones | Gateway o Docker no inició, o baseUrl incorrecta                  | Verificar http://127.0.0.1:8080 y docker compose ps                                |

Si pierdes la respuesta de una mutación, repite la misma solicitud con su misma clave. Si solo debes consultar qué pasó, utiliza GET. No borres registros, no elimines volúmenes y no cambies claves al azar para ocultar un error.

## 6. Evidencia y lista final de comprobación

La revisión del cierre aprobó 125 pruebas automatizadas, con cero fallidas y cero omitidas; también ESLint, formato y los seis OpenAPI. La auditoría de dependencias de producción no encontró vulnerabilidades conocidas. La colección definió 51 peticiones y ejecutó 52 solicitudes por una espera repetida, con 96 aserciones y cero fallos. Estas cifras corresponden a esa ejecución; una nueva corrida puede repetir más consultas de espera.

Los archivos de evidencia son `docs/evidencia-cierre-postman.json` y `docs/evidencia-operacion.json`. Contienen resultados sanitizados, sin contraseñas ni JWT. Las suites y la colección prueban escenarios concretos; no demuestran ausencia total de defectos ni capacidad comercial.

Para volver a comprobar desde terminal:

```sh
pnpm check
pnpm audit --prod --audit-level=high
pnpm smoke:final
```

La prueba operativa `pnpm evidence:operacion` comprueba recuperación deteniendo y reiniciando temporalmente APIs, y conserva los volúmenes. No la ejecutes a mitad de la demostración manual. Su medición de 180 lecturas locales no acredita miles de usuarios ni carga sostenida.

| Punto final                | Debe quedar así                                                   |
| -------------------------- | ----------------------------------------------------------------- |
| Identidad                  | El huésped solo ve sus recursos; el personal actúa con rol propio |
| Reserva                    | Habitación confirmada con precio calculado por el servidor        |
| Turnos reservados          | Estimaciones separadas del saldo; no cobro anticipado             |
| Intento de pago temprano   | Bloqueado, sin reducir el saldo                                   |
| Atenciones                 | Restaurante, masaje y kayak CONSUMIDA con cargos únicos           |
| Turno no utilizado         | CANCELADA y sin cargo                                             |
| Cuenta antes de pagar      | Cuatro cargos, cero pendientes, lista para pagar                  |
| Pago rechazado             | Conserva el saldo                                                 |
| Pago aprobado y repetido   | Un pago, saldo cero, cuenta cerrada                               |
| Nuevos cargos tras el pago | Rechazados; el historial permanece                                |
| Operación y seguridad      | Seis servicios disponibles y rutas internas protegidas            |

### Palabras para explicarlo durante la exposición

“Primero reservo la habitación y separo los cupos adicionales. En este momento solo debo el alojamiento; los precios de los turnos son estimaciones. El sistema me impide pagar mientras falte resolverlos. El personal registra lo que realmente se atendió, y lo que no se utilizó se cancela. Ahora la cuenta reúne los cargos efectivos. Un rechazo de pago conserva la deuda; un pago aprobado la liquida y cierra la cuenta. Repetir una operación con su misma clave conserva el resultado sin crear otro cargo ni otro pago.”

“Cada dominio guarda sus propios datos. Pagos consulta a Restaurante y Spa por HTTP antes de cerrar, utilizando el mismo bloqueo que protege las operaciones de cuenta. Si una dependencia no está disponible, se impide pagar hasta verificarla. La pantalla explica el estado, y el servidor vuelve a aplicar las reglas aunque alguien use Postman directamente.”

## 7. Archivos del cambio para mostrar en VS Code

| Archivo                                                     | Qué explicar                                                                  |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| services/pagos-notificaciones/src/checkout.js               | Consulta ambos dominios, valida contratos y calcula si se puede cerrar        |
| services/pagos-notificaciones/src/app.js                    | Propiedad de la cuenta, respuestas de cierre y validación antes del pago      |
| services/pagos-notificaciones/src/repository.js             | Lock compartido, transacciones, saldos e idempotencia                         |
| services/shared/additional.js                               | Turnos, atenciones, cancelaciones durables y resumen del propio dominio       |
| web/app.js                                                  | Separación de estimaciones y cargos, mensajes, actualización y vistas por rol |
| postman/Resort-Entregable-4.postman_collection.json         | Secuencia reproducible de 51 peticiones con aserciones                        |
| test/final/checkout.test.js y test/integration/flow.test.js | Contratos inválidos y flujo entre seis APIs                                   |
| docs/decisiones.md, ADR 012                                 | Regla elegida: atender o cancelar antes de pagar                              |
