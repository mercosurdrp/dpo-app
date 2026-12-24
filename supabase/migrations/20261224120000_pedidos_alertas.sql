-- =============================================
-- Alertas de pedidos (Priorización de entrega) — 24/12/2026
--
-- Segunda red para el ruteador, además del control que hace Ventas en su
-- dashboard: pedidos idénticos, posibles duplicados y cantidad atípica.
-- Queda FOTO por fecha de entrega (también de los días sin alertas) y se pueden
-- dejar observaciones. Las alertas no se responden.
--
-- Las fotos las escribe el servidor (service role); los usuarios sólo leen.
-- Idempotente.
-- =============================================

CREATE TABLE IF NOT EXISTS pedidos_alertas_dias (
  fecha_entrega date PRIMARY KEY,
  pedidos integer NOT NULL,
  clientes integer NOT NULL,
  -- clientes con menos de 3 compras en 90 días: no se pueden comparar con su promedio
  sin_historia integer NOT NULL DEFAULT 0,
  -- cuándo leyó el dashboard de Ventas los pedidos de Chess
  leido_en timestamptz,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pedidos_alertas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha_entrega date NOT NULL REFERENCES pedidos_alertas_dias(fecha_entrega) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('duplicado', 'atipico')),
  id_cliente integer NOT NULL,
  cliente text,
  vendedor text,
  bultos numeric NOT NULL DEFAULT 0,
  importe numeric NOT NULL DEFAULT 0,
  -- pedidos comparados, promedio, líneas marcadas por Ventas… (ver lib/alertas-pedidos)
  detalle jsonb NOT NULL,
  -- false = apareció en una lectura anterior y en la última ya no está
  vigente boolean NOT NULL DEFAULT true,
  primera_vez timestamptz NOT NULL DEFAULT now(),
  ultima_vez timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fecha_entrega, tipo, id_cliente)
);

CREATE TABLE IF NOT EXISTS pedidos_alertas_observaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha_entrega date NOT NULL,
  -- null = observación general del día
  id_cliente integer,
  texto text NOT NULL,
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pedidos_alertas_observaciones_fecha_idx
  ON pedidos_alertas_observaciones (fecha_entrega);

ALTER TABLE pedidos_alertas_dias ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos_alertas ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedidos_alertas_observaciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pedidos_alertas_dias_read" ON pedidos_alertas_dias;
CREATE POLICY "pedidos_alertas_dias_read" ON pedidos_alertas_dias
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "pedidos_alertas_read" ON pedidos_alertas;
CREATE POLICY "pedidos_alertas_read" ON pedidos_alertas
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "pedidos_alertas_observaciones_read" ON pedidos_alertas_observaciones;
CREATE POLICY "pedidos_alertas_observaciones_read" ON pedidos_alertas_observaciones
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "pedidos_alertas_observaciones_write" ON pedidos_alertas_observaciones;
CREATE POLICY "pedidos_alertas_observaciones_write" ON pedidos_alertas_observaciones
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = auth.uid() AND p.role IN ('admin', 'supervisor', 'admin_rrhh')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = auth.uid() AND p.role IN ('admin', 'supervisor', 'admin_rrhh')
  ));
