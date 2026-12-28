-- Formación desde la matinal: al marcar asistencia, cada uno elige camión y rol
-- (chofer / ayudante) y el chofer puede cargar a todo su equipo.
--
-- Se escribe en la misma `salidas_programadas` que usa /salidas, así Mis
-- Rechazos, bultos por empleado y Cómo Venimos la toman sin cambios.
--
--   ayudanteN_texto: eventuales sin legajo (nombre libre). Excluyente con
--                    ayudanteN_empleado_id: un lugar es de un empleado O de un eventual.
--   origen:          'administracion' (/salidas) o 'matinal' (la cargó el equipo).
--   updated_by:      quién hizo el último cambio.
--
-- Idempotente. Se aplica en ambos tenants (columnas compartidas); la pantalla
-- es solo de Pampeana.

alter table public.salidas_programadas
  add column if not exists ayudante1_texto text,
  add column if not exists ayudante2_texto text,
  add column if not exists origen text not null default 'administracion',
  add column if not exists updated_by uuid;

alter table public.salidas_programadas drop constraint if exists salidas_prog_origen_chk;
alter table public.salidas_programadas
  add constraint salidas_prog_origen_chk check (origen in ('administracion', 'matinal'));

alter table public.salidas_programadas drop constraint if exists salidas_prog_ayudante_unico_chk;
alter table public.salidas_programadas
  add constraint salidas_prog_ayudante_unico_chk check (
    (ayudante1_empleado_id is null or ayudante1_texto is null)
    and (ayudante2_empleado_id is null or ayudante2_texto is null)
  );

notify pgrst, 'reload schema';
