import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
const base = process.env.TEST_GATEWAY_URL ?? 'http://127.0.0.1:8080';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let guest;
async function request(
  path,
  { method = 'GET', body, token = guest, key } = {},
) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20000),
  });
  return { status: r.status, body: r.status === 204 ? null : await r.json() };
}
const stamp = new Date().toISOString(),
  report = {
    fecha: stamp,
    ambiente: 'Docker local, PostgreSQL 17, Gateway Nginx, HTTP loopback',
    resultados: [],
    rendimiento: [],
  };
async function login(c) {
  const r = await request('/api/v1/auth/login', {
    method: 'POST',
    body: { email: c.email, password: c.password },
    token: null,
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.accessToken;
}
const email = `operacion-${randomUUID()}@example.com`,
  password = 'Prueba-operativa-temporal-2026!';
assert.equal(
  (
    await request('/api/v1/clientes', {
      method: 'POST',
      token: null,
      body: { nombre: 'Huésped de prueba operativa', email, password },
    })
  ).status,
  201,
);
guest = await login({ email, password });
const staff = JSON.parse(
    await readFile(
      new URL('../.local/personal-demo.json', import.meta.url),
      'utf8',
    ),
  ),
  staffTokens = {};
for (const c of staff) staffTokens[c.rol] = await login(c);
async function settled(path, predicate, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const r = await request(path);
      if (predicate(r)) return r.body;
    } catch {
      /* La API puede estar arrancando; se conserva el plazo total. */
    }
    await pause(500);
  }
  throw new Error('No se completó la recuperación: ' + path);
}
async function reserve(offset) {
  for (let i = 0; i < 12; i++) {
    const desde = new Date(Date.now() + (offset + i * 3) * 86400000)
        .toISOString()
        .slice(0, 10),
      hasta = new Date(Date.parse(desde) + 2 * 86400000)
        .toISOString()
        .slice(0, 10),
      range = { desde, hasta, personas: 2 };
    const available = await request(
      '/api/v1/habitaciones/disponibilidad?' + new URLSearchParams(range),
    );
    assert.equal(available.status, 200);
    if (!available.body.habitaciones.length) continue;
    const r = await request('/api/v1/reservas', {
      method: 'POST',
      key: randomUUID(),
      body: {
        ...range,
        habitacionId: available.body.habitaciones[0].habitacionId,
      },
    });
    assert.ok([201, 202].includes(r.status), JSON.stringify(r.body));
    return settled(
      '/api/v1/reservas/' + r.body.reservaId,
      (r) => r.status === 200 && r.body.estado === 'CONFIRMADA',
    );
  }
  throw new Error('No hay inventario para la prueba.');
}
async function turn(service, stay) {
  const catalog = await request(`/api/v1/${service}/catalogo`),
    item = catalog.body.servicios[0],
    r = await request(`/api/v1/${service}/reservas`, {
      method: 'POST',
      key: randomUUID(),
      body: {
        reservaId: stay.reservaId,
        servicioId: item.servicioId,
        fecha: stay.desde,
        hora: item.horarios[0],
        personas: 1,
      },
    });
  assert.ok([201, 202].includes(r.status), JSON.stringify(r.body));
  return settled(
    `/api/v1/${service}/reservas/${r.body.servicioReservaId}`,
    (r) => r.status === 200 && r.body.estado === 'CONFIRMADA',
  );
}
const first = await reserve(100 + Math.floor(Math.random() * 150)),
  restaurant = await turn('restaurante', first),
  spa = await turn('spa-actividades', first);
let account = await request('/api/v1/cuentas/' + first.reservaId);
assert.equal(account.body.cargos.length, 1, 'Los turnos no generan cargos.');
const key = randomUUID(),
  path = '/api/v1/reservas/' + first.reservaId;
let cancellation = await request(path, { method: 'DELETE', key });
assert.ok([204, 202].includes(cancellation.status));
if (cancellation.status === 202)
  await settled(path, (r) => r.body.estado === 'CANCELADA');
assert.equal((await request(path, { method: 'DELETE', key })).status, 204);
for (const [service, t] of [
  ['restaurante', restaurant],
  ['spa-actividades', spa],
])
  assert.equal(
    (await request(`/api/v1/${service}/reservas/${t.servicioReservaId}`)).body
      .estado,
    'CANCELADA',
  );
