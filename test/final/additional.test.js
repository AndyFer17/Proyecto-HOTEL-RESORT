import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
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
  stay = randomUUID();
const start = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
const end = new Date(Date.now() + 94 * 86400000).toISOString().slice(0, 10);
const contexts = [];
let tokens, bearer, key;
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
  bearer = await sign(user);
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
      lost: false,
      unavailable: false,
      paid: false,
    };
    c.call = async (url, path, opts) => {
      if (url === 'http://reservas.test')
        return {
          body: {
            reservaId: stay,
            huespedId: user,
            estado: 'CONFIRMADA',
            desde: start,
            hasta: end,
          },
        };
      if (c.unavailable)
        throw new AppError(503, 'DEPENDENCIA_CAIDA', 'No disponible.');
      if (!c.ledger.has(opts.key)) {
        if (c.paid) throw new AppError(409, 'CUENTA_PAGADA', 'Ya pagada.');
        c.ledger.set(opts.key, { cargoId: randomUUID(), ...opts.body });
      }
      if (c.lost) {
        c.lost = false;
        throw new AppError(503, 'RESPUESTA_PERDIDA', 'Respuesta perdida.');
      }
      return { body: c.ledger.get(opts.key) };
    };
    c.options = {
      service,
      db,
      tokens,
      config: {
        RESERVAS_URL: 'http://reservas.test',
        PAGOS_URL: 'http://pagos.test',
        SERVICE_TOKEN: 'solo-pruebas-token-interno-0123456789',
      },
      call: c.call,
      logger: { info() {}, error() {} },
    };
    c.app = createAdditionalApp(c.options);
    c.server = c.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => c.server.once('listening', resolve));
    c.base = `http://127.0.0.1:${c.server.address().port}`;
    c.path = `/api/v1/${service}`;
    c.items = (
      await (await fetch(c.base + c.path + '/catalogo')).json()
    ).servicios;
    contexts.push(c);
  }
});
async function sign(sub) {
  return new SignJWT({ rol: 'HUESPED' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer('resort-clientes')
    .setAudience('resort-api')
    .setIssuedAt()
    .setExpirationTime('15m')
    .setJti(randomUUID())
    .sign(key);
}
async function request(
  c,
  input,
  { token = bearer, idempotency = randomUUID() } = {},
) {
  const r = await fetch(c.base + c.path + '/reservas', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Idempotency-Key': idempotency,
    },
    body: JSON.stringify(input),
  });
  return { status: r.status, body: await r.json() };
}
const input = (c, extra = {}) => ({
  reservaId: stay,
  servicioId: c.items[0].servicioId,
  fecha: start,
  hora: c.service === 'restaurante' ? '12:00' : '10:00',
  personas: 1,
  ...extra,
});

for (const name of ['restaurante', 'spa-actividades']) {
  const context = () => contexts.find((c) => c.service === name);
  test(`${name}: exige JWT y propiedad de estadia`, async () => {
    const c = context();
    assert.equal((await request(c, input(c), { token: null })).status, 401);
    assert.equal(
      (await request(c, input(c), { token: await sign(other) })).status,
      403,
    );
  });
  test(`${name}: rechaza precio, propietario y fecha fuera de estadia`, async () => {
    const c = context();
    assert.equal((await request(c, input(c, { total: '0.01' }))).status, 400);
    assert.equal((await request(c, input(c, { huespedId: user }))).status, 400);
    assert.equal((await request(c, input(c, { fecha: end }))).status, 422);
  });
  test(`${name}: precio de catalogo, cargo unico y replay despues de pago`, async () => {
    const c = context(),
      idempotency = randomUUID(),
      data = input(c);
    const one = await request(c, data, { idempotency });
    assert.equal(one.status, 201);
    assert.equal(one.body.total, c.items[0].precio);
    assert.equal(one.body.estado, 'CONFIRMADA');
    c.paid = true;
    const replay = await request(c, data, { idempotency });
    assert.equal(replay.status, 201);
    assert.equal(replay.body.servicioReservaId, one.body.servicioReservaId);
    c.paid = false;
    assert.equal(
      (await request(c, { ...data, personas: 2 }, { idempotency })).status,
      409,
    );
    const own = await fetch(
      c.base + c.path + '/reservas/' + one.body.servicioReservaId,
      { headers: { Authorization: `Bearer ${await sign(other)}` } },
    );
    assert.equal(own.status, 403);
  });
  test(`${name}: respuesta perdida conserva identidad al recuperar con nueva instancia`, async () => {
    const c = context();
    c.lost = true;
    const before = c.ledger.size;
    const pending = await request(
      c,
      input(c, {
        fecha: new Date(Date.parse(start) + 86400000)
          .toISOString()
          .slice(0, 10),
      }),
    );
    assert.equal(pending.status, 202);
    await c.db.query(
      `UPDATE ${c.schema}.reservas SET lease_hasta=NULL WHERE id=$1`,
      [pending.body.servicioReservaId],
    );
    const restarted = createAdditionalApp(c.options);
    await restarted.locals.recover();
    const row = (
      await c.db.query(`SELECT estado FROM ${c.schema}.reservas WHERE id=$1`, [
        pending.body.servicioReservaId,
      ])
    ).rows[0];
    assert.equal(row.estado, 'CONFIRMADA');
    assert.equal(c.ledger.size, before + 1);
  });
  test(`${name}: dependencia caida no reporta exito y recupera tras disponibilidad`, async () => {
    const c = context();
    c.unavailable = true;
    const pending = await request(
      c,
      input(c, {
        fecha: new Date(Date.parse(start) + 2 * 86400000)
          .toISOString()
          .slice(0, 10),
      }),
    );
    assert.equal(pending.status, 202);
    c.unavailable = false;
    await c.db.query(
      `UPDATE ${c.schema}.reservas SET lease_hasta=NULL WHERE id=$1`,
      [pending.body.servicioReservaId],
    );
    await c.app.locals.recover();
    assert.equal(
      (
        await c.db.query(
          `SELECT estado FROM ${c.schema}.reservas WHERE id=$1`,
          [pending.body.servicioReservaId],
        )
      ).rows[0].estado,
      'CONFIRMADA',
    );
  });
  test(`${name}: pago previo rechaza cargo y libera cupo`, async () => {
    const c = context();
    c.paid = true;
    const rejected = await request(c, input(c));
    assert.equal(rejected.status, 409);
    assert.equal(rejected.body.estado, 'FALLIDA');
    c.paid = false;
  });
  test(`${name}: cupos transaccionales ante reservas concurrentes`, async () => {
    const c = context(),
      fecha = new Date(Date.parse(start) + 3 * 86400000)
        .toISOString()
        .slice(0, 10);
    const count = c.items[0].capacidad <= 12 ? c.items[0].capacidad : 12;
    const results = await Promise.all([
      request(c, input(c, { fecha, personas: count })),
      request(c, input(c, { fecha, personas: count })),
    ]);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 1);
  });
}
after(async () => {
  for (const c of contexts) {
    await new Promise((resolve) => c.server.close(resolve));
    await (c.db.end?.() ?? c.db.close());
  }
});
