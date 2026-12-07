import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  createHttpApp,
  finishApp,
  parse,
  requireJson,
  idempotencyKey,
} from './http.js';
import { authenticate } from './security.js';
import { withTransaction } from './database.js';
import { callService } from './client.js';
import { AppError } from './errors.js';
import { parseMoney, formatMoney } from './money.js';

// Identificadores SQL cerrados. Cada proceso recibe solo la base de su dominio.
export const additionalSpecs = Object.freeze({
  restaurante: {
    schema: 'restaurante',
    prefix: 'RESTAURANTE',
    port: 3005,
    origin: 'RESTAURANTE',
  },
  'spa-actividades': {
    schema: 'spa',
    prefix: 'SPA',
    port: 3006,
    origin: 'SPA_ACTIVIDADES',
  },
});
const uuid = z.string().uuid();
const date = z.iso.date();
const bookingInput = z
  .object({
    reservaId: uuid,
    servicioId: uuid,
    fecha: date,
    hora: z.enum(['10:00', '12:00', '14:00', '16:00', '19:00']),
    personas: z.number().int().min(1).max(12),
  })
  .strict();
const fingerprint = (v) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
const map = (r) => ({
  servicioReservaId: r.id,
  reservaId: r.reserva_id,
  huespedId: r.huesped_id,
  servicioId: r.servicio_id,
  fecha: String(r.fecha).slice(0, 10),
  hora: r.hora,
  personas: r.personas,
  total: r.total,
  moneda: 'PEN',
  estado: r.estado,
  cargoId: r.cargo_id,
  ...(r.error_codigo ? { codigo: r.error_codigo } : {}),
});

