const $ = (s) => document.querySelector(s),
  content = $('#content');
let session = null,
  view = 'acceso',
  stays = [];
const money = (v) => `S/ ${v}`,
  today = () => new Date().toISOString().slice(0, 10);
const serviceName = (v) =>
  v === 'restaurante' ? 'Restaurante' : 'Spa y actividades';
const errorHelp = {
  CUENTA_PAGADA:
    'Esta cuenta ya está pagada. No admite más consumos; puedes liberar sus turnos sin atender sin modificar el pago.',
  TURNOS_PENDIENTES:
    'Antes de pagar, solicita al personal registrar las atenciones realizadas o cancela los turnos que no utilizarás. Después actualiza la cuenta.',
  CUENTA_EN_OPERACION:
    'Se está completando una operación de esta cuenta. Espera unos segundos y actualiza; no crees otra solicitud.',
  FECHA_FUERA_ESTADIA:
    'El turno debe estar entre la llegada y el día anterior a la salida. Una reserva nueva no admite fechas pasadas.',
  SIN_CUPO:
    'Ese horario ya no tiene cupos. Consulta disponibilidad y elige otro horario.',
};
function element(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') e.className = value;
    else if (key.startsWith('on')) e.addEventListener(key.slice(2), value);
    else if (key === 'text') e.textContent = value;
    else if (key === 'value') e.value = value;
    else e.setAttribute(key, value);
  }
  for (const c of children.flat()) {
    if (c !== null && c !== undefined)
      e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}
