import { randomUUID, createHmac } from 'node:crypto';
import { z } from 'zod';
import { AppError } from './errors.js';
import { registrationSchema } from './validation.js';
import { hashPassword } from './security/passwords.js';
import { withTransaction } from '../../shared/database.js';
import { serviceAuth } from '../../shared/security.js';
import { parse, requireJson, idempotencyKey } from '../../shared/http.js';
import { callService } from '../../shared/client.js';

const staffRoles = ['RECEPCION', 'RESTAURANTE', 'SPA', 'ADMIN'];
export function personalRoutes(app, { db, tokens, config, authenticate }) {
  const schema = registrationSchema.extend({ rol: z.enum(staffRoles) });
  async function active(identity) {
    const row = (
      await db.query(
        'SELECT activo,rol,version_auth FROM clientes.huespedes WHERE cliente_id=$1',
        [identity.sub],
      )
    ).rows[0];
    if (
      !row?.activo ||
      row.rol !== identity.rol ||
      row.version_auth !== identity.versionAuth ||
      !staffRoles.includes(row.rol)
    )
      throw new AppError(
        403,
        'PERSONAL_INACTIVO',
        'El personal no tiene autorización vigente.',
      );
    return row;
  }
  const admin = [
    authenticate,
    async (req, res, next) => {
      await active(req.identity);
      if (req.identity.rol !== 'ADMIN')
        throw new AppError(
          403,
          'ROL_NO_AUTORIZADO',
          'Se requiere administrador.',
        );
      next();
    },
  ];
  app.post(
    '/api/v1/interno/personal/verificar',
    serviceAuth(config.SERVICE_TOKEN),
    requireJson,
    async (req, res) => {
      const { token } = parse(
        z.object({ token: z.string().max(4096) }).strict(),
        req.body,
      );
      let identity;
      try {
        identity = await tokens.verify(token);
      } catch {
        throw new AppError(403, 'PERSONAL_INACTIVO', 'Identidad no vigente.');
      }
      try {
        const row = await active(identity);
        res.json({ activo: true, rol: row.rol });
      } catch (e) {
        if (e instanceof AppError && e.status === 403)
          return res.json({ activo: false });
        throw e;
      }
    },
  );
  app.get('/api/v1/personal', ...admin, async (req, res) =>
    res.json({
      empleados: (
        await db.query(
          'SELECT cliente_id AS "empleadoId",nombre,email,rol,activo FROM clientes.huespedes WHERE rol<>\'HUESPED\' ORDER BY nombre LIMIT 200',
        )
      ).rows,
    }),
  );
  async function mutation(req, res, kind) {
    const key = idempotencyKey(req),
      actor = req.identity.sub;
    const input =
      kind === 'CREAR'
        ? parse(schema, req.body)
        : {
            id: parse(z.string().uuid(), req.params.id),
            ...parse(
              z
                .object({ activo: z.boolean(), rol: z.enum(staffRoles) })
                .strict(),
              req.body,
            ),
          };
    if (input.id === actor)
      throw new AppError(
        409,
        'ADMIN_PROPIO',
        'Otro administrador debe modificar tu cuenta.',
      );
    const hash = createHmac('sha256', config.SERVICE_TOKEN)
      .update(JSON.stringify({ kind, input }))
      .digest('hex');
    const passwordHash =
      kind === 'CREAR' ? await hashPassword(input.password) : null;
    const result = await withTransaction(db, async (tx) => {
      await tx.query(
        'LOCK TABLE clientes.operaciones_personal IN EXCLUSIVE MODE',
      );
      const prior = (
        await tx.query(
          'SELECT * FROM clientes.operaciones_personal WHERE actor=$1 AND clave=$2',
          [actor, key],
        )
      ).rows[0];
      if (prior) {
        if (prior.huella !== hash)
          throw new AppError(
            409,
            'IDEMPOTENCIA_CONFLICTO',
            'La clave ya tiene otros datos.',
          );
        return prior.respuesta;
      }
      let row;
      if (kind === 'CREAR')
        row = (
          await tx.query(
            'INSERT INTO clientes.huespedes(cliente_id,nombre,email,telefono,password_hash,rol) VALUES($1,$2,$3,$4,$5,$6) RETURNING cliente_id AS "empleadoId",nombre,email,rol,activo',
            [
              randomUUID(),
              input.nombre,
              input.email,
              input.telefono ?? null,
              passwordHash,
              input.rol,
            ],
          )
        ).rows[0];
      else
        row = (
          await tx.query(
            'UPDATE clientes.huespedes SET activo=$2,rol=$3,version_auth=version_auth+1 WHERE cliente_id=$1 AND rol<>\'HUESPED\' RETURNING cliente_id AS "empleadoId",nombre,email,rol,activo',
            [input.id, input.activo, input.rol],
          )
        ).rows[0];
      if (!row)
        throw new AppError(
          404,
          'PERSONAL_NO_ENCONTRADO',
          'No se encontró el empleado.',
        );
      await tx.query(
        'INSERT INTO clientes.operaciones_personal(actor,clave,huella,respuesta) VALUES($1,$2,$3,$4::jsonb)',
        [actor, key, hash, JSON.stringify(row)],
      );
      await tx.query(
        'INSERT INTO clientes.auditoria_personal(id,actor,empleado,accion,trace_id) VALUES($1,$2,$3,$4,$5)',
        [randomUUID(), actor, row.empleadoId, kind, req.traceId],
      );
      return row;
    }).catch((e) => {
      if (e.code === '23505')
        throw new AppError(409, 'EMAIL_DUPLICADO', 'El correo ya existe.');
      throw e;
    });
    res.status(kind === 'CREAR' ? 201 : 200).json(result);
  }
  app.post('/api/v1/personal', ...admin, requireJson, (req, res) =>
    mutation(req, res, 'CREAR'),
  );
  app.patch('/api/v1/personal/:id', ...admin, requireJson, (req, res) =>
    mutation(req, res, 'ACTUALIZAR'),
  );
  app.get('/api/v1/operacion/estado', ...admin, async (req, res) => {
    const names = [
      'clientes',
      'habitaciones',
      'reservas',
      'pagos',
      'restaurante',
      'spa',
    ];
    const results = await Promise.all(
      names.map(async (name) => {
        const url =
          name === 'clientes'
            ? `http://127.0.0.1:${config.PORT}`
            : config[`${name.toUpperCase()}_URL`];
        try {
          await callService(url, '/health/ready', { traceId: req.traceId });
          const { body } = await callService(url, '/api/v1/interno/metricas', {
            token: config.SERVICE_TOKEN,
            traceId: req.traceId,
          });
          return { nombre: name, disponible: true, ...body };
        } catch {
          return { nombre: name, disponible: false };
        }
      }),
    );
    res.json({ fecha: new Date().toISOString(), servicios: results });
  });
}
