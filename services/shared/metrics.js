import { serviceAuth } from './security.js';
export function instrument(app, service) {
  const started = Date.now(),
    counts = new Map();
  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const route = String(req.route?.path ?? 'sin-ruta');
      const key = `${req.method} ${route} ${res.statusCode}`;
      const r = counts.get(key) ?? {
        metodo: req.method,
        ruta: route,
        estado: res.statusCode,
        peticiones: 0,
        totalMs: 0,
        maxMs: 0,
      };
      const ms = performance.now() - start;
      r.peticiones++;
      r.totalMs += ms;
      r.maxMs = Math.max(r.maxMs, ms);
      counts.set(key, r);
    });
    next();
  });
  app.locals.metrics = () => ({
    servicio: service,
    uptimeSegundos: Math.floor((Date.now() - started) / 1000),
    memoriaRssBytes: process.memoryUsage().rss,
    rutas: [...counts.values()].map((r) => ({
      ...r,
      totalMs: Math.round(r.totalMs),
      maxMs: Math.round(r.maxMs),
    })),
  });
}
export function metricsRoute(app, token) {
  if (token)
    app.get('/api/v1/interno/metricas', serviceAuth(token), (req, res) =>
      res.json(app.locals.metrics()),
    );
}
