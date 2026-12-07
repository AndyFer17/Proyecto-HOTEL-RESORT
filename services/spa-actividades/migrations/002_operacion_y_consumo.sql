ALTER TABLE spa.reservas DROP CONSTRAINT reservas_estado_check;
ALTER TABLE spa.reservas ADD CONSTRAINT reservas_estado_check CHECK(estado IN ('PENDIENTE','CONFIRMADA','CONSUMIDA','CANCELADA','FALLIDA'));
UPDATE spa.reservas SET estado='CONSUMIDA' WHERE cargo_id IS NOT NULL;
ALTER TABLE spa.reservas ADD COLUMN detalle_consumo jsonb;
CREATE TABLE spa.operaciones (
 id uuid PRIMARY KEY, turno_id uuid NOT NULL REFERENCES spa.reservas(id),
 actor uuid NOT NULL, clave uuid NOT NULL, accion text NOT NULL CHECK(accion IN ('RESERVAR','CONSUMIR','CANCELAR')),
 entrada jsonb NOT NULL, huella text NOT NULL, fase text NOT NULL DEFAULT 'BLOQUEAR',
 estado text NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE','COMPLETA','FALLIDA')),
 contexto jsonb NOT NULL DEFAULT '{}', trace_id uuid NOT NULL,
 lease uuid, lease_hasta timestamptz, creada_en timestamptz NOT NULL DEFAULT now(),
 UNIQUE(actor,clave)
);
CREATE UNIQUE INDEX una_operacion_turno ON spa.operaciones(turno_id) WHERE estado='PENDIENTE';
CREATE TABLE spa.productos (id uuid PRIMARY KEY,nombre text NOT NULL,precio numeric(12,2) NOT NULL CHECK(precio>0));
CREATE TABLE spa.auditoria(id uuid PRIMARY KEY,turno_id uuid NOT NULL,actor uuid NOT NULL,accion text NOT NULL,trace_id uuid NOT NULL,creada_en timestamptz NOT NULL DEFAULT now());

INSERT INTO spa.operaciones(id,turno_id,actor,clave,accion,entrada,huella,trace_id,fase)
SELECT id,id,huesped_id,clave,'RESERVAR',jsonb_build_object('total',total::text,'concepto',concepto),huella,trace_id,'LEGADO' FROM spa.reservas WHERE estado='PENDIENTE';
