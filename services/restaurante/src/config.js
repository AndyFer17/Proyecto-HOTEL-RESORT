import { z } from 'zod';
const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  HOST: z.string().default('127.0.0.1'),
  RESTAURANTE_PORT: z.coerce.number().int().min(1).max(65535).default(3005),
  RESTAURANTE_DATABASE_URL: z
    .string()
    .url()
    .refine((v) => /^postgres(ql)?:/.test(v)),
  JWT_PUBLIC_KEY_BASE64: z.string().min(100),
  JWT_ISSUER: z.string().default('resort-clientes'),
  JWT_AUDIENCE: z.string().default('resort-api'),
  SERVICE_TOKEN: z.string().min(32),
  CLIENTES_URL: z.string().url().default('http://127.0.0.1:3001'),
  RESERVAS_URL: z.string().url(),
  PAGOS_URL: z.string().url(),
});
export function loadConfig(env = process.env) {
  const r = schema.safeParse(env);
  if (!r.success) throw new Error('Configuracion incompleta de restaurante.');
  return r.data;
}
