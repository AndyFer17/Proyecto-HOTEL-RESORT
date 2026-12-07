import { loadConfig } from './config.js';
import { createPool } from '../../shared/database.js';
import { createVerifier } from '../../shared/security.js';
import { createApp } from './app.js';
const config = loadConfig();
const db = createPool(config.RESTAURANTE_DATABASE_URL);
db.on('error', () =>
  console.error(JSON.stringify({ codigo: 'DB_POOL_ERROR' })),
);
const app = createApp({ db, tokens: await createVerifier(config), config });
const server = app.listen(config.RESTAURANTE_PORT, config.HOST);
server.requestTimeout = 30000;
server.headersTimeout = 10000;
const timer = setInterval(
  () =>
    app.locals
      .recover()
      .catch(() =>
        console.error(JSON.stringify({ codigo: 'RECUPERACION_FALLIDA' })),
      ),
  1000,
);
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  clearInterval(timer);
  setTimeout(() => process.exit(1), 15000).unref();
  server.close(async () => {
    await db.end();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
