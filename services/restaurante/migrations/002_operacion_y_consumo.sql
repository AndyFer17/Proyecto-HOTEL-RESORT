ALTER TABLE restaurante.reservas DROP CONSTRAINT reservas_estado_check;
ALTER TABLE restaurante.reservas ADD CONSTRAINT reservas_estado_check CHECK(estado IN ('PENDIENTE','CONFIRMADA','CONSUMIDA','CANCELADA','FALLIDA'));
UPDATE restaurante.reservas SET estado='CONSUMIDA' WHERE cargo_id IS NOT NULL;
ALTER TABLE restaurante.reservas ADD COLUMN detalle_consumo jsonb;
CREATE TABLE restaurante.operaciones (
 id uuid PRIMARY KEY, turno_id uuid NOT NULL REFERENCES restaurante.reservas(id),
 actor uuid NOT NULL, clave uuid NOT NULL, accion text NOT NULL CHECK(accion IN ('RESERVAR','CONSUMIR','CANCELAR')),
 entrada jsonb NOT NULL, huella text NOT NULL, fase text NOT NULL DEFAULT 'BLOQUEAR',
 estado text NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE','COMPLETA','FALLIDA')),
 contexto jsonb NOT NULL DEFAULT '{}', trace_id uuid NOT NULL,
 lease uuid, lease_hasta timestamptz, creada_en timestamptz NOT NULL DEFAULT now(),
 UNIQUE(actor,clave)
);
CREATE UNIQUE INDEX una_operacion_turno ON restaurante.operaciones(turno_id) WHERE estado='PENDIENTE';
CREATE TABLE restaurante.productos (id uuid PRIMARY KEY,nombre text NOT NULL,precio numeric(12,2) NOT NULL CHECK(precio>0));
CREATE TABLE restaurante.auditoria(id uuid PRIMARY KEY,turno_id uuid NOT NULL,actor uuid NOT NULL,accion text NOT NULL,trace_id uuid NOT NULL,creada_en timestamptz NOT NULL DEFAULT now());
INSERT INTO restaurante.productos VALUES
('44444444-4444-4444-8444-444444444401','Menú resort',85.00),
('44444444-4444-4444-8444-444444444402','Bebida natural',12.00),
('44444444-4444-4444-8444-444444444403','Postre del día',18.00);
INSERT INTO restaurante.operaciones(id,turno_id,actor,clave,accion,entrada,huella,trace_id,fase)
SELECT id,id,huesped_id,clave,'RESERVAR',jsonb_build_object('total',total::text,'concepto',concepto),huella,trace_id,'LEGADO' FROM restaurante.reservas WHERE estado='PENDIENTE';