account = await request('/api/v1/cuentas/' + first.reservaId);
assert.equal(account.body.saldo, '0.00');
report.resultados.push({
  caso: 'Cancelación coordinada de habitación, restaurante y Spa',
  resultado: 'APROBADO',
  saldoFinal: '0.00',
  turnosFinales: 'CANCELADA',
  replayHTTP: 204,
});
const second = await reserve(35 + Math.floor(Math.random() * 50)),
  t = await turn('restaurante', second),
  consumePath = `/api/v1/restaurante/personal/reservas/${t.servicioReservaId}/consumo`,
  data = {
    items: [
      { productoId: '44444444-4444-4444-8444-444444444401', cantidad: 1 },
      { productoId: '44444444-4444-4444-8444-444444444402', cantidad: 1 },
    ],
  },
  consumeKey = randomUUID();
assert.equal(
  (
    await request(consumePath, {
      method: 'POST',
      key: randomUUID(),
      body: data,
    })
  ).status,
  403,
);
assert.equal(
  (
    await request(consumePath, {
      method: 'POST',
      key: randomUUID(),
      body: data,
      token: staffTokens.SPA,
    })
  ).status,
  403,
);
report.resultados.push({
  caso: 'Huésped y SPA no registran consumos de restaurante',
  resultado: 'APROBADO',
  http: 403,
});
const docker = (...args) =>
  execFileSync('docker', ['compose', ...args], {
    stdio: 'pipe',
    timeout: 180000,
  });
