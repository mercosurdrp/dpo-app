-- =============================================
-- Formulación del presupuesto: de dónde sale cada número
-- =============================================
--   presupuesto_form_calculos   supuestos del cálculo de un paquete (hoy sólo
--                               Acarreo: HL por equipo, plantas, tarifas…)
--   presupuesto_form_historial  cada alta, cambio o baja de una línea o de los
--                               supuestos, con el valor anterior y el nuevo
--
-- El historial lo escriben triggers: queda registrado también lo que se cambia
-- por fuera de la pantalla.
-- =============================================

BEGIN;

CREATE TABLE IF NOT EXISTS presupuesto_form_calculos (
  paquete_id  uuid PRIMARY KEY REFERENCES presupuesto_form_paquetes(id) ON DELETE CASCADE,
  supuestos   jsonb NOT NULL,
  updated_by  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- paquete_id sin FK a propósito: el historial sobrevive al paquete.
CREATE TABLE IF NOT EXISTS presupuesto_form_historial (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  paquete_id  uuid NOT NULL,
  origen      text NOT NULL CHECK (origen IN ('linea','supuestos')),
  accion      text NOT NULL CHECK (accion IN ('INSERT','UPDATE','DELETE')),
  antes       jsonb,
  despues     jsonb,
  usuario_id  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_presupuesto_form_historial_paquete
  ON presupuesto_form_historial(paquete_id, id DESC);

CREATE OR REPLACE FUNCTION presupuesto_form_registrar_historial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_antes   jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_despues jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
BEGIN
  -- Guardar sin cambiar nada no deja renglón.
  IF TG_OP = 'UPDATE'
     AND (v_antes - 'updated_at' - 'updated_by') = (v_despues - 'updated_at' - 'updated_by') THEN
    RETURN NULL;
  END IF;
  INSERT INTO presupuesto_form_historial (paquete_id, origen, accion, antes, despues, usuario_id)
  VALUES (
    COALESCE(v_despues->>'paquete_id', v_antes->>'paquete_id')::uuid,
    TG_ARGV[0], TG_OP, v_antes, v_despues,
    COALESCE(auth.uid(), (v_despues->>'updated_by')::uuid)
  );
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_pfl_historial ON presupuesto_form_lineas;
CREATE TRIGGER trg_pfl_historial
  AFTER INSERT OR UPDATE OR DELETE ON presupuesto_form_lineas
  FOR EACH ROW EXECUTE FUNCTION presupuesto_form_registrar_historial('linea');

DROP TRIGGER IF EXISTS trg_pfc_historial ON presupuesto_form_calculos;
CREATE TRIGGER trg_pfc_historial
  AFTER INSERT OR UPDATE OR DELETE ON presupuesto_form_calculos
  FOR EACH ROW EXECUTE FUNCTION presupuesto_form_registrar_historial('supuestos');

-- ---------------------------------------------
-- RLS: leen todos los autenticados. Los supuestos los escribe quien puede
-- escribir las líneas; el historial, sólo el trigger.
-- ---------------------------------------------
ALTER TABLE presupuesto_form_calculos  ENABLE ROW LEVEL SECURITY;
ALTER TABLE presupuesto_form_historial ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pfc_select" ON presupuesto_form_calculos;
CREATE POLICY "pfc_select" ON presupuesto_form_calculos
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "pfc_write" ON presupuesto_form_calculos;
CREATE POLICY "pfc_write" ON presupuesto_form_calculos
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

DROP POLICY IF EXISTS "pfh_select" ON presupuesto_form_historial;
CREATE POLICY "pfh_select" ON presupuesto_form_historial
  FOR SELECT TO authenticated USING (true);

COMMIT;
