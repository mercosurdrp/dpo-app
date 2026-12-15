-- =============================================
-- Formulación del presupuesto por paquete (dueños de paquete)
-- =============================================
-- Reemplaza el armado a mano del Excel «PRESUPUESTO <año> MRP» (una hoja
-- «<ÁREA> PXQ mrp» por área): cada dueño de paquete carga su P × Q mes a mes
-- dentro de la app, lo envía a revisión y el consolidado se ve en vivo.
--
-- Paquetes = las 6 áreas de la RACI del SOP «Formulación del Presupuesto MRP»
-- (Rev 10): Administración, Ventas, RRHH, Depósito, Flota y Entrega, más
-- Acarreo como paquete aparte de Depósito (lo carga el JDL).
--
--   presupuesto_form_paquetes   1 fila por (año, área): dueño y estado
--   presupuesto_form_lineas     líneas de detalle de cada rubro, P y Q × 12
--   presupuesto_form_parametros inflación mensual estimada del año
--
-- Una línea de tipo 'volumen' es el HL que presupuesta Ventas (sólo Q): es el
-- driver del resto y de ahí sale el $/HL del consolidado.
-- =============================================

BEGIN;

CREATE TABLE IF NOT EXISTS presupuesto_form_paquetes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anio            int  NOT NULL,
  area            text NOT NULL CHECK (area IN
                    ('administracion','ventas','rrhh','deposito','flota','entrega','acarreo')),
  responsable_id  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  estado          text NOT NULL DEFAULT 'borrador'
                    CHECK (estado IN ('borrador','enviado','observado','aprobado')),
  observacion     text,
  enviado_at      timestamptz,
  revisado_at     timestamptz,
  revisado_por    uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anio, area)
);

CREATE TABLE IF NOT EXISTS presupuesto_form_lineas (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paquete_id      uuid NOT NULL REFERENCES presupuesto_form_paquetes(id) ON DELETE CASCADE,
  tipo            text NOT NULL DEFAULT 'gasto' CHECK (tipo IN ('gasto','volumen')),
  rubro           text NOT NULL,
  detalle         text,
  driver          text,
  p               numeric[] NOT NULL DEFAULT array_fill(0::numeric, ARRAY[12])
                    CHECK (cardinality(p) = 12),
  q               numeric[] NOT NULL DEFAULT array_fill(0::numeric, ARRAY[12])
                    CHECK (cardinality(q) = 12),
  justificacion   text,
  orden           int  NOT NULL DEFAULT 0,
  updated_by      uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_presupuesto_form_lineas_paquete
  ON presupuesto_form_lineas(paquete_id);

CREATE TABLE IF NOT EXISTS presupuesto_form_parametros (
  anio            int PRIMARY KEY,
  -- % de inflación de cada mes (2 = 2 %); el índice acumulado se calcula.
  inflacion_pct   numeric[] NOT NULL DEFAULT array_fill(0::numeric, ARRAY[12])
                    CHECK (cardinality(inflacion_pct) = 12),
  updated_by      uuid REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------
-- RLS: todos los autenticados leen. Escriben los editores del presupuesto
-- (admin / supervisor / admin_rrhh) y, en las líneas, el dueño del paquete.
-- El circuito de estados (quién envía, quién aprueba) lo controlan las actions.
-- ---------------------------------------------
ALTER TABLE presupuesto_form_paquetes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE presupuesto_form_lineas     ENABLE ROW LEVEL SECURITY;
ALTER TABLE presupuesto_form_parametros ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pfp_select" ON presupuesto_form_paquetes;
CREATE POLICY "pfp_select" ON presupuesto_form_paquetes
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "pfp_write" ON presupuesto_form_paquetes;
CREATE POLICY "pfp_write" ON presupuesto_form_paquetes
  FOR ALL TO authenticated
  USING (
    responsable_id = auth.uid()
    OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid()
               AND role IN ('admin','supervisor','admin_rrhh'))
  )
  WITH CHECK (
    responsable_id = auth.uid()
    OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid()
               AND role IN ('admin','supervisor','admin_rrhh'))
  );

DROP POLICY IF EXISTS "pfl_select" ON presupuesto_form_lineas;
CREATE POLICY "pfl_select" ON presupuesto_form_lineas
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "pfl_write" ON presupuesto_form_lineas;
CREATE POLICY "pfl_write" ON presupuesto_form_lineas
  FOR ALL TO authenticated
  USING (
    EXISTS (SELECT 1 FROM presupuesto_form_paquetes pq
            WHERE pq.id = paquete_id AND pq.responsable_id = auth.uid())
    OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid()
               AND role IN ('admin','supervisor','admin_rrhh'))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM presupuesto_form_paquetes pq
            WHERE pq.id = paquete_id AND pq.responsable_id = auth.uid())
    OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid()
               AND role IN ('admin','supervisor','admin_rrhh'))
  );

DROP POLICY IF EXISTS "pfpar_select" ON presupuesto_form_parametros;
CREATE POLICY "pfpar_select" ON presupuesto_form_parametros
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "pfpar_write" ON presupuesto_form_parametros;
CREATE POLICY "pfpar_write" ON presupuesto_form_parametros
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid()
                 AND role IN ('admin','supervisor','admin_rrhh')))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid()
                      AND role IN ('admin','supervisor','admin_rrhh')));

COMMIT;
