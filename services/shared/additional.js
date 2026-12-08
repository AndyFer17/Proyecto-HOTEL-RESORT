import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  createHttpApp,
  finishApp,
  parse,
  requireJson,
  idempotencyKey,
} from './http.js';
import { authenticate, serviceAuth, staffAuth } from './security.js';
import { withTransaction } from './database.js';
import { callService } from './client.js';
import { AppError } from './errors.js';
import { parseMoney, formatMoney } from './money.js';
import { stepKey } from './keys.js';

export const additionalSpecs = Object.freeze({
  restaurante: {
    schema: 'restaurante',
    prefix: 'RESTAURANTE',
    port: 3005,
    origin: 'RESTAURANTE',
    role: 'RESTAURANTE',
  },
  'spa-actividades': {
    schema: 'spa',
    prefix: 'SPA',
    port: 3006,
    origin: 'SPA_ACTIVIDADES',
    role: 'SPA',
  },
});
const uuid = z.string().uuid(),
  date = z.iso.date();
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
  fecha: r.fecha,
  hora: r.hora,
  personas: r.personas,
  total: r.total,
  totalEstimado: r.total,
  moneda: 'PEN',
  estado: r.estado,
  cargoId: r.cargo_id,
  detalleConsumo: r.detalle_consumo,
  ...(r.error_codigo ? { codigo: r.error_codigo } : {}),
});
const definitive = (e) =>
  e instanceof AppError &&
  [400, 403, 404, 409, 422].includes(e.status) &&
  !['CUENTA_EN_OPERACION', 'OPERACION_CONFLICTO'].includes(e.code);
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
    base = `/api/v1/${service}`,
    app = createHttpApp({ service, logger });
  app.locals.serviceToken = config.SERVICE_TOKEN;
  const auth = authenticate(tokens),
    internal = serviceAuth(config.SERVICE_TOKEN),
    staff = staffAuth(tokens, config, [spec.role, 'ADMIN'], call);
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
        'No se encontró el turno.',
      );
    if (row.huesped_id !== user)
      throw new AppError(
        403,
        'SIN_PERMISO',
        'El turno pertenece a otro huésped.',
      );
    return row;
  }
  async function checkStay(input, user, traceId, allowPast = false) {
    const { body: r } = await call(
      config.RESERVAS_URL,
      `/api/v1/interno/reservas/${input.reservaId}/titular`,
      { token: config.SERVICE_TOKEN, traceId },
    );
    if (
      !uuid.safeParse(r?.huespedId).success ||
      r.reservaId !== input.reservaId ||
      !date.safeParse(r.desde).success ||
      !date.safeParse(r.hasta).success
    )
      throw new AppError(
        503,
        'CONTRATO_INVALIDO',
        'No se pudo validar la estadía.',
      );
    if (r.huespedId !== user)
      throw new AppError(
        403,
        'SIN_PERMISO',
        'La estadía pertenece a otro huésped.',
      );
    if (r.estado !== 'CONFIRMADA')
      throw new AppError(
        409,
        'ESTADIA_NO_ACTIVA',
        'Se requiere estadía confirmada.',
      );
    if (
      input.fecha < r.desde ||
      input.fecha >= r.hasta ||
      (!allowPast && input.fecha < new Date().toISOString().slice(0, 10))
    )
      throw new AppError(
        422,
        'FECHA_FUERA_ESTADIA',
        'El turno debe estar dentro de la estadía y no en el pasado.',
      );
  }
  const operation = async (id) =>
    (await db.query(`SELECT * FROM ${s}.operaciones WHERE id=$1`, [id]))
      .rows[0];
  async function advance(op, phase, context = op.contexto) {
    return (
      await db.query(
        `UPDATE ${s}.operaciones SET fase=$3,contexto=$4::jsonb WHERE id=$1 AND lease=$2 RETURNING *`,
        [op.id, op.lease, phase, JSON.stringify(context)],
      )
    ).rows[0];
  }
  async function remote(op, path, { method = 'POST', body } = {}) {
    return call(config.PAGOS_URL, path, {
      method,
      body,
      key: stepKey(op.id, op.fase),
      token: config.SERVICE_TOKEN,
      traceId: op.trace_id,
    });
  }
  async function finish(op) {
    await withTransaction(db, async (tx) => {
      const locked = (
        await tx.query(
          `SELECT * FROM ${s}.operaciones WHERE id=$1 AND lease=$2 FOR UPDATE`,
          [op.id, op.lease],
        )
      ).rows[0];
      if (!locked) return;
      const error = op.contexto.error;
      const state = error && op.accion === 'RESERVAR' ? 'FALLIDA' : null;
      await tx.query(
        `UPDATE ${s}.reservas SET estado=coalesce($2,estado),cargo_id=coalesce($3,cargo_id),detalle_consumo=coalesce($4::jsonb,detalle_consumo),error_codigo=$5,error_http=$6 WHERE id=$1`,
        [
          op.turno_id,
          state,
          null,
          null,
          error?.codigo ?? null,
          error?.status ?? null,
        ],
      );
      await tx.query(
        `UPDATE ${s}.operaciones SET estado=$3,lease=NULL,lease_hasta=NULL WHERE id=$1 AND lease=$2`,
        [op.id, op.lease, error ? 'FALLIDA' : 'COMPLETA'],
      );
      await tx.query(
        `INSERT INTO ${s}.auditoria(id,turno_id,actor,accion,trace_id) VALUES($1,$2,$3,$4,$5)`,
        [
          randomUUID(),
          op.turno_id,
          op.actor,
          error ? 'RECHAZADA' : op.accion,
          op.trace_id,
        ],
      );
    });
  }
  async function processOne(id) {
    let op = (
      await db.query(
        `UPDATE ${s}.operaciones SET lease=$2,lease_hasta=now()+interval '30 seconds' WHERE id=$1 AND estado='PENDIENTE' AND (lease_hasta IS NULL OR lease_hasta<now()) RETURNING *`,
        [id, randomUUID()],
      )
    ).rows[0];
    if (!op) return;
    try {
      for (let i = 0; i < 8; i++) {
        const row = await read(op.turno_id);
        if (op.fase === 'LEGADO') {
          // Finaliza operaciones publicadas por v1 con su identidad y contrato originales.
          try {
            const { body } = await call(
              config.PAGOS_URL,
              '/api/v1/interno/cargos',
              {
                method: 'POST',
                key: row.id,
                token: config.SERVICE_TOKEN,
                traceId: op.trace_id,
                body: {
                  reservaId: row.reserva_id,
                  origen: spec.origin,
                  origenId: row.id,
                  concepto: row.concepto,
                  monto: row.total,
                  moneda: 'PEN',
                },
              },
            );
            if (!uuid.safeParse(body?.cargoId).success)
              throw new AppError(503, 'CARGO_INVALIDO', 'Respuesta inválida.');
            await withTransaction(db, async (tx) => {
              await tx.query(
                `UPDATE ${s}.reservas SET estado='CONSUMIDA',cargo_id=$2 WHERE id=$1`,
                [row.id, body.cargoId],
              );
              await tx.query(
                `UPDATE ${s}.operaciones SET fase='FINALIZAR' WHERE id=$1 AND lease=$2`,
                [op.id, op.lease],
              );
            });
            op = await operation(op.id);
          } catch (e) {
            if (!definitive(e)) throw e;
            op = await advance(op, 'FINALIZAR', {
              error: { status: e.status, codigo: e.code },
            });
          }
        } else if (op.fase === 'BLOQUEAR') {
          try {
            await remote(
              op,
              `/api/v1/interno/cuentas/${row.reserva_id}/operacion`,
              {
                method: 'PUT',
                body: {
                  operacionId: op.id,
                  permitirConsumos: true,
                  ...(op.accion === 'CANCELAR' && op.entrada.soloLiberarTurno
                    ? { soloLiberarTurno: true }
                    : {}),
                },
              },
            );
            op = await advance(op, 'VALIDAR');
          } catch (e) {
            if (!definitive(e)) throw e;
            op = await advance(op, 'FINALIZAR', {
              error: { status: e.status, codigo: e.code },
            });
          }
        } else if (op.fase === 'VALIDAR') {
          try {
            await checkStay(
              { reservaId: row.reserva_id, fecha: row.fecha },
              row.huesped_id,
              op.trace_id,
              op.accion !== 'RESERVAR',
            );
            if (op.accion !== 'RESERVAR' && row.estado !== 'CONFIRMADA')
              throw new AppError(
                409,
                'TURNO_NO_MODIFICABLE',
                'Solo se modifica un turno reservado sin consumo.',
              );
            op = await advance(
              op,
              op.accion === 'CONSUMIR' ? 'CARGAR' : 'PREPARAR_LIBERACION',
            );
          } catch (e) {
            if (!definitive(e)) throw e;
            op = await advance(op, 'PREPARAR_LIBERACION', {
              error: { status: e.status, codigo: e.code },
            });
          }
        } else if (op.fase === 'CARGAR') {
          try {
            const { body } = await remote(op, '/api/v1/interno/cargos', {
              body: {
                reservaId: row.reserva_id,
                origen: spec.origin,
                origenId: row.id,
                concepto: op.entrada.concepto,
                monto: op.entrada.total,
                moneda: 'PEN',
                operacionId: op.id,
              },
            });
            if (!uuid.safeParse(body?.cargoId).success)
              throw new AppError(
                503,
                'CARGO_INVALIDO',
                'No se confirmó el cargo.',
              );
            op = await advance(op, 'PREPARAR_LIBERACION', {
              cargoId: body.cargoId,
            });
          } catch (e) {
            if (!definitive(e)) throw e;
            op = await advance(op, 'PREPARAR_LIBERACION', {
              error: { status: e.status, codigo: e.code },
            });
          }
        } else if (op.fase === 'PREPARAR_LIBERACION') {
          // Persistir el efecto local antes de liberar el guard evita pago/cancelación intercalados.
          await withTransaction(db, async (tx) => {
            const owner = (
              await tx.query(
                `SELECT id FROM ${s}.operaciones WHERE id=$1 AND lease=$2 FOR UPDATE`,
                [op.id, op.lease],
              )
            ).rows[0];
            if (!owner)
              throw new AppError(
                503,
                'LEASE_VENCIDO',
                'La operación fue retomada por otro worker.',
              );
            await tx.query(
              `UPDATE ${s}.reservas SET estado=$2,cargo_id=coalesce($3,cargo_id),detalle_consumo=coalesce($4::jsonb,detalle_consumo) WHERE id=$1`,
              [
                row.id,
                op.contexto.error
                  ? row.estado
                  : {
                      RESERVAR: 'CONFIRMADA',
                      CONSUMIR: 'CONSUMIDA',
                      CANCELAR: 'CANCELADA',
                    }[op.accion],
                op.contexto.cargoId ?? null,
                op.accion === 'CONSUMIR' && !op.contexto.error
                  ? JSON.stringify(op.entrada)
                  : null,
              ],
            );
            await tx.query(
              `UPDATE ${s}.operaciones SET fase='DESBLOQUEAR' WHERE id=$1 AND lease=$2`,
              [op.id, op.lease],
            );
          });
          op = await operation(op.id);
        } else if (op.fase === 'DESBLOQUEAR') {
          await remote(
            op,
            `/api/v1/interno/cuentas/${row.reserva_id}/operacion/${op.id}`,
            { method: 'DELETE' },
          );
          op = await advance(op, 'FINALIZAR');
        } else if (op.fase === 'FINALIZAR') {
          await finish(op);
          return;
        } else
          throw new AppError(
            503,
            'FASE_DESCONOCIDA',
            'La operación requiere revisión.',
          );
      }
    } catch (e) {
      await db.query(
        `UPDATE ${s}.operaciones SET lease=NULL,lease_hasta=now()+interval '2 seconds' WHERE id=$1 AND lease=$2`,
        [op.id, op.lease],
      );
      logger.error(
        JSON.stringify({
          servicio: service,
          codigo: 'OPERACION_REINTENTO',
          traceId: op.trace_id,
          codigoDependencia: e instanceof AppError ? e.code : 'ERROR_INTERNO',
        }),
      );
    }
  }
  let running = false;
  app.locals.recover = async () => {
    if (running) return;
    running = true;
    try {
      for (const row of (
        await db.query(
          `SELECT id FROM ${s}.operaciones WHERE estado='PENDIENTE' AND (lease_hasta IS NULL OR lease_hasta<now()) ORDER BY creada_en LIMIT 10`,
        )
      ).rows)
        await processOne(row.id);
    } finally {
      running = false;
    }
  };
  async function respond(op, res) {
    if (op.estado === 'PENDIENTE') {
      await processOne(op.id);
      op = await operation(op.id);
    }
    const row = await read(op.turno_id);
    if (op.estado === 'FALLIDA')
      return res.status(op.contexto.error.status).json({
        codigo: op.contexto.error.codigo,
        mensaje: 'La operación no pudo completarse.',
        ...map(row),
      });
    return res
      .status(
        op.estado === 'PENDIENTE' ? 202 : op.accion === 'RESERVAR' ? 201 : 200,
      )
      .json({ ...map(row), operacionId: op.id, operacionEstado: op.estado });
  }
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
        'La persistencia no está disponible.',
      );
    }
    res.json({ servicio: service, estado: 'OK' });
  });
  // Consulta exclusivamente local: Pagos la invoca mientras posee el lock de cuenta.
  // No llamar de vuelta a Pagos aquí, para evitar un interbloqueo entre servicios.
  app.get(
    `/api/v1/interno/${service}/estadias/:id/cierre`,
    internal,
    async (req, res) => {
      const id = parse(uuid, req.params.id);
      const rows = (
        await db.query(
          `SELECT r.*,r.total::text,count(*) OVER()::int AS cantidad_pendientes
       FROM ${s}.reservas r WHERE r.reserva_id=$1 AND
       (r.estado IN ('PENDIENTE','CONFIRMADA') OR EXISTS
         (SELECT 1 FROM ${s}.operaciones o WHERE o.turno_id=r.id AND o.estado='PENDIENTE'))
       ORDER BY r.fecha,r.hora,r.id LIMIT 100`,
          [id],
        )
      ).rows;
      res.json({
        reservaId: id,
        servicio: service,
        cantidadPendientes: rows[0]?.cantidad_pendientes ?? 0,
        turnos: rows.map((r) => ({
          servicioReservaId: r.id,
          fecha: r.fecha,
          hora: r.hora,
          estado: r.estado,
          personas: r.personas,
          totalEstimado: r.total,
        })),
      });
    },
  );
  async function staffRows(rows, traceId) {
    const ids = [...new Set(rows.map((r) => r.reserva_id))];
    const states = new Map();
    for (let i = 0; i < ids.length; i += 8)
      await Promise.all(
        ids.slice(i, i + 8).map(async (id) => {
          const { body } = await call(
            config.PAGOS_URL,
            `/api/v1/interno/cuentas/${id}/estado`,
            { token: config.SERVICE_TOKEN, traceId },
          );
          if (
            body?.reservaId !== id ||
            !['ABIERTA', 'PAGADA'].includes(body?.estado) ||
            typeof body.operacionEnCurso !== 'boolean'
          )
            throw new AppError(
              503,
              'CUENTA_NO_VERIFICADA',
              'No se pudo comprobar el estado de la cuenta.',
            );
          states.set(id, body.estado);
        }),
      );
    return rows.map((r) => ({
      ...map(r),
      estadoCuenta: states.get(r.reserva_id),
    }));
  }
  app.get(`${base}/catalogo`, async (req, res) =>
    res.json({
      servicios: (
        await db.query(
          `SELECT id AS "servicioId",nombre,precio::text,capacidad,horarios FROM ${s}.catalogo ORDER BY nombre`,
        )
      ).rows,
      moneda: 'PEN',
    }),
  );
  if (service === 'restaurante')
    app.get(`${base}/menu`, async (req, res) =>
      res.json({
        productos: (
          await db.query(
            `SELECT id AS "productoId",nombre,precio::text FROM ${s}.productos ORDER BY nombre`,
          )
        ).rows,
        moneda: 'PEN',
      }),
    );
  app.get(`${base}/disponibilidad`, async (req, res) => {
    const q = parse(
        z.object({ servicioId: uuid, fecha: date }).strict(),
        req.query,
      ),
      item = (
        await db.query(`SELECT * FROM ${s}.catalogo WHERE id=$1`, [
          q.servicioId,
        ])
      ).rows[0];
    if (!item)
      throw new AppError(
        404,
        'SERVICIO_NO_ENCONTRADO',
        'El servicio no existe.',
      );
    const used = (
      await db.query(
        `SELECT hora,sum(personas)::int AS usados FROM ${s}.reservas WHERE servicio_id=$1 AND fecha=$2 AND estado IN ('PENDIENTE','CONFIRMADA','CONSUMIDA') GROUP BY hora`,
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
  app.get(`${base}/reservas`, auth, async (req, res) =>
    res.json({
      reservas: (
        await db.query(
          `SELECT *,total::text FROM ${s}.reservas WHERE huesped_id=$1 ORDER BY creada_en DESC LIMIT 100`,
          [req.identity.sub],
        )
      ).rows.map(map),
    }),
  );
  app.get(`${base}/reservas/:id`, auth, async (req, res) =>
    res.json(map(await owned(parse(uuid, req.params.id), req.identity.sub))),
  );
  app.get(`${base}/personal/reservas`, ...staff, async (req, res) => {
    const q = parse(z.object({ fecha: date }).strict(), req.query);
    res.json({
      reservas: await staffRows(
        (
          await db.query(
            `SELECT *,total::text FROM ${s}.reservas WHERE fecha=$1 ORDER BY hora,creada_en LIMIT 200`,
            [q.fecha],
          )
        ).rows,
        req.traceId,
      ),
    });
  });
  app.post(`${base}/reservas`, auth, requireJson, async (req, res) => {
    const input = parse(bookingInput, req.body),
      key = idempotencyKey(req),
      hash = fingerprint({ accion: 'RESERVAR', input }),
      actor = req.identity.sub;
    let op = (
      await db.query(
        `SELECT * FROM ${s}.operaciones WHERE actor=$1 AND clave=$2`,
        [actor, key],
      )
    ).rows[0];
    const legacy = (
      await db.query(
        `SELECT *,total::text FROM ${s}.reservas WHERE huesped_id=$1 AND clave=$2`,
        [actor, key],
      )
    ).rows[0];
    if (legacy && (!op || op.id === op.turno_id)) {
      if (legacy.huella !== fingerprint(input))
        throw new AppError(
          409,
          'IDEMPOTENCIA_CONFLICTO',
          'La clave tiene otros datos.',
        );
      if (!op)
        return res
          .status(
            legacy.estado === 'FALLIDA'
              ? (legacy.error_http ?? 409)
              : legacy.estado === 'PENDIENTE'
                ? 202
                : 201,
          )
          .json(map(legacy));
      return respond(op, res);
    }
    if (!op) {
      await checkStay(input, actor, req.traceId);
      op = await withTransaction(db, async (tx) => {
        const item = (
          await tx.query(
            `SELECT *,precio::text FROM ${s}.catalogo WHERE id=$1 FOR UPDATE`,
            [input.servicioId],
          )
        ).rows[0];
        const prior = (
          await tx.query(
            `SELECT * FROM ${s}.operaciones WHERE actor=$1 AND clave=$2`,
            [actor, key],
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
            'Horario fuera de catálogo.',
          );
        const used = (
          await tx.query(
            `SELECT coalesce(sum(personas),0)::int AS usados FROM ${s}.reservas WHERE servicio_id=$1 AND fecha=$2 AND hora=$3 AND estado IN ('PENDIENTE','CONFIRMADA','CONSUMIDA')`,
            [input.servicioId, input.fecha, input.hora],
          )
        ).rows[0].usados;
        if (used + input.personas > item.capacidad)
          throw new AppError(409, 'SIN_CUPO', 'No hay cupo para ese turno.');
        const id = randomUUID(),
          total = formatMoney(parseMoney(item.precio) * BigInt(input.personas));
        await tx.query(
          `INSERT INTO ${s}.reservas(id,reserva_id,huesped_id,servicio_id,fecha,hora,personas,total,concepto,clave,huella,trace_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8::numeric,$9,$10,$11,$12)`,
          [
            id,
            input.reservaId,
            actor,
            input.servicioId,
            input.fecha,
            input.hora,
            input.personas,
            total,
            item.nombre,
            key,
            hash,
            req.traceId,
          ],
        );
        return (
          await tx.query(
            `INSERT INTO ${s}.operaciones(id,turno_id,actor,clave,accion,entrada,huella,trace_id) VALUES($1,$2,$3,$4,'RESERVAR',$5::jsonb,$6,$7) RETURNING *`,
            [
              randomUUID(),
              id,
              actor,
              key,
              JSON.stringify(input),
              hash,
              req.traceId,
            ],
          )
        ).rows[0];
      }).catch(async (e) => {
        if (e.code === '23505') {
          const prior = (
            await db.query(
              `SELECT * FROM ${s}.operaciones WHERE actor=$1 AND clave=$2`,
              [actor, key],
            )
          ).rows[0];
          if (prior) return prior;
        }
        throw e;
      });
    }
    if (op.huella !== hash)
      throw new AppError(
        409,
        'IDEMPOTENCIA_CONFLICTO',
        'La clave tiene otros datos.',
      );
    await respond(op, res);
  });
  async function change(req, res, action) {
    const id = parse(uuid, req.params.id),
      key = idempotencyKey(req),
      actor = req.identity.sub;
    const input =
      action === 'CONSUMIR'
        ? parse(
            service === 'restaurante'
              ? z
                  .object({
                    items: z
                      .array(
                        z
                          .object({
                            productoId: uuid,
                            cantidad: z.number().int().min(1).max(50),
                          })
                          .strict(),
                      )
                      .min(1)
                      .max(20),
                  })
                  .strict()
              : z.object({}).strict(),
            req.body,
          )
        : {};
    if (action === 'CANCELAR' && req.body !== undefined)
      throw new AppError(
        400,
        'CUERPO_NO_PERMITIDO',
        'Cancelar no admite cuerpo.',
      );
    const hash = fingerprint({ id, action, input });
    let op = await withTransaction(db, async (tx) => {
      const row = (
        await tx.query(
          `SELECT *,total::text FROM ${s}.reservas WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!row)
        throw new AppError(404, 'TURNO_NO_ENCONTRADO', 'Turno no encontrado.');
      if (req.identity.rol === 'HUESPED' && row.huesped_id !== actor)
        throw new AppError(403, 'SIN_PERMISO', 'Turno de otro huésped.');
      const prior = (
        await tx.query(
          `SELECT * FROM ${s}.operaciones WHERE actor=$1 AND clave=$2`,
          [actor, key],
        )
      ).rows[0];
      if (prior) return prior;
      if (row.estado !== 'CONFIRMADA')
        throw new AppError(
          409,
          'TURNO_NO_MODIFICABLE',
          'El turno debe estar reservado sin consumo.',
        );
      const pending = (
        await tx.query(
          `SELECT id FROM ${s}.operaciones WHERE turno_id=$1 AND estado='PENDIENTE'`,
          [id],
        )
      ).rows[0];
      if (pending)
        throw new AppError(
          409,
          'OPERACION_EN_CURSO',
          'Hay una operación en curso.',
        );
      // El marcador se conserva en la operación para no cambiar el cuerpo de
      // un paso idempotente publicado por una versión anterior.
      let data = action === 'CANCELAR' ? { soloLiberarTurno: true } : {};
      if (action === 'CONSUMIR') {
        if (service === 'restaurante') {
          if (
            new Set(input.items.map((x) => x.productoId)).size !==
            input.items.length
          )
            throw new AppError(
              400,
              'PRODUCTO_REPETIDO',
              'Agrupa las cantidades de un producto.',
            );
          const products = (
            await tx.query(
              `SELECT *,precio::text FROM ${s}.productos ORDER BY id FOR SHARE`,
            )
          ).rows;
          const lines = input.items.map((line) => {
            const p = products.find((x) => x.id === line.productoId);
            if (!p)
              throw new AppError(
                404,
                'PRODUCTO_NO_ENCONTRADO',
                'Producto no encontrado.',
              );
            return {
              ...line,
              nombre: p.nombre,
              precioUnitario: p.precio,
              subtotal: formatMoney(
                parseMoney(p.precio) * BigInt(line.cantidad),
              ),
            };
          });
          data = {
            items: lines,
            total: formatMoney(
              lines.reduce((n, l) => n + parseMoney(l.subtotal), 0n),
            ),
            concepto: 'Consumo de restaurante registrado por personal',
          };
        } else
          data = {
            total: row.total,
            concepto: row.concepto + ' — atención registrada',
            personas: row.personas,
          };
      }
      return (
        await tx.query(
          `INSERT INTO ${s}.operaciones(id,turno_id,actor,clave,accion,entrada,huella,trace_id) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING *`,
          [
            randomUUID(),
            id,
            actor,
            key,
            action,
            JSON.stringify(data),
            hash,
            req.traceId,
          ],
        )
      ).rows[0];
    });
    if (op.huella !== hash)
      throw new AppError(
        409,
        'IDEMPOTENCIA_CONFLICTO',
        'La clave tiene otros datos.',
      );
    await respond(op, res);
  }
  app.delete(`${base}/reservas/:id`, auth, (req, res) =>
    change(req, res, 'CANCELAR'),
  );
  app.post(
    `${base}/personal/reservas/:id/consumo`,
    ...staff,
    requireJson,
    (req, res) => change(req, res, 'CONSUMIR'),
  );
  app.delete(`${base}/personal/reservas/:id`, ...staff, (req, res) =>
    change(req, res, 'CANCELAR'),
  );
  app.put(
    `/api/v1/interno/${service}/estadias/:id/cancelacion`,
    internal,
    requireJson,
    async (req, res) => {
      const id = parse(uuid, req.params.id),
        { operacionId } = parse(
          z.object({ operacionId: uuid }).strict(),
          req.body,
        );
      const { body } = await call(
        config.PAGOS_URL,
        `/api/v1/interno/cuentas/${id}/operacion/${operacionId}`,
        { token: config.SERVICE_TOKEN, traceId: req.traceId },
      );
      if (body?.operacionId !== operacionId)
        throw new AppError(
          503,
          'GUARD_INVALIDO',
          'No se validó el bloqueo financiero.',
        );
      await withTransaction(db, async (tx) => {
        await tx.query(`SELECT id FROM ${s}.catalogo ORDER BY id FOR UPDATE`);
        const consumed = (
          await tx.query(
            `SELECT id FROM ${s}.reservas WHERE reserva_id=$1 AND estado='CONSUMIDA' LIMIT 1`,
            [id],
          )
        ).rows[0];
        if (consumed)
          throw new AppError(
            409,
            'CONSUMO_REGISTRADO',
            'La estadía ya tiene atenciones registradas.',
          );
        const rows = (
          await tx.query(
            `UPDATE ${s}.reservas SET estado='CANCELADA' WHERE reserva_id=$1 AND estado='CONFIRMADA' RETURNING id`,
            [id],
          )
        ).rows;
        for (const row of rows)
          await tx.query(
            `INSERT INTO ${s}.auditoria(id,turno_id,actor,accion,trace_id) VALUES($1,$2,$3,'CANCELACION_ESTADIA',$4)`,
            [randomUUID(), row.id, operacionId, req.traceId],
          );
      });
      res.status(204).end();
    },
  );
  return finishApp(app, { logger });
}
