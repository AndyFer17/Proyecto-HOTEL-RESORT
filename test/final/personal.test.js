import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createPool } from '../../services/shared/database.js';
import { createTokens } from '../../services/clientes/src/security/tokens.js';
import { hashPassword } from '../../services/clientes/src/security/passwords.js';
import { createApp } from '../../services/clientes/src/app.js';
import { migrate } from '../../services/clientes/src/migrate.js';
const config = {
  SERVICE_TOKEN: 'solo-pruebas-personal-token-seguro-0123456789',
  JWT_ISSUER: 'resort-clientes',
  JWT_AUDIENCE: 'resort-api',
  JWT_TTL_SECONDS: 900,
};
let db, server, base, tokens, admin, guest, employee;
async function request(
  path,
  { method = 'GET', body, token = admin, key = randomUUID() } = {},
) {
  const r = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': key,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, body: await r.json() };
}
before(async () => {
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  Object.assign(config, {
    JWT_PRIVATE_KEY_BASE64: Buffer.from(pair.privateKey).toString('base64'),
    JWT_PUBLIC_KEY_BASE64: Buffer.from(pair.publicKey).toString('base64'),
  });
  db = process.env.TEST_DATABASE_URL
    ? createPool(process.env.TEST_DATABASE_URL)
    : new PGlite();
  await migrate(db);
  tokens = await createTokens(config);
  const a = { clienteId: randomUUID(), rol: 'ADMIN', versionAuth: 1 };
  await db.query(
    'INSERT INTO clientes.huespedes(cliente_id,nombre,email,password_hash,rol) VALUES($1,$2,$3,$4,$5)',
    [
      a.clienteId,
      'Administrador',
      `admin-${randomUUID()}@example.com`,
      await hashPassword('Clave-temporal-pruebas!'),
      a.rol,
    ],
  );
  admin = await tokens.issue(a);
  guest = await tokens.issue({ clienteId: randomUUID(), rol: 'HUESPED' });
  const app = await createApp({
    db,
    tokens,
    config,
    authLimit: 200,
    logger: { info() {}, error() {} },
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test('personal: huésped no administra roles ni accede a monitoreo', async () => {
  assert.equal(
    (await request('/api/v1/personal', { token: guest })).status,
    403,
  );
  assert.equal(
    (await request('/api/v1/operacion/estado', { token: guest })).status,
    403,
  );
});
test('personal: alta ADMIN idempotente no expone hash ni clave y rechaza cambio de cuerpo', async () => {
  const body = {
      nombre: 'Atención de prueba',
      email: `staff-${randomUUID()}@example.com`,
      password: 'Una-clave-aleatoria-2026!',
      rol: 'RESTAURANTE',
    },
    key = randomUUID();
  const one = await request('/api/v1/personal', { method: 'POST', body, key });
  assert.equal(one.status, 201);
  employee = one.body;
  assert.equal(employee.rol, 'RESTAURANTE');
  assert.equal(JSON.stringify(one).includes(body.password), false);
  assert.equal(one.body.password_hash, undefined);
  assert.deepEqual(
    (await request('/api/v1/personal', { method: 'POST', body, key })).body,
    employee,
  );
  assert.equal(
    (
      await request('/api/v1/personal', {
        method: 'POST',
        body: { ...body, rol: 'ADMIN' },
        key,
      })
    ).status,
    409,
  );
  const login = await request('/api/v1/auth/login', {
    method: 'POST',
    body: { email: body.email, password: body.password },
  });
  assert.equal(login.status, 200);
  employee.token = login.body.accessToken;
});
test('personal: baja revoca token vigente inmediatamente y persiste auditoría', async () => {
  const endpoint = '/api/v1/interno/personal/verificar',
    opts = {
      method: 'POST',
      token: config.SERVICE_TOKEN,
      body: { token: employee.token },
    };
  assert.equal((await request(endpoint, opts)).body.activo, true);
  const key = randomUUID(),
    body = { rol: 'SPA', activo: false };
  assert.equal(
    (
      await request('/api/v1/personal/' + employee.empleadoId, {
        method: 'PATCH',
        body,
        key,
      })
    ).status,
    200,
  );
  assert.equal((await request(endpoint, opts)).body.activo, false);
  assert.equal(
    (
      await request('/api/v1/personal/' + employee.empleadoId, {
        method: 'PATCH',
        body,
        key,
      })
    ).status,
    200,
  );
  const rows = await db.query(
    'SELECT accion FROM clientes.auditoria_personal WHERE empleado=$1',
    [employee.empleadoId],
  );
  assert.equal(rows.rows.length, 2);
});
test('personal: administrador no se desactiva a sí mismo', async () => {
  const a = await tokens.verify(admin);
  assert.equal(
    (
      await request('/api/v1/personal/' + a.sub, {
        method: 'PATCH',
        body: { activo: false, rol: 'ADMIN' },
      })
    ).status,
    409,
  );
});
test('métricas: rutas internas protegidas y sin correos, JWT ni contraseñas', async () => {
  assert.equal(
    (await request('/api/v1/interno/metricas', { token: guest })).status,
    401,
  );
  const r = await request('/api/v1/interno/metricas', {
    token: config.SERVICE_TOKEN,
  });
  assert.equal(r.status, 200);
  assert.ok(r.body.rutas.length > 0);
  assert.equal(JSON.stringify(r.body).includes(employee.email), false);
  assert.equal(JSON.stringify(r.body).includes(employee.token), false);
});
after(async () => {
  await new Promise((r) => server.close(r));
  await (db.end?.() ?? db.close());
});