if (process.argv.includes('--recovery')) {
  let recoveryStarted;
  try {
    docker('stop', 'pagos');
    const pending = await request(consumePath, {
      method: 'POST',
      body: data,
      key: consumeKey,
      token: staffTokens.RESTAURANTE,
    });
    assert.equal(pending.status, 202, JSON.stringify(pending.body));
    docker('stop', 'restaurante');
    recoveryStarted = performance.now();
  } finally {
    docker('start', 'pagos', 'restaurante');
  }
  const recovered = await settled(
    `/api/v1/restaurante/reservas/${t.servicioReservaId}`,
    (r) => r.body.estado === 'CONSUMIDA',
    90000,
  );
  const ms = Math.round(performance.now() - recoveryStarted);
  assert.ok(recovered.cargoId);
  report.resultados.push({
    caso: 'Caída de Pagos y reinicio de Restaurante con consumo pendiente',
    resultado: 'APROBADO',
    httpInicial: 202,
    estadoFinal: recovered.estado,
    recuperacionMs: ms,
  });
} else {
  const r = await request(consumePath, {
    method: 'POST',
    body: data,
    key: consumeKey,
    token: staffTokens.RESTAURANTE,
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
const replay = await request(consumePath, {
  method: 'POST',
  body: data,
  key: consumeKey,
  token: staffTokens.RESTAURANTE,
});
assert.equal(replay.status, 200);
account = await request('/api/v1/cuentas/' + second.reservaId);
assert.equal(
  account.body.cargos.filter((c) => c.origen === 'RESTAURANTE').length,
  1,
);
assert.equal(
  account.body.cargos.find((c) => c.origen === 'RESTAURANTE').monto,
  '97.00',
);
report.resultados.push({
  caso: 'Consumo con precios del menú y replay sin duplicar',
  resultado: 'APROBADO',
  cargo: '97.00',
  cargosRestaurante: 1,
});
const paymentKey = randomUUID();
if (process.argv.includes('--recovery')) {
  const before = account.body.saldo;
  try {
    docker('stop', 'spa');
    const blocked = await request('/api/v1/pagos', {
      method: 'POST',
      key: paymentKey,
      body: {
        reservaId: second.reservaId,
        monto: before,
        metodo: 'SIMULADO',
        tokenPago: 'tok_aprobado',
      },
    });
    assert.equal(
      blocked.status,
      503,
      'El cierre falla de forma cerrada si Spa no se puede verificar.',
    );
  } finally {
    docker('start', 'spa');
  }
  await settled('/api/v1/spa-actividades/catalogo', (r) => r.status === 200);
  account = await request('/api/v1/cuentas/' + second.reservaId);
  assert.equal(account.body.saldo, before);
  assert.equal(account.body.pagado, '0.00');
  assert.equal(account.body.cierre.puedePagar, true);
  report.resultados.push({
    caso: 'Spa detenido impide cerrar cuenta sin cobrar; recuperación conserva saldo',
    resultado: 'APROBADO',
    httpInicial: 503,
    saldoConservado: true,
  });
}
const payment = await request('/api/v1/pagos', {
  method: 'POST',
  key: paymentKey,
  body: {
    reservaId: second.reservaId,
    monto: account.body.saldo,
    metodo: 'SIMULADO',
    tokenPago: 'tok_aprobado',
  },
});
assert.equal(payment.status, 201);
assert.equal(
  (
    await request('/api/v1/reservas/' + second.reservaId, {
      method: 'DELETE',
      key: randomUUID(),
    })
  ).status,
  409,
);
if (process.argv.includes('--recovery')) {
  const gatewayBefore = execFileSync(
    'docker',
    ['compose', 'ps', '-q', 'gateway'],
    { encoding: 'utf8' },
  ).trim();
  const start = performance.now();
  docker('up', '-d', '--no-deps', '--force-recreate', 'restaurante');
  await settled('/api/v1/restaurante/catalogo', (r) => r.status === 200, 30000);
  const gatewayAfter = execFileSync(
    'docker',
    ['compose', 'ps', '-q', 'gateway'],
    { encoding: 'utf8' },
  ).trim();
  assert.equal(gatewayAfter, gatewayBefore);
  report.resultados.push({
    caso: 'Recreación de Restaurante sin recrear Gateway',
    resultado: 'APROBADO',
    disponibilidadMs: Math.round(performance.now() - start),
  });
}
for (const [path, type] of [
  ['/', 'text/html'],
  ['/styles.css', 'text/css'],
  ['/app.js', 'application/javascript'],
]) {
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('content-type')?.includes(type));
  assert.ok(
    response.headers
      .get('content-security-policy')
      ?.includes("script-src 'self'"),
  );
}
const status = await request('/api/v1/operacion/estado', {
  token: staffTokens.ADMIN,
});
assert.equal(status.status, 200);
assert.equal(status.body.servicios.length, 6);
assert.ok(status.body.servicios.every((s) => s.disponible));
report.resultados.push({
  caso: 'Monitoreo ADMIN verifica los seis servicios',
  resultado: 'APROBADO',
  disponibles: 6,
});
if (process.argv.includes('--performance')) {
  const paths = [
    '/api/v1/restaurante/catalogo',
    '/api/v1/spa-actividades/catalogo',
    '/api/v1/habitaciones/disponibilidad?desde=' +
      second.desde +
      '&hasta=' +
      second.hasta +
      '&personas=2',
  ];
  for (const concurrency of [1, 5, 10]) {
    const count = 60,
      latencies = [],
      codes = {};
    let cursor = 0;
    const start = performance.now();
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        for (;;) {
          const n = cursor++;
          if (n >= count) return;
          const start = performance.now();
          const r = await request(paths[n % paths.length], { token: null });
          latencies.push(performance.now() - start);
          codes[r.status] = (codes[r.status] ?? 0) + 1;
        }
      }),
    );
    const elapsed = performance.now() - start;
    latencies.sort((a, b) => a - b);
    const percentile = (p) =>
      Math.round(latencies[Math.ceil(p * latencies.length) - 1] * 100) / 100;
    assert.deepEqual(codes, { 200: 60 });
    report.rendimiento.push({
      concurrencia: concurrency,
      peticiones: count,
      estadosHTTP: codes,
      duracionMs: Math.round(elapsed),
      solicitudesPorSegundo: Math.round(((count * 1000) / elapsed) * 100) / 100,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      p99Ms: percentile(0.99),
    });
  }
  report.equipo = {
    plataforma: os.platform(),
    node: process.version,
    cpu: os.cpus()[0].model,
    procesadoresLogicos: os.cpus().length,
    ramGiB: Math.round(os.totalmem() / 1073741824),
  };
  report.limite =
    'Muestra de lectura local de 180 solicitudes, sin TLS ni usuarios externos. No acredita capacidad de producción ni carga sostenida.';
}
await writeFile(
  new URL('../docs/evidencia-operacion.json', import.meta.url),
  JSON.stringify(report, null, 2) + '\n',
);
console.log(
  'Operación validada: cancelación coordinada, roles, consumo único, pago y monitoreo. Evidencia sanitizada en docs/evidencia-operacion.json.',
);
if (report.rendimiento.length) console.log(JSON.stringify(report.rendimiento));