function message(text, error = false) {
  $('#message').textContent = text;
  $('#message').className = error ? 'error' : '';
}
async function guarded(fn, button) {
  if (button) button.disabled = true;
  try {
    await fn();
  } catch (e) {
    message(e.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}
function button(text, fn, cls = '') {
  const b = element('button', { type: 'button', class: cls }, text);
  b.addEventListener('click', () => guarded(fn, b));
  return b;
}
const panel = (title, ...nodes) =>
  element('section', { class: 'panel' }, element('h2', {}, title), ...nodes);
function field(label, name, type = 'text', value = '', required = true) {
  const input = element('input', {
    name,
    type,
    ...(required ? { required: '' } : {}),
    ...(type === 'number' ? { min: 1, max: 12 } : {}),
    ...(type === 'date' ? { min: today() } : {}),
    ...(type === 'password' ? { minlength: 12, maxlength: 128 } : {}),
    ...(type === 'email' ? { autocomplete: 'username' } : {}),
  });
  input.value = value;
  return element('label', {}, label, input);
}
function select(label, name, items) {
  return element(
    'label',
    {},
    label,
    element(
      'select',
      { name, required: '' },
      ...items.map(([value, text]) => element('option', { value }, text)),
    ),
  );
}
function form(fields, title, fn) {
  const f = element('form', {}, ...fields),
    submit = element('button', { type: 'submit' }, title);
  f.append(submit);
  f.addEventListener('submit', (event) => {
    event.preventDefault();
    guarded(() => fn(Object.fromEntries(new FormData(f)), f), submit);
  });
  return f;
}
async function api(path, { method = 'GET', body, key } = {}) {
  const response = await fetch(path, {
    method,
    headers: {
      Accept: 'application/json',
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20000),
  }).catch(() => {
    throw new Error(
      'No se recibió respuesta. Reintenta la misma operación; se conservará su clave para evitar duplicados.',
    );
  });
  if (
    response.status !== 204 &&
    !response.headers.get('content-type')?.includes('application/json')
  )
    throw new Error(
      'El servicio no está disponible (HTTP ' +
        response.status +
        '). Reintenta la misma solicitud.',
    );
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) {
    if (response.status === 401) {
      session = null;
      navigation();
    }
    throw Object.assign(
      new Error(
        `${errorHelp[data.codigo] ?? data.mensaje ?? 'No se pudo completar la solicitud.'} (${response.status} · ${data.codigo ?? 'ERROR'})`,
      ),
      { codigo: data.codigo, status: response.status },
    );
  }
  return { data, status: response.status };
}
async function mutate(path, body, method = 'POST') {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(
      JSON.stringify({ path, body, method, sub: session?.sub }),
    ),
  );
  const signature = Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join(''),
    storage = 'bahia-operacion-' + signature;
  const key = sessionStorage.getItem(storage) ?? crypto.randomUUID();
  sessionStorage.setItem(storage, key);
  const result = await api(path, { method, body, key });
  if (result.status !== 202) sessionStorage.removeItem(storage);
  message(
    result.status === 202
      ? 'Operación guardada y en recuperación. Actualiza la lista en unos segundos; conserva la misma solicitud si debes reintentar.'
      : 'Operación completada.',
  );
  return result.data;
}
function navigation() {
  $('#identity').replaceChildren(
    ...(session
      ? [
          element('span', {}, session.rol),
          button(
            'Salir',
            () => {
              session = null;
              stays = [];
              view = 'acceso';
              navigation();
              render();
              message('Sesión cerrada.');
            },
            'secondary',
          ),
        ]
      : []),
  );
  const views = session
    ? session.rol === 'HUESPED'
      ? [
          ['estadia', 'Mi estadía'],
          ['habitaciones', 'Habitaciones'],
          ['adicionales', 'Restaurante y bienestar'],
        ]
      : session.rol === 'ADMIN'
        ? [
            ['recepcion', 'Recepción'],
            ['restaurante', 'Restaurante'],
            ['spa-actividades', 'Spa y actividades'],
            ['personal', 'Personal'],
            ['estado', 'Monitoreo'],
          ]
        : session.rol === 'RECEPCION'
          ? [['recepcion', 'Recepción']]
          : [
              [
                session.rol === 'SPA' ? 'spa-actividades' : 'restaurante',
                session.rol === 'SPA' ? 'Spa y actividades' : 'Restaurante',
              ],
            ]
    : [
        ['acceso', 'Acceder'],
        ['registro', 'Registrarme'],
      ];
  if (!views.some(([v]) => v === view)) view = views[0][0];
  $('#nav').replaceChildren(
    ...views.map(([v, label]) =>
      button(
        label,
        async () => {
          view = v;
          navigation();
          await render();
        },
        v === view ? 'active' : '',
      ),
    ),
  );
}
async function render() {
  content.replaceChildren(element('p', { class: 'subtle' }, 'Cargando…'));
  try {
    const result = await {
      acceso: login,
      registro: register,
      habitaciones: rooms,
      estadia: myStays,
      adicionales: extras,
      recepcion: reception,
      restaurante: () => staffTurns('restaurante'),
      'spa-actividades': () => staffTurns('spa-actividades'),
      personal: staff,
      estado: monitor,
    }[view]();
    content.replaceChildren(result);
  } catch (e) {
    content.replaceChildren(
      element(
        'div',
        { class: 'empty' },
        'No se pudo cargar esta sección.',
        button('Reintentar', render),
      ),
    );
    message(e.message, true);
  }
}
function login() {
  return element(
    'div',
    { class: 'grid' },
    panel(
      'Bienvenido a Bahía Azul',
      element(
        'p',
        {},
        'Ingresa como huésped o miembro del personal. Tu sesión permanece únicamente en la memoria de esta página.',
      ),
      form(
        [
          field('Correo electrónico', 'email', 'email'),
          field('Contraseña', 'password', 'password'),
        ],
        'Iniciar sesión',
        async (data) => {
          const { data: r } = await api('/api/v1/auth/login', {
            method: 'POST',
            body: data,
          });
          const p = JSON.parse(
            new TextDecoder().decode(
              Uint8Array.from(
                atob(
                  r.accessToken
                    .split('.')[1]
                    .replace(/-/g, '+')
                    .replace(/_/g, '/'),
                ),
                (c) => c.charCodeAt(0),
              ),
            ),
          );
          session = { token: r.accessToken, sub: p.sub, rol: p.rol };
          view = p.rol === 'HUESPED' ? 'estadia' : 'recepcion';
          navigation();
          await render();
          message('Sesión iniciada.');
        },
      ),
    ),
    panel(
      'Una experiencia, seis servicios',
      element(
        'p',
        {},
        'Habitaciones y reservas administran tu estadía. Restaurante y Spa gestionan los turnos. El personal registra lo atendido y Pagos reúne los cargos en una sola cuenta.',
      ),
      element('p', {}, 'Reserva sin anticipo. Cobro simulado al finalizar.'),
    ),
  );
}
function register() {
  return panel(
    'Crea tu cuenta de huésped',
    form(
      [
        field('Nombre completo', 'nombre'),
        field('Correo electrónico', 'email', 'email'),
        field('Contraseña · mínimo 12 caracteres', 'password', 'password'),
      ],
      'Crear cuenta',
      async (data) => {
        await api('/api/v1/clientes', { method: 'POST', body: data });
        view = 'acceso';
        navigation();
        await render();
        message('Cuenta creada. Ya puedes iniciar sesión.');
      },
    ),
  );
}
function rooms() {
  const results = element('div', { class: 'grid' });
  return panel(
    'Encuentra tu habitación',
    element(
      'p',
      {},
      'La fecha de salida no ocupa esa noche. El precio final se calcula en el servidor.',
    ),
    form(
      [
        element(
          'div',
          { class: 'form-row' },
          field('Llegada', 'desde', 'date'),
          field('Salida', 'hasta', 'date'),
          field('Personas', 'personas', 'number', '2'),
        ),
      ],
      'Consultar disponibilidad',
      async (data) => {
        data.personas = Number(data.personas);
        const { data: r } = await api(
          '/api/v1/habitaciones/disponibilidad?' + new URLSearchParams(data),
        );
        results.replaceChildren(
          ...r.habitaciones.map((h) =>
            element(
              'article',
              { class: 'card' },
              element('span', { class: 'tag' }, h.tipo),
              element('h3', {}, `Habitación ${h.numero}`),
              element('p', {}, `Capacidad: ${h.capacidad} personas`),
              element('div', { class: 'price' }, money(h.tarifaNoche)),
              element('small', { class: 'subtle' }, 'por noche · PEN'),
              button('Reservar habitación', async () => {
                await mutate('/api/v1/reservas', {
                  ...data,
                  habitacionId: h.habitacionId,
                });
                view = 'estadia';
                navigation();
                await render();
              }),
            ),
          ),
        );
        if (!r.habitaciones.length)
          results.append(
            element(
              'div',
              { class: 'empty' },
              'No hay habitaciones para estas fechas.',
            ),
          );
      },
    ),
    element('br'),
    results,
  );
}
async function loadStays() {
  stays = (await api('/api/v1/reservas')).data.reservas;
  const active = stays.filter((r) => r.estado === 'CONFIRMADA');
  for (let i = 0; i < active.length; i += 8)
    await Promise.all(
      active.slice(i, i + 8).map(async (r) => {
        try {
          const { data } = await api(`/api/v1/cuentas/${r.reservaId}/estado`);
          r.estadoCuenta = data.estado ?? 'NO_VERIFICADA';
        } catch {
          r.estadoCuenta = 'NO_VERIFICADA';
        }
      }),
    );
  return stays;
}
async function myStays() {
  await loadStays();
  const list = element('div', { class: 'grid' });
  for (const r of stays) {
    const card = element(
      'article',
      { class: 'card' },
      element('span', { class: 'tag' }, r.estado),
      element('h3', {}, `${r.desde} → ${r.hasta}`),
      element(
        'p',
        {},
        `${r.personas} personas · ${money(r.total)} alojamiento`,
      ),
      element('p', { class: 'subtle' }, 'Reserva ' + r.reservaId),
      ...(r.estadoCuenta
        ? [
            element(
              'p',
              { class: 'subtle' },
              r.estadoCuenta === 'PAGADA'
                ? 'Cuenta pagada y cerrada. El alojamiento conserva su confirmación.'
                : r.estadoCuenta === 'ABIERTA'
                  ? 'Cuenta abierta. Registra o cancela los turnos antes del pago final.'
                  : 'No se pudo verificar la cuenta. Actualiza antes de realizar cambios.',
            ),
          ]
        : []),
    );
    card.append(button('Ver cuenta', () => showAccount(r, card), 'secondary'));
    if (r.estado === 'CONFIRMADA' && r.estadoCuenta === 'ABIERTA') {
      card.append(
        element(
          'div',
          { class: 'actions' },
          button(
            'Cambiar fechas',
            () => {
              const f = form(
                [
                  field('Nueva llegada', 'desde', 'date', r.desde),
                  field('Nueva salida', 'hasta', 'date', r.hasta),
                  field('Personas', 'personas', 'number', r.personas),
                ],
                'Guardar cambio',
                async (d) => {
                  d.personas = Number(d.personas);
                  await mutate('/api/v1/reservas/' + r.reservaId, d, 'PATCH');
                  await render();
                },
              );
              card.append(
                element(
                  'p',
                  { class: 'subtle' },
                  'Un cambio cancela los turnos adicionales sin atender. Los consumos registrados y cuentas pagadas impiden el cambio.',
                ),
                f,
              );
            },
            'secondary',
          ),
          button(
            'Cancelar estadía',
            async () => {
              if (
                !confirm(
                  '¿Cancelar la estadía y sus turnos sin atender? Esta acción libera la habitación.',
                )
              )
                return;
              await mutate(
                '/api/v1/reservas/' + r.reservaId,
                undefined,
                'DELETE',
              );
              await render();
            },
            'danger',
          ),
        ),
      );
    }
    list.append(card);
  }
  return element(
    'section',
    {},
    element(
      'div',
      { class: 'section-head' },
      element('h2', {}, 'Tus estadías'),
      button('Actualizar', render, 'secondary'),
    ),
    stays.length
      ? list
      : element(
          'div',
          { class: 'empty' },
          'Aún no tienes reservas. Busca una habitación para comenzar.',
        ),
  );
}
async function showAccount(r, card) {
  card.querySelector('.account')?.remove();
  const { data: a } = await api('/api/v1/cuentas/' + r.reservaId),
    box = element('div', { class: 'account' });
  box.append(
    element('hr'),
    element('h3', {}, 'Cuenta consolidada'),
    table(
      ['Concepto', 'Importe', 'Estado'],
      a.cargos.map((c) => [c.concepto, money(c.monto), c.estado]),
    ),
    element('p', { class: 'total' }, 'Saldo: ' + money(a.saldo)),
    element(
      'p',
      { class: 'subtle' },
      `Cargos: ${money(a.total)}. Pagado: ${money(a.pagado)}.`,
    ),
    button('Actualizar cuenta', () => showAccount(r, card), 'secondary'),
  );
  const close = a.cierre;
  if (close?.cantidadPendientes) {
    box.append(
      element('h3', {}, 'Turnos por resolver antes del cierre'),
      element(
        'p',
        {},
        close.estado === 'PAGADA'
          ? 'Esta cuenta fue pagada con la versión anterior. Puedes liberar los turnos sin atender; el pago y los cargos no cambiarán.'
          : 'Estos importes son estimaciones y no están incluidos en el saldo. El personal registra lo atendido; cancela únicamente lo que no se utilizó.',
      ),
    );
    for (const t of close.turnos) {
      const item = element(
        'div',
        { class: 'checkout-turn' },
        element(
          'p',
          {},
          `${serviceName(t.servicio)}: ${t.fecha}, ${t.hora}. ${t.estado}. Estimación sin cargo: ${money(t.totalEstimado)}.`,
        ),
      );
      if (t.estado === 'CONFIRMADA')
        item.append(
          button(
            'Cancelar turno sin atender',
            async () => {
              const result = await mutate(
                `/api/v1/${t.servicio}/reservas/${t.servicioReservaId}`,
                undefined,
                'DELETE',
              );
              await showAccount(r, card);
              if (result.operacionEstado === 'PENDIENTE')
                message(
                  'La cancelación sigue en curso. Actualiza la cuenta en unos segundos.',
                );
            },
            'secondary',
          ),
        );
      box.append(item);
    }
    if (close.cantidadPendientes > close.turnos.length)
      box.append(
        element(
          'p',
          {},
          `Hay ${close.cantidadPendientes} turnos por resolver. Actualiza después de completar los visibles.`,
        ),
      );
  }
  if (close?.estado === 'PAGADA')
    box.append(
      element(
        'p',
        { class: 'checkout-status' },
        'Cuenta pagada y cerrada. No se añadirán más cargos.',
      ),
    );
  else if (close?.estado === 'EN_OPERACION')
    box.append(
      element(
        'p',
        { class: 'checkout-status' },
        'Hay una operación en recuperación. Actualiza antes de cerrar la cuenta.',
      ),
    );
  else if (close?.cantidadPendientes)
    box.append(
      element(
        'p',
        { class: 'checkout-status' },
        'Pago bloqueado hasta atender o cancelar todos los turnos pendientes.',
      ),
    );
  if (close?.puedePagar === true)
    box.append(
      element(
        'p',
        { class: 'subtle' },
        'Cuenta lista para pagar: no quedan turnos por resolver. El pago aprobado cierra la cuenta. Pago académico simulado; no ingreses datos de tarjetas.',
      ),
      button('Simular rechazo', () => pay('tok_rechazado'), 'secondary'),
      button('Pagar y cerrar cuenta (simulado)', () => pay('tok_aprobado')),
    );
  card.append(box);
  async function pay(tokenPago) {
    const current = (await api('/api/v1/cuentas/' + r.reservaId)).data;
    if (!current.cierre?.puedePagar || current.saldo !== a.saldo) {
      await showAccount(r, card);
      message(
        'La cuenta cambió. Revisa los importes y los turnos antes de confirmar el pago.',
        true,
      );
      return;
    }
    const p = await mutate('/api/v1/pagos', {
      reservaId: r.reservaId,
      monto: a.saldo,
      metodo: 'SIMULADO',
      tokenPago,
    });
    if (p.estado === 'APROBADO') r.estadoCuenta = 'PAGADA';
    await render();
    const updatedCard = [...content.querySelectorAll('article.card')].find(
      (c) => c.textContent.includes(r.reservaId),
    );
    if (updatedCard) await showAccount(r, updatedCard);
    message(`Pago simulado ${p.estado}.`);
    if (p.notificacionId) {
      const n = await api('/api/v1/notificaciones/' + p.notificacionId);
      (updatedCard?.querySelector('.account') ?? box).append(
        element('p', { class: 'subtle' }, 'Aviso simulado: ' + n.data.estado),
      );
    }
  }
}
function table(head, rows) {
  return element(
    'div',
    { class: 'table-wrap' },
    element(
      'table',
      {},
      element(
        'thead',
        {},
        element('tr', {}, ...head.map((x) => element('th', {}, x))),
      ),
      element(
        'tbody',
        {},
        ...rows.map((row) =>
          element('tr', {}, ...row.map((x) => element('td', {}, x))),
        ),
      ),
    ),
  );
}
async function extras() {
  await loadStays();
  const active = stays.filter(
      (x) =>
        x.estado === 'CONFIRMADA' &&
        x.estadoCuenta === 'ABIERTA' &&
        x.hasta > today(),
    ),
    grid = element('div', { class: 'grid' });
  for (const service of ['restaurante', 'spa-actividades']) {
    const [{ data: catalog }, { data: bookings }] = await Promise.all([
      api(`/api/v1/${service}/catalogo`),
      api(`/api/v1/${service}/reservas`),
    ]);
    const card = panel(
      service === 'restaurante' ? 'Restaurante' : 'Spa y actividades',
      element(
        'p',
        {},
        'Reservar un turno no añade cargos. El personal registrará el consumo o la atención. El total mostrado es una estimación.',
      ),
    );
    if (active.length) {
      const times = element('div');
      card.append(
        form(
          [
            select(
              'Estadía',
              'reservaId',
              active.map((r) => [r.reservaId, `${r.desde} a ${r.hasta}`]),
            ),
            select(
              'Experiencia',
              'servicioId',
              catalog.servicios.map((i) => [
                i.servicioId,
                `${i.nombre} · ${money(i.precio)}/persona`,
              ]),
            ),
            field('Fecha', 'fecha', 'date', active[0].desde),
            select(
              'Hora',
              'hora',
              catalog.servicios[0].horarios.map((h) => [h, h]),
            ),
            field('Personas', 'personas', 'number', '1'),
          ],
          'Reservar turno',
          async (d) => {
            d.personas = Number(d.personas);
            await mutate(`/api/v1/${service}/reservas`, d);
            await render();
          },
        ),
        button(
          'Consultar cupos',
          async () => {
            const d = Object.fromEntries(
              new FormData(card.querySelector('form')),
            );
            const { data: r } = await api(
              `/api/v1/${service}/disponibilidad?` +
                new URLSearchParams({
                  servicioId: d.servicioId,
                  fecha: d.fecha,
                }),
            );
            times.replaceChildren(
              element(
                'p',
                { class: 'subtle' },
                r.turnos
                  .map((t) => `${t.hora}: ${t.disponibles} cupos`)
                  .join(' · '),
              ),
            );
          },
          'secondary',
        ),
        times,
      );
      const bookingForm = card.querySelector('form');
      function syncOptions() {
        const fields = bookingForm.elements;
        const item = catalog.servicios.find(
          (i) => i.servicioId === fields.servicioId.value,
        );
        const stay = active.find((r) => r.reservaId === fields.reservaId.value);
        const previous = fields.hora.value;
        fields.hora.replaceChildren(
          ...item.horarios.map((h) => element('option', { value: h }, h)),
        );
        if (item.horarios.includes(previous)) fields.hora.value = previous;
        fields.personas.max = Math.min(12, item.capacidad);
        fields.fecha.min = stay.desde > today() ? stay.desde : today();
        fields.fecha.max = new Date(Date.parse(stay.hasta) - 86400000)
          .toISOString()
          .slice(0, 10);
        if (
          fields.fecha.value < fields.fecha.min ||
          fields.fecha.value > fields.fecha.max
        )
          fields.fecha.value = fields.fecha.min;
        times.replaceChildren();
      }
      bookingForm.elements.servicioId.addEventListener('change', syncOptions);
      bookingForm.elements.reservaId.addEventListener('change', syncOptions);
      bookingForm.elements.fecha.addEventListener('change', () =>
        times.replaceChildren(),
      );
      syncOptions();
    } else
      card.append(
        element(
          'p',
          {},
          'Necesitas una estadía confirmada con cuenta abierta para reservar. Las cuentas pagadas ya están cerradas.',
        ),
      );
    card.append(element('h3', {}, 'Mis turnos'));
    for (const b of bookings.reservas) {
      const row = element(
        'div',
        { class: 'card' },
        element('span', { class: 'tag' }, b.estado),
        element('p', {}, `${b.fecha} · ${b.hora} · ${b.personas} personas`),
        element(
          'p',
          { class: 'subtle' },
          b.estado === 'CONSUMIDA'
            ? 'Consumo registrado en cuenta: ' +
                money(b.detalleConsumo?.total ?? b.total)
            : 'Estimación sin cargo: ' + money(b.total),
        ),
      );
      if (b.estado === 'FALLIDA')
        row.append(
          element(
            'p',
            { class: 'subtle' },
            errorHelp[b.codigo] ??
              'No se confirmó este turno y no suma a la cuenta. Puedes crear una nueva solicitud válida.',
          ),
        );
      if (b.estado === 'CONFIRMADA')
        row.append(
          element(
            'p',
            { class: 'subtle' },
            'Pendiente de atención o cancelación. El personal registra el consumo realizado; después aparecerá en tu cuenta.',
          ),
        );
      if (b.estado === 'CONFIRMADA')
        row.append(
          button(
            'Cancelar turno',
            async () => {
              await mutate(
                `/api/v1/${service}/reservas/${b.servicioReservaId}`,
                undefined,
                'DELETE',
              );
              await render();
            },
            'danger',
          ),
        );
      card.append(row);
    }
    grid.append(card);
  }
  return grid;
}
async function reception() {
  const { data: r } = await api('/api/v1/reservas/personal/estadias');
  return panel(
    'Recepción · seguimiento de estadías',
    element(
      'p',
      {},
      'Vista operativa de reservas. El identificador del huésped se conserva para correlación; no se exponen contraseñas ni datos de pago.',
    ),
    button('Actualizar', render, 'secondary'),
    table(
      ['Reserva', 'Llegada', 'Salida', 'Personas', 'Estado', 'Alojamiento'],
      r.reservas.map((x) => [
        x.reservaId,
        x.desde,
        x.hasta,
        x.personas,
        x.estado,
        money(x.total),
      ]),
    ),
  );
}
async function staffTurns(service) {
  const results = element('div', { class: 'grid' });
  const dateField = field('Fecha de atención', 'fecha', 'date', today());
  dateField.querySelector('input').removeAttribute('min');
  const p = panel(
    service === 'restaurante'
      ? 'Restaurante · atención y consumos'
      : 'Spa y actividades · atención',
    form([dateField], 'Consultar turnos', async ({ fecha }) => {
      const { data: r } = await api(
        `/api/v1/${service}/personal/reservas?fecha=${fecha}`,
      );
      results.replaceChildren();
      let products = [];
      if (service === 'restaurante')
        products = (await api('/api/v1/restaurante/menu')).data.productos;
      for (const b of r.reservas) {
        const c = element(
          'article',
          { class: 'card' },
          element('span', { class: 'tag' }, b.estado),
          element('h3', {}, `${b.hora} · ${b.personas} personas`),
          element('p', { class: 'subtle' }, 'Turno ' + b.servicioReservaId),
          element('p', { class: 'subtle' }, 'Estadía ' + b.reservaId),
          element('p', { class: 'subtle' }, 'Cuenta ' + b.estadoCuenta),
        );
        if (b.estado === 'CONFIRMADA') {
          if (b.estadoCuenta === 'PAGADA') {
            c.append(
              element(
                'p',
                {},
                'La cuenta ya está pagada. Solo se puede liberar este turno sin atender; no registrar nuevos cargos.',
              ),
              button(
                'Liberar turno sin atender',
                async () => {
                  await mutate(
                    `/api/v1/${service}/personal/reservas/${b.servicioReservaId}`,
                    undefined,
                    'DELETE',
                  );
                  message(
                    'Solicitud de liberación guardada. Consulta de nuevo para comprobar que el turno quede CANCELADA.',
                  );
                },
                'secondary',
              ),
            );
            results.append(c);
            continue;
          }
          const fields =
            service === 'restaurante'
              ? products.map((item) => {
                  const f = field(
                    `${item.nombre} · ${money(item.precio)}`,
                    item.productoId,
                    'number',
                    '0',
                    false,
                  );
                  const input = f.querySelector('input');
                  input.min = 0;
                  input.max = 50;
                  return f;
                })
              : [
                  element(
                    'p',
                    {},
                    'Confirma únicamente una atención realizada. El precio corresponde al catálogo reservado.',
                  ),
                ];
          c.append(
            form(
              fields,
              'Registrar ' +
                (service === 'restaurante' ? 'consumo' : 'atención'),
              async (d) => {
                const body =
                  service === 'restaurante'
                    ? {
                        items: Object.entries(d)
                          .filter(([, n]) => Number(n) > 0)
                          .map(([productoId, n]) => ({
                            productoId,
                            cantidad: Number(n),
                          })),
                      }
                    : {};
                await mutate(
                  `/api/v1/${service}/personal/reservas/${b.servicioReservaId}/consumo`,
                  body,
                );
                c.replaceChildren(
                  element(
                    'p',
                    {},
                    'Solicitud procesada. Consulta de nuevo para comprobar su estado.',
                  ),
                );
              },
            ),
            button(
              'Cancelar turno sin atender',
              async () => {
                await mutate(
                  `/api/v1/${service}/personal/reservas/${b.servicioReservaId}`,
                  undefined,
                  'DELETE',
                );
                c.replaceChildren(element('p', {}, 'Turno cancelado.'));
              },
              'danger',
            ),
          );
        } else if (b.detalleConsumo)
          c.append(
            element(
              'p',
              {},
              'Consumo registrado: ' + money(b.detalleConsumo.total),
            ),
          );
        results.append(c);
      }
      if (!r.reservas.length)
        results.append(
          element('p', { class: 'empty' }, 'Sin turnos para esta fecha.'),
        );
    }),
    element('br'),
    results,
  );
  return p;
}
async function staff() {
  const { data: r } = await api('/api/v1/personal');
  const p = panel(
    'Administración del personal',
    element(
      'p',
      {},
      'El alta es exclusiva de ADMIN. Las bajas y cambios de rol invalidan los accesos del personal inmediatamente en el backend.',
    ),
    form(
      [
        field('Nombre', 'nombre'),
        field('Correo', 'email', 'email'),
        field(
          'Contraseña inicial · mínimo 12 caracteres',
          'password',
          'password',
        ),
        select(
          'Rol',
          'rol',
          ['RECEPCION', 'RESTAURANTE', 'SPA', 'ADMIN'].map((r) => [r, r]),
        ),
      ],
      'Crear empleado',
      async (d) => {
        await mutate('/api/v1/personal', d);
        await render();
      },
    ),
  );
  p.append(
    element('br'),
    table(
      ['Nombre', 'Correo', 'Rol', 'Estado', 'Acción'],
      r.empleados.map((x) => [
        x.nombre,
        x.email,
        x.rol,
        x.activo ? 'Activo' : 'Inactivo',
        x.empleadoId === session.sub
          ? 'Sesión actual'
          : button(
              x.activo ? 'Desactivar' : 'Activar',
              async () => {
                await mutate(
                  '/api/v1/personal/' + x.empleadoId,
                  { activo: !x.activo, rol: x.rol },
                  'PATCH',
                );
                await render();
              },
              'secondary',
            ),
      ]),
    ),
  );
  return p;
}
async function monitor() {
  const { data: r } = await api('/api/v1/operacion/estado');
  return panel(
    'Monitoreo de los seis servicios',
    element(
      'p',
      {},
      'Métricas desde el arranque de cada proceso. Actualiza para observar solicitudes, latencias y disponibilidad. La caída de un servicio aparece sin ocultar los demás.',
    ),
    button('Actualizar', render, 'secondary'),
    element(
      'p',
      { class: 'subtle' },
      new Date(r.fecha).toLocaleString('es-PE'),
    ),
    element(
      'div',
      { class: 'grid' },
      ...r.servicios.map((s) =>
        element(
          'article',
          { class: 'card' },
          element(
            'span',
            { class: 'tag ' + (!s.disponible ? 'warn' : '') },
            s.disponible ? 'DISPONIBLE' : 'NO DISPONIBLE',
          ),
          element('h3', {}, s.nombre),
          s.disponible
            ? element(
                'div',
                {},
                element(
                  'p',
                  {},
                  `Activo ${s.uptimeSegundos}s · ${(s.memoriaRssBytes / 1048576).toFixed(1)} MB RSS`,
                ),
                table(
                  ['Ruta', 'HTTP', 'Solicitudes', 'Máx. ms'],
                  s.rutas.map((x) => [x.ruta, x.estado, x.peticiones, x.maxMs]),
                ),
              )
            : element('p', {}, 'Revisa el contenedor o su conexión.'),
        ),
      ),
    ),
  );
}
navigation();
void render();
