import { writeFile } from 'node:fs/promises';
import { createPool } from '../services/shared/database.js';

// Solo lectura por conexion propietaria del dominio; sin secretos ni datos de identidad.
const queries = [
  [
    'Clientes',
    'DATABASE_URL',
    'SELECT count(*)::int AS registros FROM clientes.huespedes',
  ],
  [
    'Habitaciones',
    'HABITACIONES_DATABASE_URL',
    'SELECT count(*)::int AS registros FROM habitaciones.habitaciones',
  ],
  [
    'Reservas',
    'RESERVAS_DATABASE_URL',
    'SELECT estado,count(*)::int AS registros FROM reservas.reservas GROUP BY estado ORDER BY estado',
  ],
  [
    'Pagos',
    'PAGOS_DATABASE_URL',
    'SELECT origen,estado,count(*)::int AS registros FROM pagos.cargos GROUP BY origen,estado ORDER BY origen,estado',
  ],
  [
    'Restaurante',
    'RESTAURANTE_DATABASE_URL',
    'SELECT estado,count(*)::int AS registros FROM restaurante.reservas GROUP BY estado ORDER BY estado',
  ],
  [
    'Spa/Actividades',
    'SPA_DATABASE_URL',
    'SELECT estado,count(*)::int AS registros FROM spa.reservas GROUP BY estado ORDER BY estado',
  ],
];
const domains = [];
for (const [servicio, env, sql] of queries) {
  const pool = createPool(process.env[env]);
  try {
    domains.push({
      servicio,
      consulta: sql,
      resultado: (await pool.query(sql)).rows,
    });
  } finally {
    await pool.end();
  }
}
const result = {
  fechaUTC: new Date().toISOString(),
  entorno: 'Docker local PostgreSQL 17, seis bases',
  dominios: domains,
};
const path = process.argv[2];
if (path) await writeFile(path, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
