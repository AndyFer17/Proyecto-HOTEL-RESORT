import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const gateway = process.env.TEST_GATEWAY_URL ?? 'http://127.0.0.1:8080';
const bases = {
  clientes: process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3001',
  habitaciones: process.env.TEST_HABITACIONES_URL ?? 'http://127.0.0.1:3002',
  reservas: process.env.TEST_RESERVAS_URL ?? 'http://127.0.0.1:3003',
  pagos: process.env.TEST_PAGOS_URL ?? 'http://127.0.0.1:3004',
};
const final = process.argv.includes('--final');
if (final)
  Object.assign(bases, {
    restaurante: process.env.TEST_RESTAURANTE_URL ?? 'http://127.0.0.1:3005',
    'spa-actividades': process.env.TEST_SPA_URL ?? 'http://127.0.0.1:3006',
  });
let token;
async function request(
  service,
  path,
  { method = 'GET', body, key, auth = true, direct = false, bearer } = {},
) {
  const response = await fetch(
    `${!direct && gateway ? gateway : bases[service]}${path}`,
    {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(auth && (bearer ?? token)
          ? { Authorization: `Bearer ${bearer ?? token}` }
          : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15000),
    },
  );
  return {
    status: response.status,
    body: response.status === 204 ? undefined : await response.json(),
  };
}
async function waitFor(service, path, test, description) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await request(service, path);
    if (test(result)) return result.body;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No se completo: ${description}.`);
}
function dates(offset) {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + offset);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 2);
  return {
    desde: start.toISOString().slice(0, 10),
    hasta: end.toISOString().slice(0, 10),
    personas: 2,
  };
}

// Este script agrega datos ficticios. Apuntar solamente a una demo local.
for (const service of Object.keys(bases)) {
  const ready = await request(service, '/health/ready', {
    direct: true,
    auth: false,
  });
  assert.equal(ready.status, 200, `readiness de ${service}`);
}
if (gateway) {
  const ready = await fetch(`${gateway}/health/ready`, {
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(ready.status, 200, 'readiness del gateway');
  const blocked = await fetch(
    `${gateway}/api/v1/interno/reservas/${randomUUID()}/titular`,
    { signal: AbortSignal.timeout(10000) },
  );
  assert.equal(blocked.status, 404, 'el gateway oculta endpoints internos');
}

const input = {
  nombre: 'Huesped Smoke',
  email: `smoke-${randomUUID()}@example.com`,
  password: 'Prueba-temporal-2026!',
};
const registered = await request('clientes', '/api/v1/clientes', {
  method: 'POST',
  body: input,
});
assert.equal(registered.status, 201);
const client = registered.body;
const login = await request('clientes', '/api/v1/auth/login', {
  method: 'POST',
  body: { email: input.email, password: input.password },
});
assert.equal(login.status, 200);
token = login.body.accessToken;
const profile = await request(
  'clientes',
  `/api/v1/clientes/${client.clienteId}`,
);
assert.equal(profile.status, 200);
assert.equal(profile.body.email, input.email);

const offset = 30 + Math.floor(Math.random() * 330);
async function reserve(range) {
  const available = await request(
    'habitaciones',
    `/api/v1/habitaciones/disponibilidad?${new URLSearchParams(range)}`,
  );
  assert.equal(available.status, 200);
  assert.ok(
    available.body.habitaciones.length > 0,
    'habitaciones disponibles para la demo',
  );
  const body = {
    habitacionId: available.body.habitaciones[0].habitacionId,
    ...range,
  };
  const key = randomUUID();
  const created = await request('reservas', '/api/v1/reservas', {
    method: 'POST',
    body,
    key,
  });
  assert.ok(
    [201, 202].includes(created.status),
    `creacion de reserva: ${created.status}`,
  );
  const confirmed = await waitFor(
    'reservas',
    `/api/v1/reservas/${created.body.reservaId}`,
    (r) => r.status === 200 && r.body.estado === 'CONFIRMADA',
    'reserva confirmada',
  );
  const replay = await request('reservas', '/api/v1/reservas', {
    method: 'POST',
    body,
    key,
  });
  assert.equal(
    replay.body.reservaId,
    confirmed.reservaId,
    'creacion idempotente',
  );
  return confirmed;
}
const reservation = await reserve(dates(offset));
if (final) {
  const reception = await request(
    'reservas',
    '/api/v1/reservas/personal/estadias',
    {
      bearer: (
        await request('clientes', '/api/v1/auth/login', {
          method: 'POST',
          body: JSON.parse(
            await readFile(
              new URL('../.local/personal-demo.json', import.meta.url),
              'utf8',
            ),
          )
            .filter((c) => c.rol === 'RECEPCION')
            .map(({ email, password }) => ({ email, password }))[0],
          auth: false,
        })
      ).body.accessToken,
    },
  );
  assert.equal(reception.status, 200);
}
let extraTotal = 0n;
const staffTokens = {};
if (final) {
  const credentials = JSON.parse(
    await readFile(
      new URL('../.local/personal-demo.json', import.meta.url),
      'utf8',
    ),
  );
  for (const c of credentials) {
    const login = await request('clientes', '/api/v1/auth/login', {
      method: 'POST',
      body: { email: c.email, password: c.password },
      auth: false,
    });
    assert.equal(login.status, 200);
    staffTokens[c.rol] = login.body.accessToken;
  }
}
if (final) {
  for (const [service, choose, hora] of [
    ['restaurante', 0, '12:00'],
    ['spa-actividades', 0, '10:00'],
    ['spa-actividades', 1, '14:00'],
  ]) {
    const catalog = await request(service, '/api/v1/' + service + '/catalogo');
    assert.equal(catalog.status, 200);
    const item = catalog.body.servicios[choose];
    const key = randomUUID();
    const data = {
      reservaId: reservation.reservaId,
      servicioId: item.servicioId,
      fecha: reservation.desde,
      hora,
      personas: 2,
    };
    const create = await request(service, '/api/v1/' + service + '/reservas', {
      method: 'POST',
      key,
      body: data,
    });
    assert.ok([201, 202].includes(create.status));
    const done = await waitFor(
      service,
      '/api/v1/' + service + '/reservas/' + create.body.servicioReservaId,
      (r) => r.status === 200 && r.body.estado === 'CONFIRMADA',
      'turno y consumo ' + service,
    );
    const replay = await request(service, '/api/v1/' + service + '/reservas', {
      method: 'POST',
      key,
      body: data,
    });
    assert.equal(replay.body.servicioReservaId, done.servicioReservaId);
    assert.equal(done.cargoId, null, 'reservar no cobra');
    if (extraTotal === 0n) {
      const open = await request(
        'pagos',
        '/api/v1/cuentas/' + reservation.reservaId,
      );
      assert.equal(open.body.cierre.puedePagar, false);
      const early = await request('pagos', '/api/v1/pagos', {
        method: 'POST',
        key: randomUUID(),
        body: {
          reservaId: reservation.reservaId,
          monto: open.body.saldo,
          metodo: 'SIMULADO',
          tokenPago: 'tok_aprobado',
        },
      });
      assert.equal(early.status, 409);
      assert.equal(early.body.codigo, 'TURNOS_PENDIENTES');
    }
    const consumption =
      service === 'restaurante'
        ? {
            items: [
              {
                productoId: '44444444-4444-4444-8444-444444444401',
                cantidad: 2,
              },
            ],
          }
        : {};
    const consumed = await request(
      service,
      '/api/v1/' +
        service +
        '/personal/reservas/' +
        done.servicioReservaId +
        '/consumo',
      {
        method: 'POST',
        key: randomUUID(),
        body: consumption,
        bearer: staffTokens[service === 'restaurante' ? 'RESTAURANTE' : 'SPA'],
      },
    );
    assert.equal(consumed.status, 200, JSON.stringify(consumed.body));
    assert.equal(consumed.body.estado, 'CONSUMIDA');
    extraTotal += BigInt(consumed.body.detalleConsumo.total.replace('.', ''));
  }
  const protectedChange = await request(
    'reservas',
    '/api/v1/reservas/' + reservation.reservaId,
    { method: 'DELETE', key: randomUUID() },
  );
  assert.equal(
    protectedChange.status,
    409,
    'consumos comprometidos protegen cancelacion',
  );
}
const accountPath = `/api/v1/cuentas/${reservation.reservaId}`;
if (final) {
  const catalog = await request('restaurante', '/api/v1/restaurante/catalogo');
  const unused = await request('restaurante', '/api/v1/restaurante/reservas', {
    method: 'POST',
    key: randomUUID(),
    body: {
      reservaId: reservation.reservaId,
      servicioId: catalog.body.servicios[0].servicioId,
      fecha: reservation.desde,
      hora: '14:00',
      personas: 1,
    },
  });
  assert.ok([201, 202].includes(unused.status));
  const path = '/api/v1/restaurante/reservas/' + unused.body.servicioReservaId;
  await waitFor(
    'restaurante',
    path,
    (r) => r.body.estado === 'CONFIRMADA',
    'turno sin atender',
  );
  const pending = await request('pagos', accountPath);
  assert.equal(pending.body.cierre.cantidadPendientes, 1);
  assert.equal(pending.body.cierre.puedePagar, false);
  const canceled = await request('restaurante', path, {
    method: 'DELETE',
    key: randomUUID(),
  });
  assert.ok([200, 202].includes(canceled.status));
  await waitFor(
    'restaurante',
    path,
    (r) => r.body.estado === 'CANCELADA',
    'turno sin atender cancelado',
  );
}
const account = await request('pagos', accountPath);
assert.equal(account.status, 200);
assert.equal(account.body.cierre.puedePagar, true);
const cents = BigInt(reservation.total.replace('.', '')) + extraTotal;
assert.equal(
  account.body.saldo,
  (cents / 100n).toString() + '.' + (cents % 100n).toString().padStart(2, '0'),
);
if (final)
  assert.equal(
    account.body.cargos.filter((c) => c.estado === 'ACTIVO').length,
    4,
  );
const unauthorized = await request('pagos', accountPath, { auth: false });
assert.equal(unauthorized.status, 401);

const payment = {
  reservaId: reservation.reservaId,
  monto: account.body.saldo,
  metodo: 'SIMULADO',
};
const rejected = await request('pagos', '/api/v1/pagos', {
  method: 'POST',
  body: { ...payment, tokenPago: 'tok_rechazado' },
  key: randomUUID(),
});
assert.equal(rejected.status, 201);
assert.equal(rejected.body.estado, 'RECHAZADO');
assert.equal(
  (await request('pagos', accountPath)).body.saldo,
  account.body.saldo,
);

const paymentKey = randomUUID();
const paymentBody = { ...payment, tokenPago: 'tok_aprobado' };
const approved = await request('pagos', '/api/v1/pagos', {
  method: 'POST',
  body: paymentBody,
  key: paymentKey,
});
assert.equal(approved.status, 201);
assert.equal(approved.body.estado, 'APROBADO');
const replayPayment = await request('pagos', '/api/v1/pagos', {
  method: 'POST',
  body: paymentBody,
  key: paymentKey,
});
assert.equal(replayPayment.body.pagoId, approved.body.pagoId);
assert.equal((await request('pagos', accountPath)).body.saldo, '0.00');
assert.equal(
  (await request('pagos', accountPath)).body.cierre.estado,
  'PAGADA',
);
assert.ok(approved.body.notificacionId, 'pago con aviso persistente');
await waitFor(
  'pagos',
  `/api/v1/notificaciones/${approved.body.notificacionId}`,
  (r) => r.status === 200 && r.body.estado === 'ENVIADA',
  'aviso simulado enviado',
);

const paidCancellation = await request(
  'reservas',
  `/api/v1/reservas/${reservation.reservaId}`,
  { method: 'DELETE', key: randomUUID() },
);
assert.equal(
  paidCancellation.status,
  409,
  'reserva pagada requiere gestion manual, sin reembolso automatico',
);
const cancelable = await reserve(dates(offset + 4));
const cancelled = await request(
  'reservas',
  `/api/v1/reservas/${cancelable.reservaId}`,
  { method: 'DELETE', key: randomUUID() },
);
assert.ok([204, 202].includes(cancelled.status));
await waitFor(
  'reservas',
  `/api/v1/reservas/${cancelable.reservaId}`,
  (r) => r.status === 200 && r.body.estado === 'CANCELADA',
  'cancelacion sin pago',
);

console.log(
  `Smoke OK: ${final ? 'seis APIs, restaurante, spa y actividades, cuenta consolidada' : 'cuatro APIs'}, ${gateway ? 'gateway, ' : ''}registro/login, disponibilidad, reserva idempotente, cuenta, pago rechazado/aprobado, aviso persistente y cancelacion.`,
);
