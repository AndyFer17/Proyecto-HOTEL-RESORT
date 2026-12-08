import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, generateKeyPairSync, createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { importPKCS8, SignJWT } from 'jose';
import { createPool } from '../../services/shared/database.js';
import { createVerifier } from '../../services/shared/security.js';
import { AppError } from '../../services/shared/errors.js';
import { createAdditionalApp } from '../../services/shared/additional.js';
import { migrate as migrateRestaurant } from '../../services/restaurante/src/migrate.js';
import { migrate as migrateSpa } from '../../services/spa-actividades/src/migrate.js';
const user = randomUUID(),
  other = randomUUID(),
  stay = randomUUID(),
  contexts = [];
const start = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
  end = new Date(Date.now() + 100 * 86400000).toISOString().slice(0, 10);
let tokens, key;
async function sign(sub = user, rol = 'HUESPED') {
  return new SignJWT({ rol, versionAuth: 1 })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer('resort-clientes')
    .setAudience('resort-api')
    .setIssuedAt()
    .setExpirationTime('15m')
    .setJti(randomUUID())
    .sign(key);
}
before(async () => {
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  key = await importPKCS8(pair.privateKey, 'RS256');
  tokens = await createVerifier({
    JWT_PUBLIC_KEY_BASE64: Buffer.from(pair.publicKey).toString('base64'),
  });
  for (const [service, schema, env, migrate] of [
    [
      'restaurante',
      'restaurante',
      'TEST_RESTAURANTE_DATABASE_URL',
      migrateRestaurant,
    ],
    ['spa-actividades', 'spa', 'TEST_SPA_DATABASE_URL', migrateSpa],
  ]) {
    const db = process.env[env] ? createPool(process.env[env]) : new PGlite();
    await migrate(db);
    const c = {
      service,
      schema,
      db,
      ledger: new Map(),
      guards: new Map(),
      lost: false,
      unavailable: false,
      paid: false,
      active: true,
      stayState: 'CONFIRMADA',
    };
    c.call = async (url, path, opts = {}) => {
      if (url === 'http://clientes.test')
        return {
          body: {
            activo: c.active,
            rol: service === 'restaurante' ? 'RESTAURANTE' : 'SPA',
          },
        };
      if (url === 'http://reservas.test')
        return {
          body: {
            reservaId: stay,
            huespedId: user,
            estado: c.stayState,
            desde: start,
            hasta: end,
          },
        };
      if (c.unavailable)
        throw new AppError(503, 'DEPENDENCIA_CAIDA', 'No disponible.');
      if (path.endsWith('/estado'))
        return {
          body: {
            reservaId: stay,
            estado: c.paid ? 'PAGADA' : 'ABIERTA',
            operacionEnCurso: c.guards.has(stay),
          },
        };
      if (path === '/api/v1/interno/cargos') {
        if (!c.ledger.has(opts.key)) {
          if (c.paid) throw new AppError(409, 'CUENTA_PAGADA', 'Pagada.');
          c.ledger.set(opts.key, { cargoId: randomUUID(), ...opts.body });
        }
        if (c.lost) {
          c.lost = false;
          throw new AppError(
            503,
            'RESPUESTA_PERDIDA',
            'Se perdió la respuesta.',
          );
        }
        return { body: c.ledger.get(opts.key) };
      }
      if (opts.method === 'PUT') {
        if (c.paid && !opts.body.soloLiberarTurno)
          throw new AppError(409, 'CUENTA_PAGADA', 'Pagada.');
        c.guards.set(stay, opts.body.operacionId);
        return { body: { operacionId: opts.body.operacionId } };
      }
      if (opts.method === 'DELETE') {
        c.guards.delete(stay);
        return { status: 204, body: null };
      }
      return { body: { operacionId: c.guards.get(stay) } };
    };
    c.options = {
      service,
      db,
      tokens,
      config: {
        RESERVAS_URL: 'http://reservas.test',
        PAGOS_URL: 'http://pagos.test',
        CLIENTES_URL: 'http://clientes.test',
        SERVICE_TOKEN: 'solo-pruebas-token-interno-0123456789',
      },
      call: c.call,
      logger: { info() {}, error() {} },
    };
    c.app = createAdditionalApp(c.options);
    c.server = c.app.listen(0, '127.0.0.1');
    await new Promise((r) => c.server.once('listening', r));
    c.base = `http://127.0.0.1:${c.server.address().port}`;
    c.path = `/api/v1/${service}`;
    c.items = (
      await (await fetch(c.base + c.path + '/catalogo')).json()
    ).servicios;
    contexts.push(c);
  }
});
async function request(
  c,
  path,
  {
    method = 'GET',
    body,
    token,
    role = 'HUESPED',
    idempotency = randomUUID(),
    sub = user,
  } = {},
) {
  const response = await fetch(c.base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token === null
        ? {}
        : { Authorization: `Bearer ${token ?? (await sign(sub, role))}` }),
      'Idempotency-Key': idempotency,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json(),
  };
}
const input = (c, extra = {}) => ({
  reservaId: stay,
  servicioId: c.items[0].servicioId,
  fecha: start,
  hora: c.service === 'restaurante' ? '12:00' : '10:00',
  personas: 1,
  ...extra,
});
const book = (c, extra = {}, opts = {}) =>
  request(c, c.path + '/reservas', {
    method: 'POST',
    body: input(c, extra),
    ...opts,
  });
