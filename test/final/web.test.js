import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
const source = await readFile(
  new URL('../../web/app.js', import.meta.url),
  'utf8',
);
const html = await readFile(
  new URL('../../web/index.html', import.meta.url),
  'utf8',
);
const stay = {
  reservaId: '11111111-1111-4111-8111-111111111101',
  habitacionId: '11111111-1111-4111-8111-111111111102',
  desde: '2027-01-20',
  hasta: '2027-01-22',
  personas: 2,
  total: '400.00',
  estado: 'CONFIRMADA',
};
const room = {
  habitacionId: stay.habitacionId,
  numero: '101',
  tipo: 'DOBLE',
  capacidad: 2,
  tarifaNoche: '200.00',
};
const token = (rol) =>
  Buffer.from('{}').toString('base64url') +
  '.' +
  Buffer.from(
    JSON.stringify({ sub: '11111111-1111-4111-8111-111111111103', rol }),
  ).toString('base64url') +
  '.firma-de-prueba';
async function settled(fn) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error('No terminó la actualización del DOM de prueba.');
}
function ui(t, role = 'HUESPED', handler) {
  const win = new Window({
      url: 'http://localhost:8080',
      settings: {
        enableJavaScriptEvaluation: true,
        disableJavaScriptFileLoading: true,
        disableCSSFileLoading: true,
        suppressInsecureJavaScriptEnvironmentWarning: true,
      },
    }),
    calls = [];
  win.document.write(html);
  win.confirm = () => true;
  win.fetch = async (path, options = {}) => {
    const req = {
      path,
      method: options.method ?? 'GET',
      body: options.body ? JSON.parse(options.body) : undefined,
      headers: options.headers,
    };
    calls.push(req);
    let status = 200,
      data = {};
    if (handler) {
      const r = handler(req, calls);
      if (r instanceof Error) throw r;
      if (r) {
        ({ status = 200, data } = r);
        return new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    if (path === '/api/v1/auth/login') data = { accessToken: token(role) };
    else if (path === '/api/v1/reservas') {
      if (req.method === 'POST') {
        status = 201;
        data = stay;
      } else data = { reservas: [stay] };
    } else if (path.startsWith('/api/v1/habitaciones/disponibilidad'))
      data = { habitaciones: [room] };
    else if (path.startsWith('/api/v1/cuentas/') && path.endsWith('/estado'))
      data = { estado: 'ABIERTA', operacionEnCurso: false };
    else if (path.startsWith('/api/v1/cuentas/'))
      data = {
        cargos: [
          { concepto: 'Alojamiento', monto: '400.00', estado: 'ACTIVO' },
        ],
        saldo: '400.00',
        total: '400.00',
        pagado: '0.00',
        cierre: {
          estado: 'LISTA_PARA_PAGAR',
          puedePagar: true,
          cantidadPendientes: 0,
          turnos: [],
        },
      };
    else if (path === '/api/v1/pagos') {
      status = 201;
      data = { estado: 'APROBADO' };
    } else if (path === '/api/v1/operacion/estado')
      data = {
        fecha: new Date().toISOString(),
        servicios: [
          'clientes',
          'habitaciones',
          'reservas',
          'pagos',
          'restaurante',
          'spa',
        ].map((nombre) => ({
          nombre,
          disponible: true,
          uptimeSegundos: 100,
          memoriaRssBytes: 10000000,
          rutas: [],
        })),
      };
    else if (path.endsWith('/personal/reservas?fecha=2027-01-20'))
      data = {
        reservas: [
          {
            servicioReservaId: '22222222-2222-4222-8222-222222222201',
            fecha: '2027-01-20',
            hora: '12:00',
            personas: 2,
            estado: 'CONFIRMADA',
            estadoCuenta: 'ABIERTA',
          },
        ],
      };
    else if (path.endsWith('/menu'))
      data = {
        productos: [
          {
            productoId: '44444444-4444-4444-8444-444444444401',
            nombre: 'Menú resort',
            precio: '85.00',
          },
        ],
      };
    else if (path.endsWith('/consumo')) data = { estado: 'CONSUMIDA' };
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  win.eval(source);
  t.after(() => win.happyDOM.abort());
  const buttons = () => [...win.document.querySelectorAll('button')],
    click = (text) => {
      const b = buttons().find((x) => x.textContent === text);
      assert.ok(b, 'Existe botón ' + text);
      b.click();
      return b;
    };
  async function login() {
    await settled(() => win.document.querySelector('form'));
    const form = win.document.querySelector('form');
    form.elements.email.value = 'demo@example.com';
    form.elements.password.value = 'Clave-demostracion-2026!';
    form.dispatchEvent(
      new win.Event('submit', { bubbles: true, cancelable: true }),
    );
    await settled(() =>
      win.document.querySelector('#identity').textContent.includes(role),
    );
    await settled(
      () =>
        !win.document
          .querySelector('#content')
          .textContent.includes('Cargando…'),
    );
  }
  return { win, calls, click, login };
}
test('portal: huésped inicia sesión y token nunca se guarda en Web Storage', async (t) => {
  const { win, login, click } = ui(t);
  await login();
  assert.ok(win.document.body.textContent.includes('Tus estadías'));
  assert.equal(win.localStorage.length, 0);
  assert.equal(win.sessionStorage.length, 0);
  click('Salir');
  await settled(() => win.document.body.textContent.includes('Bienvenido'));
  assert.equal(win.document.querySelector('#identity').textContent, '');
});
test('portal: habitación envía personas numéricas, clave de idempotencia e identidad por JWT', async (t) => {
  const { win, calls, login, click } = ui(t);
  await login();
  click('Habitaciones');
  await settled(() => win.document.querySelector('input[name=desde]'));
  const f = win.document.querySelector('form');
  f.elements.desde.value = '2027-01-20';
  f.elements.hasta.value = '2027-01-22';
  f.elements.personas.value = '2';
  f.dispatchEvent(new win.Event('submit', { cancelable: true }));
  await settled(() => win.document.body.textContent.includes('Habitación 101'));
  click('Reservar habitación');
  await settled(() =>
    calls.some((x) => x.method === 'POST' && x.path === '/api/v1/reservas'),
  );
  const r = calls.find(
    (x) => x.method === 'POST' && x.path === '/api/v1/reservas',
  );
  assert.equal(r.body.personas, 2);
  assert.equal(r.body.huespedId, undefined);
  assert.match(r.headers['Idempotency-Key'], /^[0-9a-f-]{36}$/);
  assert.equal(r.headers.Authorization, 'Bearer ' + token('HUESPED'));
});
test('portal: respuesta perdida conserva la misma clave al reintentar y no almacena cuerpos', async (t) => {
  let attempts = 0;
  const { win, calls, login, click } = ui(t, 'HUESPED', (r) => {
    if (
      r.method === 'POST' &&
      r.path === '/api/v1/reservas' &&
      ++attempts === 1
    )
      return Error('respuesta perdida');
  });
  await login();
  click('Habitaciones');
  await settled(() => win.document.querySelector('input[name=desde]'));
  const f = win.document.querySelector('form');
  f.elements.desde.value = '2027-01-20';
  f.elements.hasta.value = '2027-01-22';
  f.dispatchEvent(new win.Event('submit', { cancelable: true }));
  await settled(() => win.document.body.textContent.includes('Habitación 101'));
  click('Reservar habitación');
  await settled(() =>
    win.document.querySelector('#message').textContent.includes('Reintenta'),
  );
  click('Reservar habitación');
  await settled(() => attempts === 2);
  const r = calls.filter(
    (x) => x.method === 'POST' && x.path === '/api/v1/reservas',
  );
  assert.equal(
    r[0].headers['Idempotency-Key'],
    r[1].headers['Idempotency-Key'],
  );
  for (let i = 0; i < win.sessionStorage.length; i++) {
    const v = win.sessionStorage.getItem(win.sessionStorage.key(i));
    assert.match(v, /^[0-9a-f-]{36}$/);
  }
});
test('portal: restaurante registra ítems y cantidades, sin precio impuesto por navegador', async (t) => {
  const { win, calls, login } = ui(t, 'RESTAURANTE');
  await login();
  const f = win.document.querySelector('form');
  f.elements.fecha.value = '2027-01-20';
  f.dispatchEvent(new win.Event('submit', { cancelable: true }));
  await settled(() =>
    win.document.querySelector(
      'input[name="44444444-4444-4444-8444-444444444401"]',
    ),
  );
  const forms = win.document.querySelectorAll('form'),
    consume = forms[1];
  consume.elements['44444444-4444-4444-8444-444444444401'].value = '2';
  consume.dispatchEvent(new win.Event('submit', { cancelable: true }));
  await settled(() => calls.some((x) => x.path.endsWith('/consumo')));
  const r = calls.find((x) => x.path.endsWith('/consumo'));
  assert.deepEqual(r.body, {
    items: [
      { productoId: '44444444-4444-4444-8444-444444444401', cantidad: 2 },
    ],
  });
});
test('portal: ADMIN observa seis servicios y texto ajeno no ejecuta HTML', async (t) => {
  const { win, login, click } = ui(t, 'ADMIN', (r) =>
    r.path === '/api/v1/reservas/personal/estadias'
      ? {
          data: {
            reservas: [{ ...stay, estado: '<img src=x onerror=alert(1)>' }],
          },
        }
      : undefined,
  );
  await login();
  assert.equal(win.document.querySelectorAll('img').length, 0);
  assert.ok(win.document.body.textContent.includes('<img src=x'));
  click('Monitoreo');
  await settled(() =>
    win.document.body.textContent.includes('Monitoreo de los seis servicios'),
  );
  assert.equal(win.document.querySelectorAll('.card').length, 6);
});

const accountFixture = (pending = [], paid = false) => ({
  cargos: [{ concepto: 'Alojamiento', monto: '400.00', estado: 'ACTIVO' }],
  total: '400.00',
  pagado: paid ? '400.00' : '0.00',
  saldo: paid ? '0.00' : '400.00',
  cierre: {
    estado: paid
      ? 'PAGADA'
      : pending.length
        ? 'TURNOS_PENDIENTES'
        : 'LISTA_PARA_PAGAR',
    puedePagar: !paid && !pending.length,
    cantidadPendientes: pending.length,
    turnos: pending,
  },
});
const pendingTurn = {
  servicio: 'restaurante',
  servicioReservaId: '22222222-2222-4222-8222-222222222201',
  fecha: '2027-01-20',
  hora: '12:00',
  personas: 1,
  estado: 'CONFIRMADA',
  totalEstimado: '85.00',
};

test('portal: cuenta con turnos muestra estimación separada y bloquea el botón de pago', async (t) => {
  const { win, login, click, calls } = ui(t, 'HUESPED', (r) =>
    r.path === `/api/v1/cuentas/${stay.reservaId}`
      ? { data: accountFixture([pendingTurn]) }
      : undefined,
  );
  await login();
  click('Ver cuenta');
  await settled(() => win.document.body.textContent.includes('Pago bloqueado'));
  assert.ok(
    win.document.body.textContent.includes('Estimación sin cargo: S/ 85.00'),
  );
  assert.ok(
    ![...win.document.querySelectorAll('button')].some(
      (b) => b.textContent === 'Pagar y cerrar cuenta (simulado)',
    ),
  );
  assert.ok(!calls.some((r) => r.path === '/api/v1/pagos'));
});

test('portal: cancelar turno actualiza cuenta y habilita cierre sin sumar la estimación', async (t) => {
  let pending = true;
  const { win, login, click, calls } = ui(t, 'HUESPED', (r) => {
    if (r.method === 'DELETE' && r.path.includes('/restaurante/reservas/')) {
      pending = false;
      return { data: { estado: 'CANCELADA' } };
    }
    if (r.path === `/api/v1/cuentas/${stay.reservaId}`)
      return { data: accountFixture(pending ? [pendingTurn] : []) };
  });
  await login();
  click('Ver cuenta');
  await settled(() => win.document.body.textContent.includes('Pago bloqueado'));
  click('Cancelar turno sin atender');
  await settled(() =>
    win.document.body.textContent.includes('Cuenta lista para pagar'),
  );
  assert.ok(win.document.body.textContent.includes('Saldo: S/ 400.00'));
  const cancel = calls.find((r) => r.method === 'DELETE');
  assert.match(cancel.headers['Idempotency-Key'], /^[0-9a-f-]{36}$/);
});

test('portal: refresca importe antes de pagar y evita confirmar una cuenta desactualizada', async (t) => {
  let reads = 0;
  const { win, login, click, calls } = ui(t, 'HUESPED', (r) => {
    if (r.path === `/api/v1/cuentas/${stay.reservaId}`)
      return {
        data: ++reads === 1 ? accountFixture() : accountFixture([pendingTurn]),
      };
  });
  await login();
  click('Ver cuenta');
  await settled(() =>
    win.document.body.textContent.includes('Cuenta lista para pagar'),
  );
  click('Pagar y cerrar cuenta (simulado)');
  await settled(() =>
    win.document
      .querySelector('#message')
      .textContent.includes('La cuenta cambió'),
  );
  assert.ok(!calls.some((r) => r.path === '/api/v1/pagos'));
});

test('portal: cuenta pagada oculta cambios de estadía y presenta el cierre final', async (t) => {
  const { win, login, click } = ui(t, 'HUESPED', (r) => {
    if (r.path.endsWith('/estado') && r.path.startsWith('/api/v1/cuentas/'))
      return { data: { estado: 'PAGADA' } };
    if (r.path === `/api/v1/cuentas/${stay.reservaId}`)
      return { data: accountFixture([], true) };
  });
  await login();
  assert.ok(
    ![...win.document.querySelectorAll('button')].some(
      (b) => b.textContent === 'Cambiar fechas',
    ),
  );
  click('Ver cuenta');
  await settled(() =>
    win.document.body.textContent.includes(
      'Cuenta pagada y cerrada. No se añadirán más cargos.',
    ),
  );
});

test('portal: horarios y capacidad corresponden a la experiencia y la fecha respeta la estadía', async (t) => {
  const kayak = '33333333-3333-4333-8333-333333333302',
    massage = '33333333-3333-4333-8333-333333333301';
  const { win, login, click } = ui(t, 'HUESPED', (r) => {
    if (r.path.endsWith('/catalogo'))
      return {
        data: {
          servicios: r.path.includes('spa-actividades')
            ? [
                {
                  servicioId: kayak,
                  nombre: 'Kayak',
                  precio: '75.00',
                  capacidad: 8,
                  horarios: ['10:00', '14:00'],
                },
                {
                  servicioId: massage,
                  nombre: 'Masaje',
                  precio: '120.00',
                  capacidad: 4,
                  horarios: ['10:00', '12:00', '14:00', '16:00'],
                },
              ]
            : [
                {
                  servicioId: '22222222-2222-4222-8222-222222222201',
                  nombre: 'Mesa',
                  precio: '85.00',
                  capacidad: 20,
                  horarios: ['12:00', '14:00', '19:00'],
                },
              ],
        },
      };
    if (
      r.path === '/api/v1/restaurante/reservas' ||
      r.path === '/api/v1/spa-actividades/reservas'
    )
      return { data: { reservas: [] } };
  });
  await login();
  click('Restaurante y bienestar');
  await settled(
    () => win.document.querySelectorAll('select[name=servicioId]').length === 2,
  );
  const forms = win.document.querySelectorAll('form'),
    f = forms[1];
  assert.deepEqual(
    [...f.elements.hora.options].map((o) => o.value),
    ['10:00', '14:00'],
  );
  f.elements.servicioId.value = massage;
  f.elements.servicioId.dispatchEvent(new win.Event('change'));
  assert.deepEqual(
    [...f.elements.hora.options].map((o) => o.value),
    ['10:00', '12:00', '14:00', '16:00'],
  );
  assert.equal(f.elements.personas.max, '4');
  assert.equal(f.elements.fecha.min, stay.desde);
  assert.equal(f.elements.fecha.max, '2027-01-21');
});
