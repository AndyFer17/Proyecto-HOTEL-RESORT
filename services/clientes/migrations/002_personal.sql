ALTER TABLE clientes.huespedes DROP CONSTRAINT huespedes_rol_check;
ALTER TABLE clientes.huespedes ADD CONSTRAINT huespedes_rol_check
  CHECK (rol IN ('HUESPED','RECEPCION','RESTAURANTE','SPA','ADMIN'));
ALTER TABLE clientes.huespedes ADD COLUMN activo boolean NOT NULL DEFAULT true;
ALTER TABLE clientes.huespedes ADD COLUMN version_auth integer NOT NULL DEFAULT 1;
CREATE TABLE clientes.operaciones_personal (
  actor uuid NOT NULL, clave uuid NOT NULL, huella text NOT NULL,
  respuesta jsonb NOT NULL, creada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor,clave)
);
CREATE TABLE clientes.auditoria_personal (
  id uuid PRIMARY KEY, actor uuid NOT NULL, empleado uuid NOT NULL,
  accion text NOT NULL, trace_id uuid NOT NULL, creada_en timestamptz NOT NULL DEFAULT now()
);