export function createAdditionalApp({
  service,
  db,
  tokens,
  config,
  logger = console,
  call = callService,
}) {
  const spec = additionalSpecs[service];
  if (!spec) throw new Error('Dominio adicional desconocido.');
  const s = spec.schema,
    base = `/api/v1/${service}`;
  const app = createHttpApp({ service, logger });
  const auth = authenticate(tokens);
  async function reservation(id, traceId) {
    const { body } = await call(
      config.RESERVAS_URL,
      `/api/v1/interno/reservas/${id}/titular`,
      { token: config.SERVICE_TOKEN, traceId },
    );
    if (
      !uuid.safeParse(body?.huespedId).success ||
      body.reservaId !== id ||
      !date.safeParse(body.desde).success ||
      !date.safeParse(body.hasta).success
    )
      throw new AppError(
        503,
        'CONTRATO_INVALIDO',
        'No se pudo validar la estadia.',
      );
    return body;
  }
  async function checkStay(input, user, traceId) {
    const r = await reservation(input.reservaId, traceId);
    if (r.huespedId !== user)
      throw new AppError(
        403,
        'SIN_PERMISO',
        'La estadia pertenece a otro huesped.',
      );
    if (r.estado !== 'CONFIRMADA')
      throw new AppError(
        409,
        'ESTADIA_NO_ACTIVA',
        'Se requiere una estadia confirmada.',
      );
    if (
      input.fecha < r.desde ||
      input.fecha >= r.hasta ||
      input.fecha < new Date().toISOString().slice(0, 10)
    )
      throw new AppError(
        422,
        'FECHA_FUERA_ESTADIA',
        'El turno debe estar dentro de la estadia y no en el pasado.',
      );
  }
  const read = async (id) =>
    (
      await db.query(`SELECT *,total::text FROM ${s}.reservas WHERE id=$1`, [
        id,
      ])
    ).rows[0];
  async function owned(id, user) {
    const row = await read(id);
    if (!row)
      throw new AppError(
        404,
        'TURNO_NO_ENCONTRADO',
        'No se encontro el turno.',
      );
    if (row.huesped_id !== user)
      throw new AppError(
        403,
        'SIN_PERMISO',
        'El turno pertenece a otro huesped.',
      );
    return row;
  }
  async function processOne(id) {
    const lease = randomUUID();
    const row = (
      await db.query(
        `UPDATE ${s}.reservas SET lease=$2,lease_hasta=now()+interval '30 seconds'
      WHERE id=$1 AND estado='PENDIENTE' AND (lease_hasta IS NULL OR lease_hasta<now())
      RETURNING *,total::text`,
        [id, lease],
      )
    ).rows[0];
    if (!row) return;
    try {
      await checkStay(
        { reservaId: row.reserva_id, fecha: row.fecha },
        row.huesped_id,
        row.trace_id,
      );
      const result = await call(config.PAGOS_URL, '/api/v1/interno/cargos', {
        method: 'POST',
        key: row.id,
        token: config.SERVICE_TOKEN,
        traceId: row.trace_id,
        body: {
          reservaId: row.reserva_id,
          origen: spec.origin,
          origenId: row.id,
          concepto: row.concepto,
          monto: row.total,
          moneda: 'PEN',
        },
      });
      if (!uuid.safeParse(result.body?.cargoId).success)
        throw new AppError(
          503,
          'CARGO_INVALIDO',
          'No se pudo confirmar el cargo.',
        );
      await db.query(
        `UPDATE ${s}.reservas SET estado='CONFIRMADA',cargo_id=$3,lease=NULL,lease_hasta=NULL
        WHERE id=$1 AND lease=$2`,
        [id, lease, result.body.cargoId],
      );
    } catch (error) {
      const failed =
        error instanceof AppError &&
        [400, 403, 404, 409, 422].includes(error.status);
      await db.query(
        `UPDATE ${s}.reservas SET estado=$3,error_codigo=$4,error_http=$5,
        lease=NULL,lease_hasta=CASE WHEN $3='PENDIENTE' THEN now()+interval '2 seconds' ELSE NULL END
        WHERE id=$1 AND lease=$2`,
        [
          id,
          lease,
          failed ? 'FALLIDA' : 'PENDIENTE',
          failed ? error.code : null,
          failed ? error.status : null,
        ],
      );
      if (!failed)
        logger.error(
          JSON.stringify({
            servicio: service,
            codigo: 'TURNO_REINTENTO',
            traceId: row.trace_id,
          }),
        );
    }
  }
  let running = false;
  async function recover() {
    if (running) return;
    running = true;
    try {
      const rows = (
        await db.query(`SELECT id FROM ${s}.reservas WHERE estado='PENDIENTE'
        AND (lease_hasta IS NULL OR lease_hasta<now()) ORDER BY creada_en LIMIT 10`)
      ).rows;
      for (const row of rows) await processOne(row.id);
    } finally {
      running = false;
    }
  }
  app.locals.recover = recover;
  app.get('/health/live', (req, res) =>
    res.json({ servicio: service, estado: 'OK' }),
  );
  app.get('/health/ready', async (req, res) => {
    try {
      await db.query(`SELECT id FROM ${s}.catalogo LIMIT 1`);
    } catch {
      throw new AppError(
        503,
        'NO_DISPONIBLE',
        'La persistencia no esta disponible.',
      );
    }
    res.json({ servicio: service, estado: 'OK' });
  });
  app.get(`${base}/catalogo`, async (req, res) => {
    res.json({
      servicios: (
        await db.query(`SELECT id AS "servicioId",nombre,precio::text,
      capacidad,horarios FROM ${s}.catalogo ORDER BY nombre`)
      ).rows,
      moneda: 'PEN',
    });
  });
  app.get(`${base}/disponibilidad`, async (req, res) => {
    const q = parse(
      z.object({ servicioId: uuid, fecha: date }).strict(),
      req.query,
    );
    const item = (
      await db.query(`SELECT * FROM ${s}.catalogo WHERE id=$1`, [q.servicioId])
    ).rows[0];
    if (!item)
      throw new AppError(
        404,
        'SERVICIO_NO_ENCONTRADO',
        'El servicio no existe.',
      );
    const used = (
      await db.query(
        `SELECT hora,sum(personas)::int AS usados FROM ${s}.reservas
      WHERE servicio_id=$1 AND fecha=$2 AND estado IN ('PENDIENTE','CONFIRMADA') GROUP BY hora`,
        [q.servicioId, q.fecha],
      )
    ).rows;
    res.json({
      servicioId: q.servicioId,
      fecha: q.fecha,
      turnos: item.horarios.map((hora) => ({
        hora,
        disponibles:
          item.capacidad - (used.find((x) => x.hora === hora)?.usados ?? 0),
      })),
    });
  });
  app.get(`${base}/reservas/:id`, auth, async (req, res) =>
    res.json(map(await owned(parse(uuid, req.params.id), req.identity.sub))),
  );
  app.post(`${base}/reservas`, auth, requireJson, async (req, res) => {
    const input = parse(bookingInput, req.body),
      key = idempotencyKey(req),
      hash = fingerprint(input),
      user = req.identity.sub;
    let row = (
      await db.query(
        `SELECT *,total::text FROM ${s}.reservas WHERE huesped_id=$1 AND clave=$2`,
        [user, key],
      )
    ).rows[0];
    if (!row) {
      await checkStay(input, user, req.traceId);
      row = await withTransaction(db, async (tx) => {
        // Bloquea el catalogo antes de contar cupos e insertar; protege concurrencia.
        const item = (
          await tx.query(
            `SELECT *,precio::text FROM ${s}.catalogo WHERE id=$1 FOR UPDATE`,
            [input.servicioId],
          )
        ).rows[0];
        const prior = (
          await tx.query(
            `SELECT *,total::text FROM ${s}.reservas WHERE huesped_id=$1 AND clave=$2`,
            [user, key],
          )
        ).rows[0];
        if (prior) return prior;
        if (!item)
          throw new AppError(
            404,
            'SERVICIO_NO_ENCONTRADO',
            'El servicio no existe.',
          );
        if (!item.horarios.includes(input.hora))
          throw new AppError(
            422,
            'HORARIO_INVALIDO',
            'El horario no pertenece al catalogo.',
          );
        const used = (
          await tx.query(
            `SELECT coalesce(sum(personas),0)::int AS usados FROM ${s}.reservas
          WHERE servicio_id=$1 AND fecha=$2 AND hora=$3 AND estado IN ('PENDIENTE','CONFIRMADA')`,
            [input.servicioId, input.fecha, input.hora],
          )
        ).rows[0].usados;
        if (used + input.personas > item.capacidad)
          throw new AppError(409, 'SIN_CUPO', 'No hay cupo para ese turno.');
        const total = formatMoney(
          parseMoney(item.precio) * BigInt(input.personas),
        );
        return (
          await tx.query(
            `INSERT INTO ${s}.reservas(id,reserva_id,huesped_id,servicio_id,fecha,hora,personas,total,concepto,clave,huella,trace_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8::numeric,$9,$10,$11,$12) RETURNING *,total::text`,
            [
              randomUUID(),
              input.reservaId,
              user,
              input.servicioId,
              input.fecha,
              input.hora,
              input.personas,
              total,
              item.nombre + ' (' + input.personas + ' personas)',
              key,
              hash,
              req.traceId,
            ],
          )
        ).rows[0];
      }).catch(async (error) => {
        if (error.code !== '23505') throw error;
        const replay = (
          await db.query(
            `SELECT *,total::text FROM ${s}.reservas WHERE huesped_id=$1 AND clave=$2`,
            [user, key],
          )
        ).rows[0];
        if (!replay) throw error;
        return replay;
      });
    }
    if (row.huella !== hash)
      throw new AppError(
        409,
        'IDEMPOTENCIA_CONFLICTO',
        'La clave ya se uso con otros datos.',
      );
    if (row.estado === 'PENDIENTE') {
      await processOne(row.id);
      row = await read(row.id);
    }
    const result = map(row);
    if (row.estado === 'FALLIDA')
      return res.status(row.error_http ?? 409).json({
        codigo: row.error_codigo,
        mensaje: 'No se pudo confirmar el turno.',
        traceId: req.traceId,
        ...result,
      });
    res
      .location(`${base}/reservas/${row.id}`)
      .status(row.estado === 'CONFIRMADA' ? 201 : 202)
      .json(result);
  });
  return finishApp(app, { logger });
}
