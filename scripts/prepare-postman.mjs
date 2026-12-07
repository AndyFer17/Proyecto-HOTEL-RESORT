import { readFile, writeFile, mkdir } from 'node:fs/promises';
const credentials = JSON.parse(
  await readFile(
    new URL('../.local/personal-demo.json', import.meta.url),
    'utf8',
  ),
);
const values = [
  { key: 'baseUrl', value: 'http://127.0.0.1:8080', enabled: true },
];
for (const c of credentials) {
  const prefix = c.rol.toLowerCase();
  values.push(
    { key: prefix + 'Email', value: c.email, enabled: true, type: 'secret' },
    {
      key: prefix + 'Password',
      value: c.password,
      enabled: true,
      type: 'secret',
    },
  );
}
const environment = {
  name: 'Bahía Azul · LOCAL PRIVADO · no compartir',
  values,
  _postman_variable_scope: 'environment',
};
await mkdir(new URL('../.local/', import.meta.url), { recursive: true });
await writeFile(
  new URL(
    '../.local/Hotel-Resort-Local.postman_environment.json',
    import.meta.url,
  ),
  JSON.stringify(environment, null, 2),
  { mode: 0o600 },
);
console.log(
  'Entorno privado de Postman preparado en .local/Hotel-Resort-Local.postman_environment.json. No compartir.',
);
