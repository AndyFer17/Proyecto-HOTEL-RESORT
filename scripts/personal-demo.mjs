import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { createPool, withTransaction } from '../services/shared/database.js';
import {
  hashPassword,
  verifyPassword,
} from '../services/clientes/src/security/passwords.js';

// Herramienta local del propietario: no hay endpoint público de bootstrap.
const path = new URL('../.local/personal-demo.json', import.meta.url);
await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
let credentials;
try {
  credentials = JSON.parse(await readFile(path, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  credentials = ['ADMIN', 'RECEPCION', 'RESTAURANTE', 'SPA'].map((rol) => ({
    rol,
    email: rol.toLowerCase() + '.demo@bahia-azul.example',
    password: randomBytes(24).toString('base64url'),
  }));
}
const db = createPool(process.env.DATABASE_URL);
try {
  await withTransaction(db, async (tx) => {
    for (const c of credentials) {
      const prior = (
        await tx.query(
          'SELECT rol,password_hash FROM clientes.huespedes WHERE email=$1',
          [c.email],
        )
      ).rows[0];
      if (prior) {
        if (
          prior.rol !== c.rol ||
          !(await verifyPassword(c.password, prior.password_hash))
        )
          throw new Error('El correo de demostración ya tiene otro rol.');
        continue;
      }
      await tx.query(
        'INSERT INTO clientes.huespedes(cliente_id,nombre,email,password_hash,rol) VALUES($1,$2,$3,$4,$5)',
        [
          randomUUID(),
          'Personal de demostración ' + c.rol,
          c.email,
          await hashPassword(c.password),
          c.rol,
        ],
      );
    }
  });
  await writeFile(path, JSON.stringify(credentials, null, 2), { mode: 0o600 });
  console.log(
    'Personal de demostración preparado. Credenciales solo en .local/personal-demo.json (no se suben a Git).',
  );
} finally {
  await db.end();
}