const consumption = (c) =>
  c.service === 'restaurante'
    ? {
        items: [
          { productoId: '44444444-4444-4444-8444-444444444401', cantidad: 2 },
          { productoId: '44444444-4444-4444-8444-444444444402', cantidad: 1 },
        ],
      }
    : {};
const consume = (c, id, opts = {}) =>
  request(c, c.path + `/personal/reservas/${id}/consumo`, {
    method: 'POST',
    body: consumption(c),
    role: c.service === 'restaurante' ? 'RESTAURANTE' : 'SPA',
    ...opts,
  });
const resetLease = async (c) =>
  c.db.query(
    `UPDATE ${c.schema}.operaciones SET lease_hasta=NULL WHERE estado='PENDIENTE'`,
  );
for (const name of ['restaurante', 'spa-actividades']) {
  const context = () => contexts.find((c) => c.service === name);
  test(`${name}: JWT, propiedad, precio arbitrario y fecha inválida`, async () => {
    const c = context();
    assert.equal((await book(c, {}, { token: null })).status, 401);
    assert.equal((await book(c, {}, { sub: other })).status, 403);
    assert.equal((await book(c, { total: '0.01' })).status, 400);
    assert.equal((await book(c, { fecha: end })).status, 422);
  });
  test(`${name}: reservar no cobra; repetición durable no duplica`, async () => {
    const c = context(),
      idempotency = randomUUID(),
      before = c.ledger.size;
    const one = await book(c, {}, { idempotency });
    assert.equal(one.status, 201);
    assert.equal(one.body.estado, 'CONFIRMADA');
    assert.equal(one.body.cargoId, null);
    assert.equal(c.ledger.size, before);
    c.paid = true;
    const replay = await book(c, {}, { idempotency });
    assert.equal(replay.body.servicioReservaId, one.body.servicioReservaId);
    c.paid = false;
    assert.equal((await book(c, { personas: 2 }, { idempotency })).status, 409);
  });
  test(`${name}: personal autorizado registra consumo exacto y único`, async () => {
    const c = context(),
      b = await book(c),
      id = b.body.servicioReservaId,
      k = randomUUID(),
      before = c.ledger.size;
    assert.equal((await consume(c, id, { role: 'HUESPED' })).status, 403);
    assert.equal((await consume(c, id, { role: 'RECEPCION' })).status, 403);
    c.active = false;
    assert.equal((await consume(c, id)).status, 403);
    c.active = true;
    const one = await consume(c, id, { idempotency: k });
    assert.equal(one.status, 200);
    assert.equal(one.body.estado, 'CONSUMIDA');
    assert.equal(c.ledger.size, before + 1);
    const cargo = [...c.ledger.values()].at(-1);
    assert.equal(
      cargo.monto,
      c.service === 'restaurante' ? '182.00' : b.body.total,
    );
    const replay = await consume(c, id, { idempotency: k });
    assert.equal(replay.body.cargoId, one.body.cargoId);
    assert.equal((await consume(c, id)).status, 409);
  });
  test(`${name}: respuesta del cargo perdida conserva guard e identidad tras reinicio`, async () => {
    const c = context(),
      b = await book(c),
      id = b.body.servicioReservaId,
      before = c.ledger.size;
    c.lost = true;
    const pending = await consume(c, id);
    assert.equal(pending.status, 202);
    assert.ok(c.guards.has(stay));
    await resetLease(c);
    const restarted = createAdditionalApp(c.options);
    await restarted.locals.recover();
    const row = (
      await c.db.query(`SELECT estado FROM ${c.schema}.reservas WHERE id=$1`, [
        id,
      ])
    ).rows[0];
    assert.equal(row.estado, 'CONSUMIDA');
    assert.equal(c.ledger.size, before + 1);
    assert.equal(c.guards.has(stay), false);
  });
  test(`${name}: dependencia caída devuelve202 y recupera reserva sin cobrar`, async () => {
    const c = context();
    c.unavailable = true;
    const pending = await book(c, {
      fecha: new Date(Date.parse(start) + 86400000).toISOString().slice(0, 10),
    });
    assert.equal(pending.status, 202);
    c.unavailable = false;
    await resetLease(c);
    await c.app.locals.recover();
    const row = (
      await c.db.query(
        `SELECT estado,cargo_id FROM ${c.schema}.reservas WHERE id=$1`,
        [pending.body.servicioReservaId],
      )
    ).rows[0];
    assert.equal(row.estado, 'CONFIRMADA');
    assert.equal(row.cargo_id, null);
  });
  test(`${name}: cancelación propia idempotente libera cupo; ajena se rechaza`, async () => {
    const c = context(),
      b = await book(c),
      path = c.path + '/reservas/' + b.body.servicioReservaId,
      k = randomUUID();
    assert.equal(
      (await request(c, path, { method: 'DELETE', sub: other })).status,
      403,
    );
    const one = await request(c, path, { method: 'DELETE', idempotency: k });
    assert.equal(one.body.estado, 'CANCELADA');
    assert.equal(
      (await request(c, path, { method: 'DELETE', idempotency: k })).status,
      200,
    );
  });
  test(`${name}: cupos transaccionales ante reservas concurrentes`, async () => {
    const c = context(),
      fecha = new Date(Date.parse(start) + 3 * 86400000)
        .toISOString()
        .slice(0, 10),
      count = Math.min(c.items[0].capacidad, 12);
    const results = await Promise.all([
      book(c, { fecha, personas: count }),
      book(c, { fecha, personas: count }),
    ]);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 1);
  });
  test(`${name}: replay de reservas publicadas por v1 sobrevive a la migración`, async () => {
    const c = context(),
      data = input(c),
      id = randomUUID(),
      clave = randomUUID(),
      huella = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    await c.db.query(
      `INSERT INTO ${c.schema}.reservas(id,reserva_id,huesped_id,servicio_id,fecha,hora,personas,total,concepto,clave,huella,trace_id,estado,cargo_id) VALUES($1,$2,$3,$4,$5,$6,1,$7,'Paquete v1',$8,$9,$10,'CONSUMIDA',$11)`,
      [
        id,
        stay,
        user,
        data.servicioId,
        data.fecha,
        data.hora,
        c.items[0].precio,
        clave,
        huella,
        randomUUID(),
        randomUUID(),
      ],
    );
    c.unavailable = true;
    const replay = await book(c, {}, { idempotency: clave });
    assert.equal(replay.status, 201);
    assert.equal(replay.body.servicioReservaId, id);
    assert.equal(
      (await book(c, { personas: 2 }, { idempotency: clave })).status,
      409,
    );
    c.unavailable = false;
  });
  test(`${name}: cuenta pagada rechaza turno nuevo y no genera consumo`, async () => {
    const c = context();
    c.paid = true;
    const r = await book(c);
    assert.equal(r.status, 409);
    assert.equal(r.body.estado, 'FALLIDA');
    c.paid = false;
  });
  test(`${name}: cancelación coordinada exige guard real y conserva consumos`, async () => {
    const c = context(),
      id = randomUUID(),
      path = `/api/v1/interno/${name}/estadias/${stay}/cancelacion`,
      headers = {
        method: 'PUT',
        body: { operacionId: id },
        token: c.options.config.SERVICE_TOKEN,
      };
    assert.equal((await request(c, path, headers)).status, 503);
    c.guards.set(stay, id);
    assert.equal((await request(c, path, headers)).status, 409);
    c.guards.delete(stay);
  });
  test(`${name}: liberar turno antiguo de cuenta pagada conserva cargos y replay`, async () => {
    const c = context(),
      b = await book(c, {
        fecha: new Date(Date.parse(start) + 5 * 86400000)
          .toISOString()
          .slice(0, 10),
      }),
      key = randomUUID(),
      before = c.ledger.size;
    assert.equal(b.status, 201);
    c.paid = true;
    try {
      const list = await request(
        c,
        c.path + '/personal/reservas?fecha=' + b.body.fecha,
        { role: c.service === 'restaurante' ? 'RESTAURANTE' : 'SPA' },
      );
      assert.equal(list.status, 200);
      assert.equal(
        list.body.reservas.find(
          (r) => r.servicioReservaId === b.body.servicioReservaId,
        ).estadoCuenta,
        'PAGADA',
      );
      const path = c.path + '/reservas/' + b.body.servicioReservaId;
      const result = await request(c, path, {
        method: 'DELETE',
        idempotency: key,
      });
      assert.equal(result.status, 200);
      assert.equal(result.body.estado, 'CANCELADA');
      assert.equal(
        (await request(c, path, { method: 'DELETE', idempotency: key })).body
          .estado,
        'CANCELADA',
      );
      assert.equal(c.ledger.size, before);
    } finally {
      c.paid = false;
    }
  });
  test(`${name}: resumen de cierre usa datos propios y exige identidad interna`, async () => {
    const c = context(),
      path = `/api/v1/interno/${name}/estadias/${stay}/cierre`;
    assert.equal((await request(c, path)).status, 401);
    const result = await request(c, path, {
      token: c.options.config.SERVICE_TOKEN,
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.reservaId, stay);
    assert.equal(result.body.servicio, name);
    assert.ok(result.body.cantidadPendientes > 0);
    assert.ok(
      result.body.turnos.every(
        (t) => !['CANCELADA', 'FALLIDA'].includes(t.estado),
      ),
    );
  });
}
after(async () => {
  for (const c of contexts) {
    await new Promise((r) => c.server.close(r));
    await (c.db.end?.() ?? c.db.close());
  }
});
