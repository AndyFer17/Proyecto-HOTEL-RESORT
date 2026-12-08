import { z } from 'zod';
import { callService } from '../../shared/client.js';
import { AppError } from '../../shared/errors.js';

const turn = z.object({
  servicioReservaId: z.string().uuid(),
  fecha: z.iso.date(),
  hora: z.string().regex(/^\d{2}:\d{2}$/),
  estado: z.enum([
    'PENDIENTE',
    'CONFIRMADA',
    'CONSUMIDA',
    'CANCELADA',
    'FALLIDA',
  ]),
  personas: z.number().int().positive(),
  totalEstimado: z.string().regex(/^\d+\.\d{2}$/),
});
const summary = z
  .object({
    reservaId: z.string().uuid(),
    servicio: z.enum(['restaurante', 'spa-actividades']),
    cantidadPendientes: z.number().int().nonnegative(),
    turnos: z.array(turn).max(100),
  })
  .refine(
    (v) =>
      v.cantidadPendientes >= v.turnos.length &&
      (v.cantidadPendientes === 0) === (v.turnos.length === 0),
  );

export function createPendingResolver(config, call = callService) {
  return async (id, traceId) => {
    const parts = await Promise.all(
      [
        ['restaurante', config.RESTAURANTE_URL],
        ['spa-actividades', config.SPA_URL],
      ].map(async ([service, base]) => {
        const { body } = await call(
          base,
          `/api/v1/interno/${service}/estadias/${id}/cierre`,
          { token: config.SERVICE_TOKEN, traceId },
        );
        const parsed = summary.safeParse(body);
        if (
          !parsed.success ||
          parsed.data.reservaId !== id ||
          parsed.data.servicio !== service
        )
          throw new AppError(
            503,
            'CIERRE_NO_VERIFICADO',
            'No se pudieron verificar los turnos. No se ha realizado ningún pago.',
          );
        return parsed.data;
      }),
    );
    return {
      cantidadPendientes: parts.reduce((n, p) => n + p.cantidadPendientes, 0),
      turnos: parts.flatMap((p) =>
        p.turnos.map((t) => ({ servicio: p.servicio, ...t })),
      ),
    };
  };
}

export function financialState(balance, guard) {
  return {
    reservaId: balance.reservaId,
    estado: balance.pagado !== '0.00' ? 'PAGADA' : 'ABIERTA',
    operacionEnCurso: Boolean(guard.operacion_id),
  };
}

export function checkoutState(balance, guard, stay, pending) {
  const financial = financialState(balance, guard);
  const estado =
    financial.estado === 'PAGADA'
      ? 'PAGADA'
      : financial.operacionEnCurso
        ? 'EN_OPERACION'
        : stay.estado !== 'CONFIRMADA'
          ? 'ESTADIA_NO_ACTIVA'
          : pending.cantidadPendientes
            ? 'TURNOS_PENDIENTES'
            : balance.saldo === '0.00'
              ? 'SIN_SALDO'
              : 'LISTA_PARA_PAGAR';
  return {
    ...financial,
    estado,
    puedePagar: estado === 'LISTA_PARA_PAGAR',
    ...pending,
  };
}
