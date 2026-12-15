-- =============================================
-- Inversiones por paquete de la formulación del presupuesto
-- =============================================
-- Cada dueño de paquete carga sus inversiones (CAPEX) en la formulación, en la
-- MISMA tabla del módulo Inversiones: así aparecen en la solapa Inversiones
-- (CAPEX, Gantt, seguimiento) sin duplicar nada. La columna dice de qué
-- paquete es; las inversiones viejas quedan sin paquete (NULL).
-- =============================================

ALTER TABLE presupuestos_inversiones
  ADD COLUMN IF NOT EXISTS paquete_area text
    CHECK (paquete_area IS NULL OR paquete_area IN
      ('administracion','ventas','rrhh','deposito','flota','entrega','acarreo'));

CREATE INDEX IF NOT EXISTS idx_presup_inversiones_paquete
  ON presupuestos_inversiones(anio, paquete_area);
