import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPendingResolver } from '../../services/pagos-notificaciones/src/checkout.js';
const id = randomUUID();
const config = {
  RESTAURANTE_URL: 'http://restaurant.test',
  SPA_URL: 'http://spa.test',
  SERVICE_TOKEN: 'solo-prueba-cierre-no-real',
};
const response = (service) => ({
  reservaId: id,
  servicio: service,
  cantidadPendientes: 0,
  turnos: [],
});

test('cierre: agrega contratos HTTP de ambos dominios sin consultar bases ajenas', async () => {
  const calls = [];
  const resolve = createPendingResolver(config, async (base, path, opts) => {
    calls.push({ base, path, opts });
    return {
      body: response(
        base === config.RESTAURANTE_URL ? 'restaurante' : 'spa-actividades',
      ),
    };
  });
  assert.deepEqual(await resolve(id, 'traza-de-prueba'), {
    cantidadPendientes: 0,
    turnos: [],
  });
  assert.equal(calls.length, 2);
  assert.ok(
    calls.every(
      (c) =>
        c.opts.token === config.SERVICE_TOKEN && c.path.endsWith('/cierre'),
    ),
  );
});

test('cierre: respuesta equivocada o incompleta falla de forma cerrada', async () => {
  for (const invalid of [
    {},
    { ...response('restaurante'), reservaId: randomUUID() },
    { ...response('restaurante'), cantidadPendientes: 1 },
    { ...response('restaurante'), cantidadPendientes: -1 },
  ]) {
    const resolve = createPendingResolver(config, async () => ({
      body: invalid,
    }));
    await assert.rejects(
      resolve(id),
      (e) => e.status === 503 && e.code === 'CIERRE_NO_VERIFICADO',
    );
  }
});
