"use server"

import { finDeAnio } from "@/lib/anio"
import { IS_MISIONES } from "@/lib/empresa"
import { createClient } from "@/lib/supabase/server"
import { requireAuth, requireRole } from "@/lib/session"
import { loadEstadoPlan } from "@/lib/vehiculos/plan-mantenimiento"
import {
  loadServiceGeneral,
  estadoPorDias,
  type DocumentoVencimiento,
  type ServiceGeneralUnidad,
} from "@/lib/vehiculos/service-general"
import {
  startOfYear,
  today,
  daysBetween,
  fetchLecturas,
  kmActualPorDominio,
  type LecturaSugerida,
} from "@/lib/vehiculos/lecturas"
import { validarLectura } from "@/lib/vehiculos/validar-lectura"
import { bajaDeUnidad, type UnidadCatalogo } from "@/lib/vehiculos/unidad-de-baja"
import { horasEntre } from "@/lib/vehiculos/tiempo-resolucion"
import { esFocoDeMantenimiento } from "@/lib/vehiculos/focos-checklist"
import { marcarEpisodios } from "@/lib/vehiculos/episodios-foco"
import { TAREAS_CIL } from "@/lib/flota/cil-tareas"
import {
  TAREA_CONTROL_ACEITE,
  leerControlAceite,
  type ControlAceite,
} from "@/lib/flota/cil-aceite"
import {
  analizarPolitica,
  CAUSA_DIFERENCIA_LABEL,
  type CausaDiferencia,
  type PoliticaItem,
  type ResumenPolitica,
} from "@/lib/flota/inventario-politica"
import { sugerirSistema } from "@/lib/flota/sistemas-ot"
import {
  analizarRecurrencia,
  type AnalisisRecurrencia,
} from "@/lib/flota/recurrencia-correctivos"
import type {
  CostosMantenimiento,
  DiaRuteo,
  EstadoPlanVehiculo,
  FlotaIndisponibilidad,
  MantenimientoCategoria,
  MantenimientoEstado,
  MantenimientoPlanOverride,
  MantenimientoPlanTarea,
  MantenimientoPlanTareaHistorial,
  MantenimientoProveedor,
  MantenimientoRealizado,
  MantenimientoSistema,
  MantenimientoTareaReprogramada,
  MantenimientoTipo,
  PlanEvolucionOrigen,
  VehiculoTipo,
} from "@/types/database"

// ==================== ESTADO DEL PLAN ====================

export async function getEstadoPlanFlota(): Promise<
  | {
      data: {
        estados: EstadoPlanVehiculo[]
        tareas: MantenimientoPlanTarea[]
        overrides: MantenimientoPlanOverride[]
        ultimasLecturas: Record<string, LecturaSugerida[]>
        historialLecturas: Record<string, LecturaSugerida[]>
      }
    }
  | { error: string }
> {
  try {
    await requireAuth()
    const { estados, tareas, overrides, ultimasLecturas, historialLecturas } =
      await loadEstadoPlan()
    return { data: { estados, tareas, overrides, ultimasLecturas, historialLecturas } }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== TABLERO OPERATIVO ====================

export interface TableroAlertaTri {
  vencidas: number
  hoy: number
  proximas: number
}

export interface TableroResumen {
  pendientes: {
    otAbiertas: number
    trabajosPendientes: number
    novedadesSinResolver: number
    ocSinCompra: number
  }
  hoy: {
    vehiculosChecklist: number
    novedadesCreadas: number
    otCreadas: number
    otCerradasTecnica: number
    otCerradasCompleta: number
    llantasInspeccionadas: number
  }
  alertas: {
    mantenimiento: TableroAlertaTri
    docsVehiculos: TableroAlertaTri
    docsPersonal: TableroAlertaTri
    docsProveedores: TableroAlertaTri
    proximoChecklist: TableroAlertaTri
    llantas: { profundidadBaja: number; presionBaja: number; presionAlta: number }
    inventario: { minimaSuperada: number; maximaSuperada: number }
  }
}

// Unidades dadas de baja (vendidas/retiradas): siguen en el catálogo con
// active=false para conservar su historial de OTs/checklists.
export interface UnidadBaja {
  dominio: string
  descripcion: string | null
  tipo: string | null
}

// Umbrales de llantas (orientativos, ajustables luego por config).
const LLANTA_PROF_MIN_MM = 3
const LLANTA_PRESION_MIN_PSI = 90
const LLANTA_PRESION_MAX_PSI = 120

function triVacio(): TableroAlertaTri {
  return { vencidas: 0, hoy: 0, proximas: 0 }
}

function clasificarDias(tri: TableroAlertaTri, dias: number) {
  if (dias < 0) tri.vencidas++
  else if (dias === 0) tri.hoy++
  else if (dias <= 30) tri.proximas++
}

export async function getTableroOperativo(): Promise<
  | {
      data: {
        programacion: ServiceGeneralUnidad[]
        documentos: DocumentoVencimiento[]
        resumen: TableroResumen
        unidadesBaja: UnidadBaja[]
      }
    }
  | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const hoy = today()

    const programacion = await loadServiceGeneral()

    const [
      catsRes,
      reqsRes,
      otRes,
      chkRes,
      vehRes,
      bajasRes,
      novRes,
      llantasRes,
      repuestosRes,
      ocRes,
    ] = await Promise.all([
      supabase
        .from("requisitos_legales_categorias")
        .select("id, nombre, tipo_identificador"),
      supabase
        .from("requisitos_legales")
        .select("id, nombre, fecha_vencimiento, categoria_id")
        .not("fecha_vencimiento", "is", null)
        .order("fecha_vencimiento"),
      supabase
        .from("mantenimiento_realizados")
        .select("estado, costo, created_at, updated_at"),
      supabase.from("checklist_vehiculos").select("dominio, fecha, tipo"),
      supabase.from("catalogo_vehiculos").select("dominio, tipo").eq("active", true),
      supabase
        .from("catalogo_vehiculos")
        .select("dominio, descripcion, tipo")
        .eq("active", false)
        .order("dominio"),
      supabase.from("mantenimiento_novedades").select("estado, fecha"),
      // Mediciones de cubiertas INSTALADAS (módulo Neumáticos): de acá salen
      // las alertas de profundidad/presión y las inspeccionadas hoy.
      supabase
        .from("mantenimiento_neumatico_mediciones")
        .select(
          "neumatico_id, fecha, profundidad_mm, presion_psi, neumatico:mantenimiento_neumaticos!inner(estado)"
        )
        .eq("neumatico.estado", "instalado"),
      selectRepuestosPanol(supabase, "stock_actual, stock_min, stock_max"),
      supabase.from("mantenimiento_ordenes_compra").select("estado"),
    ])
    for (const r of [
      catsRes, reqsRes, otRes, chkRes, vehRes, bajasRes, novRes, llantasRes, repuestosRes, ocRes,
    ]) {
      if (r.error) throw new Error(r.error.message)
    }

    // --- Categorías de documentos por tipo de identificador ---
    const catTipo = new Map<string, string>()
    const catNombre = new Map<string, string>()
    for (const c of (catsRes.data || []) as Array<{
      id: string
      nombre: string
      tipo_identificador: string
    }>) {
      catTipo.set(c.id, c.tipo_identificador)
      catNombre.set(c.id, c.nombre)
    }

    // Catálogo completo (activas + de baja): el papel de una unidad que ya no
    // está en el parque no tiene que pedir renovación. Ver unidad-de-baja.
    const catalogoUnidades: UnidadCatalogo[] = [
      ...((vehRes.data || []) as Array<{ dominio: string }>).map((v) => ({
        dominio: v.dominio,
        active: true,
      })),
      ...((bajasRes.data || []) as Array<{ dominio: string; descripcion: string | null }>).map(
        (v) => ({ dominio: v.dominio, active: false, descripcion: v.descripcion })
      ),
    ]

    // --- Documentos: detalle de vehículos + buckets por tipo ---
    const documentos: DocumentoVencimiento[] = []
    const docsVehiculos = triVacio()
    const docsPersonal = triVacio()
    const docsProveedores = triVacio()
    for (const r of (reqsRes.data || []) as Array<{
      id: string
      nombre: string
      fecha_vencimiento: string
      categoria_id: string
    }>) {
      const venc = r.fecha_vencimiento.slice(0, 10)
      const dias = venc >= hoy ? daysBetween(hoy, venc) : -daysBetween(venc, hoy)
      const tipo = catTipo.get(r.categoria_id)
      if (tipo === "vehiculo") {
        // Unidad vendida o transferida (AF469UR a Misiones): el papel queda
        // cargado como historia, pero sale del aviso de fuera de servicio.
        if (bajaDeUnidad(catalogoUnidades, r.nombre)) continue
        clasificarDias(docsVehiculos, dias)
        documentos.push({
          id: r.id,
          dominio: r.nombre,
          categoria: catNombre.get(r.categoria_id) ?? "",
          fechaVencimiento: venc,
          diasRestantes: dias,
          estado: estadoPorDias(dias),
        })
      } else if (tipo === "persona") {
        clasificarDias(docsPersonal, dias)
      } else if (tipo === "proveedor") {
        clasificarDias(docsProveedores, dias)
      }
    }

    // --- Programaciones de mantenimiento (service general) ---
    const mantenimiento = triVacio()
    for (const p of programacion) {
      if (p.diasRestantes != null) clasificarDias(mantenimiento, p.diasRestantes)
    }

    // --- Órdenes de trabajo ---
    let otAbiertas = 0
    let trabajosPendientes = 0
    let otCreadas = 0
    let otCerradasTecnica = 0
    let otCerradasCompleta = 0
    for (const o of (otRes.data || []) as Array<{
      estado: string
      costo: number | null
      created_at: string
      updated_at: string
    }>) {
      if (o.estado === "programado") otAbiertas++
      else if (o.estado === "en_taller") trabajosPendientes++
      if (o.created_at?.slice(0, 10) === hoy) otCreadas++
      if (o.estado === "completado" && o.updated_at?.slice(0, 10) === hoy) {
        if (o.costo == null) otCerradasTecnica++
        else otCerradasCompleta++
      }
    }

    // --- Checklists: hechos hoy + programación (diaria) ---
    const ultimoChkPorDom = new Map<string, string>()
    const checklistHoy = new Set<string>()
    for (const c of (chkRes.data || []) as Array<{
      dominio: string
      fecha: string
      tipo: string
    }>) {
      const f = c.fecha.slice(0, 10)
      if (f === hoy) checklistHoy.add(c.dominio)
      const prev = ultimoChkPorDom.get(c.dominio)
      if (!prev || f > prev) ultimoChkPorDom.set(c.dominio, f)
    }
    const proximoChecklist = triVacio()
    for (const v of (vehRes.data || []) as Array<{ dominio: string; tipo: string | null }>) {
      // Solo unidades que hacen checklist de ruta. El autoelevador tiene el suyo
      // aparte, y el ACOPLADO no lleva ninguno: se revisa junto con el tractor que
      // lo arrastra. Contándolo, el `AF516JB` figuraba con el checklist vencido
      // desde siempre (nunca tuvo uno, ni puede tenerlo) e inflaba el tablero con
      // una falta que nadie puede resolver. El resto del módulo ya lo excluye
      // —ver `lib/vehiculos/disponibilidad-flota`—; acá faltaba.
      if (v.tipo === "autoelevador" || v.tipo === "acoplado") continue
      const ult = ultimoChkPorDom.get(v.dominio)
      const dias = ult ? daysBetween(ult, hoy) : 999
      if (dias >= 2) proximoChecklist.vencidas++
      else if (dias === 1) proximoChecklist.hoy++
      else proximoChecklist.proximas++ // hecho hoy → al día
    }

    // --- Novedades ---
    let novedadesSinResolver = 0
    let novedadesCreadas = 0
    for (const n of (novRes.data || []) as Array<{ estado: string; fecha: string }>) {
      if (n.estado !== "resuelta") novedadesSinResolver++
      if (n.fecha?.slice(0, 10) === hoy) novedadesCreadas++
    }

    // --- Llantas: última medición por cubierta instalada ---
    const ultLlanta = new Map<string, { fecha: string; prof: number | null; presion: number | null }>()
    let llantasInspeccionadas = 0
    for (const l of (llantasRes.data || []) as unknown as Array<{
      neumatico_id: string
      fecha: string
      profundidad_mm: number | null
      presion_psi: number | null
    }>) {
      if (l.fecha?.slice(0, 10) === hoy) llantasInspeccionadas++
      const prev = ultLlanta.get(l.neumatico_id)
      if (!prev || l.fecha > prev.fecha) {
        ultLlanta.set(l.neumatico_id, {
          fecha: l.fecha,
          prof: l.profundidad_mm != null ? Number(l.profundidad_mm) : null,
          presion: l.presion_psi != null ? Number(l.presion_psi) : null,
        })
      }
    }
    let profundidadBaja = 0
    let presionBaja = 0
    let presionAlta = 0
    for (const v of ultLlanta.values()) {
      if (v.prof != null && v.prof < LLANTA_PROF_MIN_MM) profundidadBaja++
      if (v.presion != null && v.presion < LLANTA_PRESION_MIN_PSI) presionBaja++
      if (v.presion != null && v.presion > LLANTA_PRESION_MAX_PSI) presionAlta++
    }

    // --- Inventario de repuestos ---
    let minimaSuperada = 0
    let maximaSuperada = 0
    for (const r of (repuestosRes.data || []) as unknown as Array<{
      stock_actual: number | null
      stock_min: number | null
      stock_max: number | null
    }>) {
      const act = Number(r.stock_actual ?? 0)
      if (r.stock_min != null && act <= Number(r.stock_min)) minimaSuperada++
      if (r.stock_max != null && act >= Number(r.stock_max)) maximaSuperada++
    }

    // --- Órdenes de compra ---
    let ocSinCompra = 0
    for (const o of (ocRes.data || []) as Array<{ estado: string }>) {
      if (o.estado === "pendiente") ocSinCompra++
    }

    const resumen: TableroResumen = {
      pendientes: { otAbiertas, trabajosPendientes, novedadesSinResolver, ocSinCompra },
      hoy: {
        vehiculosChecklist: checklistHoy.size,
        novedadesCreadas,
        otCreadas,
        otCerradasTecnica,
        otCerradasCompleta,
        llantasInspeccionadas,
      },
      alertas: {
        mantenimiento,
        docsVehiculos,
        docsPersonal,
        docsProveedores,
        proximoChecklist,
        llantas: { profundidadBaja, presionBaja, presionAlta },
        inventario: { minimaSuperada, maximaSuperada },
      },
    }

    const unidadesBaja = (bajasRes.data || []) as UnidadBaja[]

    return { data: { programacion, documentos, resumen, unidadesBaja } }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== PLANTILLAS ====================

/**
 * Por qué cambia el plan (R2.2.6). El trigger de auditoría guarda QUÉ cambió;
 * esto es el POR QUÉ, con las OT correctivas que lo justifican. Se anota sobre
 * la fila del historial que el trigger acaba de escribir.
 */
interface MotivoEvolucionInput {
  motivo: string
  origen?: PlanEvolucionOrigen | null
  /** OT (mantenimiento_realizados.id) que originaron el cambio. */
  otIds?: string[] | null
  sistema?: MantenimientoSistema | null
}

interface PlanTareaInput {
  codigo: string
  nombre: string
  categoria: MantenimientoCategoria
  tipo_vehiculo: VehiculoTipo
  frecuencia_km?: number | null
  frecuencia_meses?: number | null
  frecuencia_horas?: number | null
  orden?: number
  /** Obligatorio: sin motivo el cambio del plan no se puede defender en la auditoría. */
  motivo: string
  origen?: PlanEvolucionOrigen | null
  otIds?: string[] | null
  sistema?: MantenimientoSistema | null
}

const MOTIVO_MIN = 10

function validarMotivo(motivo: string | undefined): string | null {
  if (!motivo || motivo.trim().length < MOTIVO_MIN) {
    return `Contá por qué cambia el plan (al menos ${MOTIVO_MIN} caracteres): es lo que pide el R2.2.6.`
  }
  return null
}

function faltaColumna(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false
  if (error.code === "42703" || error.code === "PGRST204") return true
  return /column .* does not exist|Could not find the '.*' column/i.test(error.message ?? "")
}

const AVISO_SQL_EVOLUCION =
  "La tarea se guardó, pero el motivo no: falta aplicar APLICAR_EN_PAMPEANA_PLAN_MP_EVOLUCION.sql."

/**
 * Completa motivo/origen/OT en la fila MÁS NUEVA del historial de la tarea
 * (la que el trigger escribió recién). Si la columna todavía no existe —el
 * SQL lo corre otra persona después del deploy— la tarea queda guardada igual
 * y se devuelve un aviso en vez de romper la carga.
 */
async function anotarMotivoHistorial(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tareaId: string,
  input: MotivoEvolucionInput
): Promise<string | undefined> {
  const { data: fila, error } = await supabase
    .from("mantenimiento_plan_tareas_historial")
    .select("id, changed_at")
    .eq("tarea_id", tareaId)
    .order("changed_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error || !fila) return "La tarea se guardó, pero no se encontró el cambio en el historial para anotarle el motivo."
  // Protección: que sea el cambio de recién y no uno de otra sesión.
  const hace = Date.now() - new Date(fila.changed_at as string).getTime()
  if (hace > 2 * 60_000) return "La tarea se guardó sin cambios visibles: no hay fila nueva en el historial para el motivo."
  const upd = await supabase
    .from("mantenimiento_plan_tareas_historial")
    .update({
      motivo: input.motivo.trim(),
      origen: input.origen ?? null,
      ot_ids: input.otIds && input.otIds.length > 0 ? input.otIds : null,
      sistema: input.sistema ?? null,
    })
    .eq("id", fila.id as string)
  if (upd.error) return faltaColumna(upd.error) ? AVISO_SQL_EVOLUCION : upd.error.message
  return undefined
}

export async function createPlanTarea(
  input: PlanTareaInput
): Promise<{ data: MantenimientoPlanTarea; warning?: string } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    if (!input.frecuencia_km && !input.frecuencia_meses && !input.frecuencia_horas) {
      return { error: "Definí al menos una frecuencia (km, meses u horas)" }
    }
    const errorMotivo = validarMotivo(input.motivo)
    if (errorMotivo) return { error: errorMotivo }
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("mantenimiento_plan_tareas")
      .insert({
        codigo: input.codigo.trim().toLowerCase().replace(/\s+/g, "_"),
        nombre: input.nombre.trim(),
        categoria: input.categoria,
        tipo_vehiculo: input.tipo_vehiculo,
        frecuencia_km: input.frecuencia_km || null,
        frecuencia_meses: input.frecuencia_meses || null,
        frecuencia_horas: input.frecuencia_horas || null,
        orden: input.orden ?? 0,
        created_by: profile.id,
      })
      .select()
      .single()
    if (error) return { error: error.message }
    const tarea = data as MantenimientoPlanTarea
    const warning = await anotarMotivoHistorial(supabase, tarea.id, input)
    return warning ? { data: tarea, warning } : { data: tarea }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function updatePlanTarea(
  id: string,
  input: Partial<PlanTareaInput> & { activo?: boolean }
): Promise<{ data: MantenimientoPlanTarea; warning?: string } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const errorMotivo = validarMotivo(input.motivo)
    if (errorMotivo) return { error: errorMotivo }
    const supabase = await createClient()
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (input.nombre !== undefined) patch.nombre = input.nombre.trim()
    if (input.categoria !== undefined) patch.categoria = input.categoria
    if (input.frecuencia_km !== undefined) patch.frecuencia_km = input.frecuencia_km || null
    if (input.frecuencia_meses !== undefined) patch.frecuencia_meses = input.frecuencia_meses || null
    if (input.frecuencia_horas !== undefined) patch.frecuencia_horas = input.frecuencia_horas || null
    if (input.orden !== undefined) patch.orden = input.orden
    if (input.activo !== undefined) patch.activo = input.activo

    const { data, error } = await supabase
      .from("mantenimiento_plan_tareas")
      .update(patch)
      .eq("id", id)
      .select()
      .single()
    if (error) return { error: error.message }
    const tarea = data as MantenimientoPlanTarea
    const warning = await anotarMotivoHistorial(supabase, tarea.id, {
      motivo: input.motivo!,
      origen: input.origen,
      otIds: input.otIds,
      sistema: input.sistema,
    })
    return warning ? { data: tarea, warning } : { data: tarea }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Documenta un cambio viejo del plan (los 140 de jul–sep 2026 nacieron sin
 * motivo). Es lo que le falta al R2.2.6: "se agregó X porque fallaba Y".
 */
export async function explicarCambioPlan(
  historialId: string,
  input: MotivoEvolucionInput
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const errorMotivo = validarMotivo(input.motivo)
    if (errorMotivo) return { error: errorMotivo }
    const supabase = await createClient()
    const { error } = await supabase
      .from("mantenimiento_plan_tareas_historial")
      .update({
        motivo: input.motivo.trim(),
        origen: input.origen ?? null,
        ot_ids: input.otIds && input.otIds.length > 0 ? input.otIds : null,
        sistema: input.sistema ?? null,
      })
      .eq("id", historialId)
    if (error) {
      return {
        error: faltaColumna(error)
          ? "Falta aplicar APLICAR_EN_PAMPEANA_PLAN_MP_EVOLUCION.sql para guardar motivos."
          : error.message,
      }
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Historial de cambios del plan preventivo con el nombre de quien lo hizo.
 * Si las columnas de motivo todavía no existen, devuelve las filas igual
 * (sin motivo) y `sqlPendiente = true` para que la pantalla lo avise.
 */
export async function getHistorialPlan(): Promise<
  { data: { filas: MantenimientoPlanTareaHistorial[]; sqlPendiente: boolean } } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    let sqlPendiente = false
    const base = "id, tarea_id, accion, datos_antes, datos_despues, changed_by, changed_at"
    const leer = (columnas: string) =>
      supabase
        .from("mantenimiento_plan_tareas_historial")
        .select(columnas)
        .order("changed_at", { ascending: false })
    let { data, error } = await leer(`${base}, motivo, origen, ot_ids, sistema`)
    if (error && faltaColumna(error)) {
      sqlPendiente = true
      ;({ data, error } = await leer(base))
    }
    if (error) return { error: error.message }
    const filas = (data ?? []) as unknown as MantenimientoPlanTareaHistorial[]

    const ids = [...new Set(filas.map((f) => f.changed_by).filter((x): x is string => !!x))]
    if (ids.length > 0) {
      const { data: perfiles } = await supabase.from("profiles").select("id, nombre").in("id", ids)
      const nombres = new Map(
        ((perfiles ?? []) as Array<{ id: string; nombre: string | null }>).map((p) => [p.id, p.nombre])
      )
      for (const f of filas) f.autor_nombre = f.changed_by ? (nombres.get(f.changed_by) ?? null) : null
    }
    return { data: { filas, sqlPendiente } }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Correctivos recurrentes por sistema + evolución del plan (R2.2.6). Trae 24
 * meses de OT (la recurrencia mira 12; el efecto de cada cambio, 6 a cada
 * lado) sin depender de la ventana de la grilla de OT.
 */
export async function getRecurrenciaCorrectivos(): Promise<
  { data: AnalisisRecurrencia & { sqlPendiente: boolean } } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const desde = new Date()
    desde.setMonth(desde.getMonth() - 24)
    const [otsRes, tareasRes, histRes] = await Promise.all([
      supabase
        .from("mantenimiento_realizados")
        .select(
          "*, tareas:mantenimiento_realizado_tareas(*), repuestos:mantenimiento_realizado_repuestos(*)"
        )
        .gte("fecha", desde.toISOString().slice(0, 10))
        .order("fecha", { ascending: false }),
      supabase.from("mantenimiento_plan_tareas").select("*"),
      getHistorialPlan(),
    ])
    if (otsRes.error) return { error: otsRes.error.message }
    if (tareasRes.error) return { error: tareasRes.error.message }
    if ("error" in histRes) return { error: histRes.error }
    const analisis = analizarRecurrencia({
      mantenimientos: (otsRes.data ?? []) as MantenimientoRealizado[],
      tareasPlan: (tareasRes.data ?? []) as MantenimientoPlanTarea[],
      historial: histRes.data.filas,
      hoy: today(),
    })
    return { data: { ...analisis, sqlPendiente: histRes.data.sqlPendiente } }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function upsertPlanOverride(input: {
  dominio: string
  tareaId: string
  frecuencia_km?: number | null
  frecuencia_meses?: number | null
  frecuencia_horas?: number | null
  activo?: boolean
}): Promise<{ data: MantenimientoPlanOverride } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("mantenimiento_plan_overrides")
      .upsert(
        {
          dominio: input.dominio.trim().toUpperCase(),
          tarea_id: input.tareaId,
          frecuencia_km: input.frecuencia_km ?? null,
          frecuencia_meses: input.frecuencia_meses ?? null,
          frecuencia_horas: input.frecuencia_horas ?? null,
          activo: input.activo ?? true,
          created_by: profile.id,
        },
        { onConflict: "dominio,tarea_id" }
      )
      .select()
      .single()
    if (error) return { error: error.message }
    return { data: data as MantenimientoPlanOverride }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function deletePlanOverride(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase.from("mantenimiento_plan_overrides").delete().eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== MANTENIMIENTOS ====================

interface MantenimientoFilter {
  dominio?: string
  tipo?: MantenimientoTipo
  estado?: MantenimientoEstado
  fechaDesde?: string
  fechaHasta?: string
  limit?: number
}

export async function getMantenimientos(
  filters?: MantenimientoFilter
): Promise<{ data: MantenimientoRealizado[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()

    let query = supabase
      .from("mantenimiento_realizados")
      .select(
        "*, tareas:mantenimiento_realizado_tareas(*), repuestos:mantenimiento_realizado_repuestos(*), facturas:mantenimiento_realizado_facturas(*)"
      )
      .order("fecha", { ascending: false })
      .order("created_at", { ascending: false })

    if (filters?.dominio) query = query.eq("dominio", filters.dominio)
    if (filters?.tipo) query = query.eq("tipo", filters.tipo)
    if (filters?.estado) query = query.eq("estado", filters.estado)
    if (filters?.fechaDesde) query = query.gte("fecha", filters.fechaDesde)
    if (filters?.fechaHasta) query = query.lte("fecha", filters.fechaHasta)
    if (filters?.limit) query = query.limit(filters.limit)

    const { data, error } = await query
    if (error) return { error: error.message }
    return { data: (data || []) as MantenimientoRealizado[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Sugiere el siguiente N° de OT = (máximo N° de OT numérico cargado) + 1, para
 * prellenar el campo al crear una orden. Es solo una sugerencia editable: los
 * N° de OT históricos son enteros correlativos (migrados de Cloudfleet). Cadena
 * vacía si todavía no hay ninguna OT numérica. Recorre TODAS las filas (no el
 * límite de la grilla) para no sugerir un número ya usado.
 */
// Siguiente correlativo de OT = mayor numero_ot puramente numérico + 1 (las OT
// importadas de Cloudfleet también cuentan: la serie manual continúa la de
// Cloudfleet, que quedó discontinuado). Arranca en 1 si no hay ninguna.
async function calcularSiguienteNumeroOt(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<string> {
  const { data, error } = await supabase
    .from("mantenimiento_realizados")
    .select("numero_ot")
    .not("numero_ot", "is", null)
  if (error) throw new Error(error.message)
  let max = 0
  for (const r of (data || []) as Array<{ numero_ot: string | null }>) {
    const n = (r.numero_ot ?? "").trim()
    if (/^\d+$/.test(n)) max = Math.max(max, parseInt(n, 10))
  }
  return String(max + 1)
}

/**
 * Verifica que el N° de OT no esté ya usado por otra orden. El correlativo se
 * sugiere como "último + 1" al ABRIR el formulario, así que dos cargas
 * simultáneas (o varias seguidas sin recargar) tomaban el mismo número: pasó
 * con las OT 1719, 1726 y 1740. La base tiene un índice único, pero acá se
 * valida antes para devolver un mensaje entendible en vez del error de Postgres.
 */
async function numeroOtEnUso(
  supabase: Awaited<ReturnType<typeof createClient>>,
  numeroOt: string,
  excluirId?: string
): Promise<string | null> {
  const limpio = numeroOt.trim()
  if (!limpio) return null
  let q = supabase
    .from("mantenimiento_realizados")
    .select("dominio, fecha")
    .eq("numero_ot", limpio)
    .limit(1)
  if (excluirId) q = q.neq("id", excluirId)
  const { data } = await q
  const otra = (data ?? [])[0] as { dominio: string; fecha: string } | undefined
  if (!otra) return null
  const fecha = otra.fecha.slice(0, 10).split("-").reverse().join("/")
  return `El N° de OT ${limpio} ya está usado por la orden de ${otra.dominio} del ${fecha}. Poné otro número.`
}

export async function getSiguienteNumeroOt(): Promise<
  { data: string } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    return { data: await calcularSiguienteNumeroOt(supabase) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== SYNC OT → NEUMÁTICOS ====================

// Una OT completada cuyas tareas (u observaciones) mencionan rotación o
// alineación/balanceo registra automáticamente esa rotación/alineación en el
// módulo Neumáticos, vinculada por ot_id (carga única: la OT). Si la OT deja
// de estar completada o pierde la tarea, el registro vinculado se elimina.
function normalizarTexto(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
}

async function sincronizarNeumaticosDesdeOt(
  supabase: Awaited<ReturnType<typeof createClient>>,
  otId: string
): Promise<void> {
  const { data: ot } = await supabase
    .from("mantenimiento_realizados")
    .select(
      "id, dominio, fecha, estado, odometro, taller, costo, numero_ot, observaciones, tareas:mantenimiento_realizado_tareas(descripcion)"
    )
    .eq("id", otId)
    .single()
  if (!ot) return

  const textos = [
    ...((ot.tareas as Array<{ descripcion: string | null }> | null) ?? []).map(
      (t) => t.descripcion ?? ""
    ),
    ot.observaciones ?? "",
  ].map(normalizarTexto)
  const tieneRotacion = textos.some((t) => t.includes("rotacion"))
  const tieneAlineacion = textos.some(
    (t) => t.includes("alineacion") || t.includes("balanceo")
  )
  const completada = ot.estado === "completado"

  const sync = async (
    tabla: "mantenimiento_rotaciones" | "mantenimiento_alineaciones",
    aplica: boolean,
    valores: Record<string, unknown>
  ) => {
    if (aplica && completada) {
      const { data: previo } = await supabase
        .from(tabla)
        .select("id")
        .eq("ot_id", ot.id)
        .maybeSingle()
      if (previo) {
        await supabase.from(tabla).update(valores).eq("id", previo.id)
      } else {
        await supabase.from(tabla).insert({ ...valores, ot_id: ot.id })
      }
    } else {
      await supabase.from(tabla).delete().eq("ot_id", ot.id)
    }
  }

  const base = {
    dominio: ot.dominio,
    fecha: ot.fecha,
    km: ot.odometro ?? null,
    observaciones: `Desde OT${ot.numero_ot ? ` #${ot.numero_ot}` : ""}`,
  }
  await sync("mantenimiento_rotaciones", tieneRotacion, base)
  await sync("mantenimiento_alineaciones", tieneAlineacion, {
    ...base,
    costo: ot.costo ?? null,
    proveedor: ot.taller ?? null,
  })
}

interface MantenimientoTareaInput {
  tareaId?: string
  descripcion?: string
  costo?: number
}

interface MantenimientoRepuestoInput {
  descripcion: string
  cantidad?: number
  costoUnitario?: number | null
  /**
   * Ítem del pañol del que sale la pieza. Si viene, la base descuenta el stock
   * sola (trigger `trg_ot_repuesto_stock_ins`) y deja el movimiento enganchado.
   * Si no viene, es un repuesto comprado para la OT: no toca el inventario.
   */
  repuestoId?: string | null
}

/**
 * Comprobante de la OT. Una OT puede tener varios (los repuestos los factura un
 * proveedor y la mano de obra otro), cada uno con su número, monto y adjunto.
 */
interface MantenimientoFacturaInput {
  proveedor?: string | null
  numero?: string | null
  montoTotal?: number | null
  adjuntoUrl?: string | null
  /** mano_obra | repuestos | mixta. Ver `FacturaConcepto`. */
  concepto?: string | null
}

const CONCEPTOS_FACTURA = new Set(["mano_obra", "repuestos", "mixta"])

/** Descarta las filas vacías del editor y las numera para conservar el orden. */
function facturasParaGuardar(
  facturas: MantenimientoFacturaInput[],
  mantenimientoId: string
) {
  return facturas
    .filter(
      (f) =>
        f.proveedor?.trim() ||
        f.numero?.trim() ||
        f.montoTotal != null ||
        f.adjuntoUrl?.trim()
    )
    .map((f, i) => ({
      mantenimiento_id: mantenimientoId,
      proveedor: f.proveedor?.trim() || null,
      numero: f.numero?.trim() || null,
      monto_total: f.montoTotal ?? null,
      adjunto_url: f.adjuntoUrl?.trim() || null,
      concepto: f.concepto && CONCEPTOS_FACTURA.has(f.concepto) ? f.concepto : null,
      orden: i,
    }))
}

/**
 * ¿El error es "esta base todavía no tiene la columna concepto"?
 *
 * Postgres lo devuelve como 42703, pero el insert casi nunca llega a la base:
 * lo corta antes PostgREST contra su cache de esquema y el código que vuelve es
 * PGRST204 ("Could not find the 'concepto' column of
 * 'mantenimiento_realizado_facturas' in the schema cache"). Se miran los dos.
 */
function faltaColumnaConcepto(error: { code?: string | null; message?: string | null }) {
  if (error.code === "42703" || error.code === "PGRST204") return true
  const msg = error.message ?? ""
  return /concepto/i.test(msg) && /schema cache|does not exist|no existe/i.test(msg)
}

/**
 * Inserta los comprobantes de la OT.
 *
 * 🚨 El código se deploya por push y el SQL lo corre otra persona después, así
 * que entre un momento y el otro la base todavía no tiene la columna `concepto`
 * (42703 / PGRST204). En ese hueco se guarda la factura igual, sin el concepto:
 * nunca se pierde una carga por una migración que falta.
 */
async function insertarFacturas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  filas: ReturnType<typeof facturasParaGuardar>
): Promise<{ error: string | null }> {
  const { error } = await supabase.from("mantenimiento_realizado_facturas").insert(filas)
  if (!error) return { error: null }
  if (!faltaColumnaConcepto(error)) return { error: error.message }
  const sinConcepto = filas.map((f) => {
    const fila = { ...f } as Partial<typeof f>
    delete fila.concepto
    return fila
  })
  const retry = await supabase.from("mantenimiento_realizado_facturas").insert(sinConcepto)
  return { error: retry.error ? retry.error.message : null }
}

/** Tarea del plan que quedó sin hacer en esta OT y se reprograma. */
interface MantenimientoReprogramadaInput {
  tareaId: string
  motivo?: string
  reprogramadaKm?: number | null
  reprogramadaFecha?: string | null
}

interface CreateMantenimientoInput {
  dominio: string
  fecha: string
  tipo: MantenimientoTipo
  estado?: MantenimientoEstado
  odometro?: number | null
  horometro?: number | null
  taller?: string
  costo?: number | null
  numero_factura?: string
  numero_ot?: string
  horas_mano_obra?: number | null
  costo_mano_obra?: number | null
  observaciones?: string
  es_service_general?: boolean
  /** 'neumaticos' para trabajos de cubiertas (se ven en la solapa Neumáticos). */
  rubro?: "general" | "neumaticos"
  evidencia_urls?: string[] | null
  fuera_servicio_desde?: string | null
  fuera_servicio_hasta?: string | null
  entrada_taller?: string | null
  salida_taller?: string | null
  /** Entrega comprometida por el taller (ANS de flota, puntualidad). */
  salida_comprometida?: string | null
  /** La unidad quedó parada fuera de la planta (punta de la pirámide). */
  auxilio_ruta?: boolean
  /** Sistema del vehículo (carrocería, pérdidas, luces…): base de la recurrencia (R2.2.6). */
  sistema?: MantenimientoSistema | null
  /**
   * 'checklist' = OT interna creada al resolver el plan de acción de un ítem NO
   * OK. Sin esto quedaban como 'manual' (default de la columna) y el análisis
   * de correctivos y la pirámide 4.2 sólo las reconocían por el taller.
   */
  origen?: "manual" | "checklist"
  tareas: MantenimientoTareaInput[]
  repuestos?: MantenimientoRepuestoInput[]
  /** Comprobantes de la OT (proveedor + nº + monto + adjunto). */
  facturas?: MantenimientoFacturaInput[]
  /** Tareas del plan que se dejaron sin hacer y quedan reprogramadas. */
  reprogramadas?: MantenimientoReprogramadaInput[]
}

const FACTURAS_BUCKET = "mantenimiento-evidencias"

/**
 * Sube las facturas/comprobantes de un mantenimiento al Storage y devuelve las
 * URLs públicas (para guardar en mantenimiento_realizados.evidencia_urls).
 * Recibe FormData con el campo `facturas` (uno o más File) y `dominio`.
 */
export async function subirFacturasMantenimiento(
  formData: FormData
): Promise<{ data: string[] } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const files = formData
      .getAll("facturas")
      .filter((f): f is File => f instanceof File && f.size > 0)
    if (files.length === 0) return { data: [] }
    const dominio = String(formData.get("dominio") || "SIN").trim().toUpperCase() || "SIN"
    const urls: string[] = []
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      const clean = file.name.replace(/[^a-zA-Z0-9._-]/g, "_")
      const path = `${dominio}/${Date.now()}-${i}-${clean}`
      const ab = await file.arrayBuffer()
      const { error } = await supabase.storage
        .from(FACTURAS_BUCKET)
        .upload(path, ab, {
          contentType: file.type || "application/octet-stream",
          upsert: false,
        })
      if (error) return { error: error.message }
      const { data: pub } = supabase.storage.from(FACTURAS_BUCKET).getPublicUrl(path)
      urls.push(pub.publicUrl)
    }
    return { data: urls }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// El período "fuera de servicio" (para la disponibilidad de flota) se deriva de
// la fecha de entrada/salida del taller, salvo que se pasen los campos
// fuera_servicio_* explícitos (compatibilidad con el toggle y otros llamadores).
function derivarFueraServicio(input: {
  entrada_taller?: string | null
  salida_taller?: string | null
  fuera_servicio_desde?: string | null
  fuera_servicio_hasta?: string | null
}): { desde: string | null; hasta: string | null } {
  const desde =
    input.fuera_servicio_desde !== undefined
      ? input.fuera_servicio_desde || null
      : input.entrada_taller
        ? input.entrada_taller.slice(0, 10)
        : null
  const hasta =
    input.fuera_servicio_hasta !== undefined
      ? input.fuera_servicio_hasta || null
      : input.salida_taller
        ? input.salida_taller.slice(0, 10)
        : null
  return { desde, hasta }
}

/**
 * Una OT completada con entrada de taller y sin salida deja la unidad fuera de
 * servicio PARA SIEMPRE: el período nunca cierra, la disponibilidad la cuenta
 * parada desde esa fecha y en la pantalla se ve como "→ sigue". Es lo que pasó
 * con la OT 1766 del AE908DH (entrada el 27/08, sin salida).
 *
 * Se valida sobre el período fuera de servicio ya derivado, así cubre tanto el
 * formulario (que carga entrada/salida) como los patches que mandan las fechas
 * sueltas.
 */
function validarVentanaTaller(v: {
  estado?: MantenimientoEstado | null
  entrada?: string | null
  salida?: string | null
  desde: string | null
  hasta: string | null
}): string | null {
  if (v.entrada && v.salida && v.salida < v.entrada) {
    return "La salida del taller no puede ser anterior a la entrada"
  }
  if (v.desde && v.hasta && v.hasta < v.desde) {
    return "El fin del período fuera de servicio no puede ser anterior al inicio"
  }
  if ((v.estado ?? "completado") !== "completado") return null
  if (v.desde && !v.hasta) {
    return "La OT está completada con entrada al taller y sin salida: cargá la salida. Si la unidad no perdió disponibilidad, dejá las dos vacías; si no, la unidad queda fuera de servicio para siempre."
  }
  return null
}

/**
 * Sincroniza las tareas del plan que quedaron sin hacer en una OT.
 *
 * - Registra/actualiza las reprogramadas que vienen en el formulario.
 * - Borra las que esta OT había dejado abiertas y ya no vienen (se corrigió).
 * - Cierra automáticamente las que SÍ se hicieron en esta OT (vengan de esta
 *   orden o de una anterior de la misma unidad).
 *
 * Nunca lanza: un problema acá no puede tumbar el guardado de la OT (lección de
 * los reverts de mantenimiento). Devuelve un aviso para mostrar en la UI.
 */
async function sincronizarTareasReprogramadas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  params: {
    mantenimientoId: string
    dominio: string
    /** Tareas del plan que sí se hicieron en esta OT. */
    tareasHechas: string[]
    reprogramadas: MantenimientoReprogramadaInput[]
    createdBy: string | null
  }
): Promise<string | null> {
  try {
    const nuevas = params.reprogramadas.filter((r) => r.tareaId)
    const idsNuevas = nuevas.map((r) => r.tareaId)

    // 1) Las que esta OT había dejado pendientes y ya no vienen: se resolvieron
    //    editando la orden, así que dejan de estar abiertas.
    const delQuery = supabase
      .from("mantenimiento_tareas_reprogramadas")
      .delete()
      .eq("mantenimiento_id", params.mantenimientoId)
      .eq("estado", "abierta")
    if (idsNuevas.length > 0) {
      await delQuery.not("tarea_id", "in", `(${idsNuevas.join(",")})`)
    } else {
      await delQuery
    }

    // 2) Alta/actualización. El índice único parcial admite una sola abierta por
    //    (dominio, tarea), así que si ya hay una se actualiza en lugar de duplicar.
    if (nuevas.length > 0) {
      const { data: abiertas } = await supabase
        .from("mantenimiento_tareas_reprogramadas")
        .select("id, tarea_id")
        .eq("dominio", params.dominio)
        .eq("estado", "abierta")
        .in("tarea_id", idsNuevas)
      const yaAbierta = new Map(
        ((abiertas || []) as Array<{ id: string; tarea_id: string }>).map((a) => [a.tarea_id, a.id])
      )
      for (const r of nuevas) {
        const fila = {
          motivo: r.motivo?.trim() || null,
          reprogramada_km: r.reprogramadaKm ?? null,
          reprogramada_fecha: r.reprogramadaFecha || null,
          updated_at: new Date().toISOString(),
        }
        const existente = yaAbierta.get(r.tareaId)
        if (existente) {
          await supabase
            .from("mantenimiento_tareas_reprogramadas")
            .update({ ...fila, mantenimiento_id: params.mantenimientoId })
            .eq("id", existente)
        } else {
          await supabase.from("mantenimiento_tareas_reprogramadas").insert({
            ...fila,
            mantenimiento_id: params.mantenimientoId,
            tarea_id: r.tareaId,
            dominio: params.dominio,
            estado: "abierta",
            created_by: params.createdBy,
          })
        }
      }
    }

    // 3) Cierre automático: lo que esta OT hizo deja de estar pendiente.
    const hechas = params.tareasHechas.filter(Boolean)
    if (hechas.length > 0) {
      await supabase
        .from("mantenimiento_tareas_reprogramadas")
        .update({
          estado: "resuelta",
          resuelta_mantenimiento_id: params.mantenimientoId,
          resuelta_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("dominio", params.dominio)
        .eq("estado", "abierta")
        .in("tarea_id", hechas)
    }
    return null
  } catch (e) {
    console.error("Sync tareas reprogramadas:", e)
    return e instanceof Error
      ? `La OT se guardó, pero las tareas reprogramadas no: ${e.message}`
      : "La OT se guardó, pero las tareas reprogramadas no."
  }
}

/**
 * Valida el odómetro/horómetro que se carga en una OT, con el MISMO criterio que
 * el checklist y las cargas de combustible.
 *
 * 🚨 Hasta el 24/08/2026 este era el único camino de carga de odómetro SIN
 * validar: `validarLectura` corría en checklist, combustible y urea, pero no
 * acá. Por ese agujero entró la OT 1758 del AE908DH con 131.940 km el 19/08
 * (real 142.790), y como el km actual de la unidad sale del máximo de las
 * lecturas aceptadas, ese dedazo arrastró el plan preventivo, la proyección del
 * service y la validación del checklist de salida.
 *
 * La lectura previa se busca hasta la FECHA de la OT, no hasta hoy: las órdenes
 * se cargan retroactivas (la factura del mes llega junta) y ahí el odómetro de
 * ese día es legítimamente menor al de hoy.
 */
async function validarMedicionOt(
  supabase: Awaited<ReturnType<typeof createClient>>,
  dominio: string,
  fecha: string,
  odometro: number | null | undefined,
  horometro: number | null | undefined,
  /**
   * Lectura que esta misma OT tiene guardada hoy. Se saca del historial antes de
   * validar: si no, corregir una OT cargada de más sería imposible —su propio
   * número mal sería el piso contra el que se la compara— y el dato malo
   * quedaría clavado para siempre.
   */
  propiaActual?: { fecha: string; valor: number } | null
): Promise<string | null> {
  const valor = odometro ?? horometro
  if (valor == null) return null
  const dom = dominio.trim().toUpperCase()

  const { data: veh } = await supabase
    .from("catalogo_vehiculos")
    .select("tipo")
    .eq("dominio", dom)
    .maybeSingle()
  const esHorometro = (veh?.tipo ?? "camion") === "autoelevador"

  let lecturas = await fetchLecturas({ dominio: dom, fechaHasta: fecha }, supabase)
  if (propiaActual) {
    let quitada = false
    lecturas = lecturas.filter((l) => {
      if (quitada) return true
      if (
        l.fuente === "mantenimiento" &&
        l.fecha === propiaActual.fecha &&
        l.odometro === propiaActual.valor
      ) {
        quitada = true
        return false
      }
      return true
    })
  }
  const previa = kmActualPorDominio(lecturas).get(dom) ?? null

  return validarLectura({ valor, previa, fecha, esHorometro })
}

/**
 * ¿Ya existe la columna `auxilio_ruta`? La agrega una migración y hasta que
 * corra hay que guardar la OT igual, sin el tilde: mandar la clave en el insert
 * tira 42703 y se caería toda la carga. Mismo criterio que el repuesto del plan
 * de acción.
 */
async function hayAuxilioRuta(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<boolean> {
  const sonda = await supabase.from("mantenimiento_realizados").select("auxilio_ruta").limit(1)
  return !sonda.error
}

/** Ídem para `salida_comprometida` (migración 20261107150000, ANS de flota). */
async function haySalidaComprometida(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<boolean> {
  const sonda = await supabase.from("mantenimiento_realizados").select("salida_comprometida").limit(1)
  return !sonda.error
}

/** Ídem para `sistema` (migración 20261104120000, R2.2.6). */
async function haySistemaOt(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<boolean> {
  const sonda = await supabase.from("mantenimiento_realizados").select("sistema").limit(1)
  return !sonda.error
}

export async function createMantenimiento(
  input: CreateMantenimientoInput
): Promise<{ data: MantenimientoRealizado; warning?: string } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    if (input.tareas.length === 0) {
      return { error: "Agregá al menos una tarea realizada" }
    }
    const supabase = await createClient()

    const errorMedicion = await validarMedicionOt(
      supabase,
      input.dominio,
      input.fecha,
      input.odometro,
      input.horometro
    )
    if (errorMedicion) return { error: errorMedicion }
    const fs = derivarFueraServicio(input)
    const errorTaller = validarVentanaTaller({
      estado: input.estado,
      entrada: input.entrada_taller,
      salida: input.salida_taller,
      desde: fs.desde,
      hasta: fs.hasta,
    })
    if (errorTaller) return { error: errorTaller }

    // Toda OT nueva queda numerada: si no vino un N° de OT, se asigna el
    // siguiente correlativo al momento de guardar (evita sugerencias viejas).
    const numeroOt =
      input.numero_ot?.trim() || (await calcularSiguienteNumeroOt(supabase))
    const repetido = await numeroOtEnUso(supabase, numeroOt)
    if (repetido) return { error: repetido }

    const { data, error } = await supabase
      .from("mantenimiento_realizados")
      .insert({
        dominio: input.dominio.trim().toUpperCase(),
        fecha: input.fecha,
        tipo: input.tipo,
        estado: input.estado ?? "completado",
        odometro: input.odometro ?? null,
        horometro: input.horometro ?? null,
        taller: input.taller?.trim() || null,
        costo: input.costo ?? null,
        numero_factura: input.numero_factura?.trim() || null,
        numero_ot: numeroOt,
        horas_mano_obra: input.horas_mano_obra ?? null,
        costo_mano_obra: input.costo_mano_obra ?? null,
        observaciones: input.observaciones?.trim() || null,
        es_service_general: input.es_service_general ?? false,
        rubro: input.rubro ?? "general",
        evidencia_urls: input.evidencia_urls ?? null,
        entrada_taller: input.entrada_taller || null,
        salida_taller: input.salida_taller || null,
        fuera_servicio_desde: fs.desde,
        fuera_servicio_hasta: fs.hasta,
        ...((await hayAuxilioRuta(supabase)) ? { auxilio_ruta: !!input.auxilio_ruta } : {}),
        ...(input.salida_comprometida !== undefined && (await haySalidaComprometida(supabase))
          ? { salida_comprometida: input.salida_comprometida || null }
          : {}),
        ...(input.sistema !== undefined && (await haySistemaOt(supabase))
          ? { sistema: input.sistema || null }
          : {}),
        // 'checklist' requiere el CHECK de APLICAR_EN_*_CORRECTIVO_2_4.sql,
        // que en Misiones todavía no está aplicado: allá queda el default.
        ...(input.origen && !IS_MISIONES ? { origen: input.origen } : {}),
        created_by: profile.id,
      })
      .select()
      .single()
    if (error) return { error: error.message }
    const mantenimiento = data as MantenimientoRealizado

    const { error: tareasError } = await supabase.from("mantenimiento_realizado_tareas").insert(
      input.tareas.map((t) => ({
        mantenimiento_id: mantenimiento.id,
        tarea_id: t.tareaId ?? null,
        descripcion: t.descripcion?.trim() || null,
        costo: t.costo ?? null,
      }))
    )
    if (tareasError) {
      // No dejar una cabecera huérfana si falló el detalle.
      await supabase.from("mantenimiento_realizados").delete().eq("id", mantenimiento.id)
      return { error: tareasError.message }
    }

    const repuestos = (input.repuestos ?? []).filter((r) => r.descripcion?.trim())
    if (repuestos.length > 0) {
      const { error: repError } = await supabase.from("mantenimiento_realizado_repuestos").insert(
        repuestos.map((r) => ({
          mantenimiento_id: mantenimiento.id,
          descripcion: r.descripcion.trim(),
          cantidad: r.cantidad && r.cantidad > 0 ? r.cantidad : 1,
          costo_unitario: r.costoUnitario ?? null,
          repuesto_id: r.repuestoId || null,
        }))
      )
      if (repError) {
        await supabase.from("mantenimiento_realizados").delete().eq("id", mantenimiento.id)
        return { error: repError.message }
      }
    }

    const facturas = facturasParaGuardar(input.facturas ?? [], mantenimiento.id)
    if (facturas.length > 0) {
      const { error: facError } = await insertarFacturas(supabase, facturas)
      if (facError) {
        await supabase.from("mantenimiento_realizados").delete().eq("id", mantenimiento.id)
        return { error: facError }
      }
    }

    try {
      await sincronizarNeumaticosDesdeOt(supabase, mantenimiento.id)
    } catch (e) {
      console.error("Sync Neumáticos desde OT:", e)
    }

    const warning = await sincronizarTareasReprogramadas(supabase, {
      mantenimientoId: mantenimiento.id,
      dominio: mantenimiento.dominio,
      tareasHechas: input.tareas.map((t) => t.tareaId).filter((id): id is string => !!id),
      reprogramadas: input.reprogramadas ?? [],
      createdBy: profile.id,
    })

    return warning ? { data: mantenimiento, warning } : { data: mantenimiento }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

interface UpdateMantenimientoInput {
  id: string
  fecha?: string
  tipo?: MantenimientoTipo
  estado?: MantenimientoEstado
  odometro?: number | null
  horometro?: number | null
  taller?: string
  costo?: number | null
  numero_factura?: string
  numero_ot?: string
  horas_mano_obra?: number | null
  costo_mano_obra?: number | null
  observaciones?: string
  es_service_general?: boolean
  rubro?: "general" | "neumaticos"
  evidencia_urls?: string[] | null
  fuera_servicio_desde?: string | null
  fuera_servicio_hasta?: string | null
  entrada_taller?: string | null
  salida_taller?: string | null
  /** Entrega comprometida por el taller (ANS de flota, puntualidad). */
  salida_comprometida?: string | null
  /** La unidad quedó parada fuera de la planta (punta de la pirámide). */
  auxilio_ruta?: boolean
  /** Sistema del vehículo al que pertenece el trabajo (R2.2.6). */
  sistema?: MantenimientoSistema | null
  /** Si se pasa, reemplaza el detalle completo de tareas. */
  tareas?: MantenimientoTareaInput[]
  /** Si se pasa, reemplaza el detalle completo de repuestos. */
  repuestos?: MantenimientoRepuestoInput[]
  /** Si se pasa, reemplaza la lista completa de comprobantes de la OT. */
  facturas?: MantenimientoFacturaInput[]
  /** Si se pasa, reemplaza las tareas del plan que quedaron reprogramadas. */
  reprogramadas?: MantenimientoReprogramadaInput[]
}

export async function updateMantenimiento(
  input: UpdateMantenimientoInput
): Promise<{ data: MantenimientoRealizado; warning?: string } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    // Mismo control que al crear: cerrar la OT también carga el kilometraje, y
    // ese camino es justamente por donde entró el 131.940 del AE908DH. El
    // dominio y la fecha salen de la OT si no vienen en el patch.
    const { data: actual } = await supabase
      .from("mantenimiento_realizados")
      .select(
        "dominio, fecha, estado, odometro, horometro, entrada_taller, salida_taller, fuera_servicio_desde, fuera_servicio_hasta"
      )
      .eq("id", input.id)
      .maybeSingle()

    if ((input.odometro != null || input.horometro != null) && actual) {
      const valorViejo = (actual.odometro ?? actual.horometro) as number | null
      const errorMedicion = await validarMedicionOt(
        supabase,
        actual.dominio as string,
        input.fecha ?? (actual.fecha as string),
        input.odometro,
        input.horometro,
        valorViejo != null
          ? { fecha: actual.fecha as string, valor: Number(valorViejo) }
          : null
      )
      if (errorMedicion) return { error: errorMedicion }
    }

    // La ventana de taller se valida sobre cómo queda la OT después del patch:
    // puede venir sólo el estado, sólo las fechas, o ninguna de las dos.
    if (actual) {
      const entrada =
        input.entrada_taller !== undefined
          ? input.entrada_taller || null
          : (actual.entrada_taller as string | null)
      const salida =
        input.salida_taller !== undefined
          ? input.salida_taller || null
          : (actual.salida_taller as string | null)
      const desde =
        input.fuera_servicio_desde !== undefined
          ? input.fuera_servicio_desde || null
          : input.entrada_taller !== undefined
            ? entrada?.slice(0, 10) ?? null
            : (actual.fuera_servicio_desde as string | null)
      const hasta =
        input.fuera_servicio_hasta !== undefined
          ? input.fuera_servicio_hasta || null
          : input.salida_taller !== undefined
            ? salida?.slice(0, 10) ?? null
            : (actual.fuera_servicio_hasta as string | null)
      const errorTaller = validarVentanaTaller({
        estado: (input.estado ?? actual.estado) as MantenimientoEstado,
        entrada,
        salida,
        desde,
        hasta,
      })
      if (errorTaller) return { error: errorTaller }
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (input.fecha !== undefined) patch.fecha = input.fecha
    if (input.tipo !== undefined) patch.tipo = input.tipo
    if (input.estado !== undefined) patch.estado = input.estado
    if (input.odometro !== undefined) patch.odometro = input.odometro
    if (input.horometro !== undefined) patch.horometro = input.horometro
    if (input.taller !== undefined) patch.taller = input.taller?.trim() || null
    if (input.costo !== undefined) patch.costo = input.costo
    if (input.numero_factura !== undefined)
      patch.numero_factura = input.numero_factura?.trim() || null
    if (input.numero_ot !== undefined) {
      const nuevoNumero = input.numero_ot?.trim() || null
      if (nuevoNumero) {
        const repetido = await numeroOtEnUso(supabase, nuevoNumero, input.id)
        if (repetido) return { error: repetido }
      }
      patch.numero_ot = nuevoNumero
    }
    if (input.horas_mano_obra !== undefined) patch.horas_mano_obra = input.horas_mano_obra
    if (input.costo_mano_obra !== undefined) patch.costo_mano_obra = input.costo_mano_obra
    if (input.observaciones !== undefined)
      patch.observaciones = input.observaciones?.trim() || null
    if (input.es_service_general !== undefined)
      patch.es_service_general = input.es_service_general
    if (input.rubro !== undefined) patch.rubro = input.rubro
    if (input.evidencia_urls !== undefined) patch.evidencia_urls = input.evidencia_urls
    if (input.entrada_taller !== undefined) patch.entrada_taller = input.entrada_taller || null
    if (input.salida_taller !== undefined) patch.salida_taller = input.salida_taller || null
    if (input.auxilio_ruta !== undefined && (await hayAuxilioRuta(supabase)))
      patch.auxilio_ruta = input.auxilio_ruta
    if (input.salida_comprometida !== undefined && (await haySalidaComprometida(supabase)))
      patch.salida_comprometida = input.salida_comprometida || null
    if (input.sistema !== undefined && (await haySistemaOt(supabase)))
      patch.sistema = input.sistema || null
    // Fuera de servicio: explícito si se pasa; si no, se deriva de entrada/salida.
    if (input.fuera_servicio_desde !== undefined)
      patch.fuera_servicio_desde = input.fuera_servicio_desde || null
    else if (input.entrada_taller !== undefined)
      patch.fuera_servicio_desde = input.entrada_taller ? input.entrada_taller.slice(0, 10) : null
    if (input.fuera_servicio_hasta !== undefined)
      patch.fuera_servicio_hasta = input.fuera_servicio_hasta || null
    else if (input.salida_taller !== undefined)
      patch.fuera_servicio_hasta = input.salida_taller ? input.salida_taller.slice(0, 10) : null

    const { data, error } = await supabase
      .from("mantenimiento_realizados")
      .update(patch)
      .eq("id", input.id)
      .select()
      .single()
    if (error) return { error: error.message }

    // La orden PROGRAMADA que dio origen a esta OT tiene que seguir su estado.
    // Sin esto, cerrar la OT desde Órdenes de Trabajo dejaba la programada en
    // "en taller" para siempre y el calendario la seguía mostrando pendiente:
    // es lo que dejó 13 órdenes colgadas en "planificada" hasta el 13/08/2026.
    if (input.estado === "completado" || input.estado === "en_taller") {
      const { error: sincErr } = await supabase
        .from("mantenimiento_ot_programadas")
        .update({ estado: input.estado === "completado" ? "realizada" : "en_taller" })
        .eq("realizado_id", input.id)
      // Un problema acá no puede tumbar el guardado de la OT.
      if (sincErr) console.error("No se pudo sincronizar la OT programada:", sincErr.message)
    }

    if (input.tareas) {
      if (input.tareas.length === 0) {
        return { error: "El mantenimiento debe conservar al menos una tarea" }
      }
      const { error: delError } = await supabase
        .from("mantenimiento_realizado_tareas")
        .delete()
        .eq("mantenimiento_id", input.id)
      if (delError) return { error: delError.message }
      const { error: insError } = await supabase.from("mantenimiento_realizado_tareas").insert(
        input.tareas.map((t) => ({
          mantenimiento_id: input.id,
          tarea_id: t.tareaId ?? null,
          descripcion: t.descripcion?.trim() || null,
          costo: t.costo ?? null,
        }))
      )
      if (insError) return { error: insError.message }
    }

    if (input.repuestos) {
      const { error: delRepError } = await supabase
        .from("mantenimiento_realizado_repuestos")
        .delete()
        .eq("mantenimiento_id", input.id)
      if (delRepError) return { error: delRepError.message }
      const repuestos = input.repuestos.filter((r) => r.descripcion?.trim())
      if (repuestos.length > 0) {
        const { error: insRepError } = await supabase
          .from("mantenimiento_realizado_repuestos")
          .insert(
            repuestos.map((r) => ({
              mantenimiento_id: input.id,
              descripcion: r.descripcion.trim(),
              cantidad: r.cantidad && r.cantidad > 0 ? r.cantidad : 1,
              costo_unitario: r.costoUnitario ?? null,
              repuesto_id: r.repuestoId || null,
            }))
          )
        if (insRepError) return { error: insRepError.message }
      }
    }

    if (input.facturas) {
      const { error: delFacError } = await supabase
        .from("mantenimiento_realizado_facturas")
        .delete()
        .eq("mantenimiento_id", input.id)
      if (delFacError) return { error: delFacError.message }
      const facturas = facturasParaGuardar(input.facturas, input.id)
      if (facturas.length > 0) {
        const { error: insFacError } = await insertarFacturas(supabase, facturas)
        if (insFacError) return { error: insFacError }
      }
    }

    try {
      await sincronizarNeumaticosDesdeOt(supabase, input.id)
    } catch (e) {
      console.error("Sync Neumáticos desde OT:", e)
    }

    const orden = data as MantenimientoRealizado
    // Solo se toca lo reprogramado si el formulario mandó el detalle de tareas
    // (el diálogo de edición corto no lo hace y no debe borrar nada).
    if (input.reprogramadas || input.tareas) {
      const warning = await sincronizarTareasReprogramadas(supabase, {
        mantenimientoId: orden.id,
        dominio: orden.dominio,
        tareasHechas: (input.tareas ?? [])
          .map((t) => t.tareaId)
          .filter((id): id is string => !!id),
        reprogramadas: input.reprogramadas ?? [],
        createdBy: null,
      })
      if (warning) return { data: orden, warning }
    }

    return { data: orden }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Tareas del plan que quedaron sin hacer en algún service y se reprogramaron.
 * Trae las abiertas y las ya cerradas (para poder mostrarlas en el detalle de la
 * OT que las generó). Query aparte del historial de OT: si esto falla, el
 * historial se sigue viendo.
 */
export async function getTareasReprogramadas(): Promise<
  { data: MantenimientoTareaReprogramada[] } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("mantenimiento_tareas_reprogramadas")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500)
    if (error) return { error: error.message }
    return { data: (data || []) as MantenimientoTareaReprogramada[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Cierra a mano una tarea reprogramada: 'resuelta' (se hizo, sin cargar OT) o
 * 'cancelada' (ya no corresponde hacerla).
 */
export async function cerrarTareaReprogramada(
  id: string,
  estado: "resuelta" | "cancelada"
): Promise<{ data: MantenimientoTareaReprogramada } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const ahora = new Date().toISOString()
    const { data, error } = await supabase
      .from("mantenimiento_tareas_reprogramadas")
      .update({ estado, resuelta_at: ahora, updated_at: ahora })
      .eq("id", id)
      .select()
      .single()
    if (error) return { error: error.message }
    return { data: data as MantenimientoTareaReprogramada }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Marca si una orden de trabajo saca (o no) la unidad de circulación, para la
 * disponibilidad de flota. ON → setea `fuera_servicio_desde` (reusa el que ya
 * tenga o, si no, la fecha de la OT) y deja el "hasta" como esté (NULL = sigue
 * fuera de servicio mientras la OT esté abierta). OFF → limpia el período, así
 * la OT deja de descontar disponibilidad. Atajo para no entrar al diálogo de
 * edición; las fechas finas se siguen pudiendo ajustar ahí.
 */
export async function setOrdenFueraServicio(
  id: string,
  saca: boolean
): Promise<{ data: MantenimientoRealizado } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const { data: actual, error: e0 } = await supabase
      .from("mantenimiento_realizados")
      .select("fecha, fuera_servicio_desde, fuera_servicio_hasta")
      .eq("id", id)
      .single()
    if (e0) return { error: e0.message }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (saca) {
      patch.fuera_servicio_desde =
        (actual.fuera_servicio_desde as string | null) || (actual.fecha as string)
      patch.fuera_servicio_hasta = (actual.fuera_servicio_hasta as string | null) ?? null
    } else {
      patch.fuera_servicio_desde = null
      patch.fuera_servicio_hasta = null
    }

    const { data, error } = await supabase
      .from("mantenimiento_realizados")
      .update(patch)
      .eq("id", id)
      .select()
      .single()
    if (error) return { error: error.message }
    return { data: data as MantenimientoRealizado }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function deleteMantenimiento(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin"])
    const supabase = await createClient()
    const { error } = await supabase.from("mantenimiento_realizados").delete().eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== CHECK LISTS (vista mantenimiento) ====================

/** Valores de respuesta que NO son un defecto (el resto observa el ítem). */
const VALORES_OK = new Set(["ok", "bueno"])

export type ChecklistPlanTipo = "correctivo" | "preventivo" | "proactivo"
export type ChecklistPlanEstado = "pendiente" | "en_proceso" | "resuelto"

export interface ChecklistPlanAccion {
  id: string
  respuestaId: string
  tipo: ChecklistPlanTipo
  estado: ChecklistPlanEstado
  descripcion: string
  fotoUrl: string | null
  fotoPath: string | null
  /** Momento en que el plan se cerró (lo sella la base). null = sigue abierto. */
  resueltoAt: string | null
  /** Repuesto del pañol que se usó para resolverlo. null = no salió nada del pañol. */
  repuestoId: string | null
  repuestoCantidad: number | null
  /** Egreso de pañol que este plan ya generó. Si está, no se vuelve a descontar. */
  movimientoId: string | null
  /**
   * OT en la que se repara el defecto.
   *
   * Último tramo de la cadena del rechazo: checklist rechazado → foco → plan de
   * acción → y si es más grave que un foco o un relay, una OT programada. null
   * = se resolvió sin OT, que es el caso de la enorme mayoría (foco, mica,
   * destellador).
   */
  otId: string | null
  /** N° de esa OT, resuelto en la misma consulta para mostrarlo en la fila. */
  otNumero: string | null
  otFecha: string | null
  otEstado: MantenimientoEstado | null
  createdAt: string
  updatedAt: string
}

export interface ChecklistItemNoOk {
  id: string
  checklistId: string
  fecha: string
  /** Timestamp de carga del checklist: arranque del tiempo de respuesta. */
  hora: string | null
  dominio: string
  chofer: string | null
  tipo: string // liberacion | retorno
  categoria: string
  item: string
  /** Id del ítem del checklist: identifica el foco a lo largo del tiempo. */
  itemId: string
  valor: string // nook | regular | malo
  critico: boolean
  comentario: string | null
  plan: ChecklistPlanAccion | null
  /** Horas entre la carga del checklist y el cierre del plan; null si sigue abierto. */
  horasResolucion: number | null
  /**
   * Cuándo ese mismo ítem volvió a dar OK en la unidad.
   *
   * Es la prueba de que el defecto se fue, y la carga el chofer. Se usa para los
   * focos SIN plan cerrado: sin esto, un ítem que nadie cerró en la app figuraba
   * "abierto hace 64 días" aunque el checklist del día siguiente ya lo mostrara
   * en OK. null = nunca volvió a darse OK (sigue abierto de verdad).
   */
  volvioOkAt: string | null
  /** Horas desde la carga hasta esa vuelta a OK. */
  horasHastaOk: number | null
  /**
   * Fecha del PRIMER reporte del mismo foco, si esta fila es una repetición.
   *
   * Un defecto que el chofer reporta todos los días hasta que se arregla es UN
   * foco con UN tiempo de respuesta, no catorce. La pérdida de fluidos del HELI1
   * se reportó 14 días seguidos en julio: contada fila por fila pinta 14 focos
   * rojos de días cada uno, cuando fue una sola parada mal atendida. Las
   * repeticiones se marcan y no vuelven a mostrar el número.
   * null = esta fila es el primer reporte del foco.
   */
  repeticionDe: string | null
  /**
   * Episodio al que pertenece esta marca: el id del primer reporte del problema.
   *
   * Es la clave con la que la pantalla lista focos en vez de marcas, cierra toda
   * la serie con UN plan y no deja crear una segunda OT por el mismo defecto.
   * Ver `lib/vehiculos/episodios-foco`.
   */
  episodioId: string
  /** Cuántas veces se reportó este mismo problema. */
  episodioReportes: number
  /** Primera detección del problema (arranque del tiempo de respuesta). */
  episodioDesde: string
  /** Timestamp de esa primera detección, para el reloj de lo que sigue abierto. */
  episodioHora: string | null
  /** Cierre del problema; null = sigue vivo por más que alguna fila diga OK. */
  episodioCierre: string | null
  /** true = lo cerró un plan de mantenimiento; false = la vuelta a OK del chofer. */
  episodioCierreFirme: boolean
  /**
   * EL tiempo de respuesta del problema: de la primera detección al cierre.
   * null = todavía abierto. Es el único número que hay que mirar: las
   * repeticiones no tienen el suyo.
   */
  horasEpisodio: number | null
  /**
   * El episodio nunca pasó de REGULAR: es una observación a seguir y no un
   * defecto que saque la unidad de servicio. Decide contra qué plazo se lee el
   * tiempo de respuesta — 7 días en vez de 24 h / 72 h (ver
   * `lib/vehiculos/tiempo-resolucion`). La severidad la manda la peor marca de
   * la serie, así que una observación que después se marcó NO OK da `false`.
   */
  episodioObservacion: boolean
}

/**
 * Columnas del plan de acción, de lo más nuevo a lo más viejo.
 *
 * 🚨 Son tres selects en cascada a propósito: el código se deploya por push y
 * el SQL lo corre otra persona después, así que entre un momento y el otro la
 * base tiene menos columnas que las que el código pide. Si un select falla con
 * `42703` (columna inexistente) se prueba el anterior, y así el módulo sigue
 * andando sin la funcionalidad nueva en vez de romperse entero.
 */
const PLAN_COLUMNAS_OT =
  "id, respuesta_id, tipo, estado, descripcion, foto_url, foto_path, resuelto_at, repuesto_id, repuesto_cantidad, movimiento_id, ot_id, created_at, updated_at"
/** Sin la OT asociada al plan. */
const PLAN_COLUMNAS_FULL =
  "id, respuesta_id, tipo, estado, descripcion, foto_url, foto_path, resuelto_at, repuesto_id, repuesto_cantidad, movimiento_id, created_at, updated_at"
/** Sin el repuesto del pañol. `resuelto_at` sella el fin del tiempo de respuesta. */
const PLAN_COLUMNAS =
  "id, respuesta_id, tipo, estado, descripcion, foto_url, foto_path, resuelto_at, created_at, updated_at"
/** Mismo select sin `resuelto_at`, por si esa migración tampoco se aplicó. */
const PLAN_COLUMNAS_LEGACY =
  "id, respuesta_id, tipo, estado, descripcion, foto_url, foto_path, created_at, updated_at"

/**
 * Lee planes de acción bajando un escalón de la cascada por cada 42703:
 * OT → repuesto → resuelto_at → legacy. Centralizado para que la lectura del
 * listado y la relectura del upsert no puedan quedar desalineadas.
 */
async function leerPlanesChecklist(
  supabase: Awaited<ReturnType<typeof createClient>>,
  respuestaIds: string[]
): Promise<Record<string, unknown>[]> {
  if (respuestaIds.length === 0) return []
  const cascada = [
    PLAN_COLUMNAS_OT,
    PLAN_COLUMNAS_FULL,
    PLAN_COLUMNAS,
    PLAN_COLUMNAS_LEGACY,
  ]
  for (const [i, columnas] of cascada.entries()) {
    const { data, error } = await supabase
      .from("checklist_planes_accion")
      .select(columnas)
      .in("respuesta_id", respuestaIds)
    if (!error) return (data || []) as unknown as Record<string, unknown>[]
    if (error.code !== "42703" || i === cascada.length - 1) throw new Error(error.message)
  }
  return []
}

/** Fila de `checklist_planes_accion` → plan de acción, con lo que falte en null. */
function mapPlanRow(row: Record<string, unknown>): ChecklistPlanAccion {
  const estado = row.estado as ChecklistPlanEstado
  return {
    id: row.id as string,
    respuestaId: row.respuesta_id as string,
    tipo: row.tipo as ChecklistPlanTipo,
    estado,
    descripcion: row.descripcion as string,
    fotoUrl: (row.foto_url as string | null) ?? null,
    fotoPath: (row.foto_path as string | null) ?? null,
    resueltoAt:
      estado === "resuelto"
        ? ((row.resuelto_at as string | null) ?? (row.updated_at as string | null) ?? null)
        : null,
    repuestoId: (row.repuesto_id as string | null) ?? null,
    repuestoCantidad: (row.repuesto_cantidad as number | null) ?? null,
    movimientoId: (row.movimiento_id as string | null) ?? null,
    otId: (row.ot_id as string | null) ?? null,
    otNumero: null,
    otFecha: null,
    otEstado: null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
}

/**
 * Completa el N° / fecha / estado de la OT de cada plan que tenga una.
 *
 * Se resuelve acá y no en la UI para que la fila del foco muestre "OT 1785" sin
 * una consulta por fila. Muta los planes que recibe.
 */
async function completarOtDePlanes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  planes: ChecklistPlanAccion[]
): Promise<void> {
  const ids = [...new Set(planes.map((p) => p.otId).filter((id): id is string => !!id))]
  if (ids.length === 0) return
  const { data } = await supabase
    .from("mantenimiento_realizados")
    .select("id, numero_ot, fecha, estado")
    .in("id", ids)
  type OtRow = { id: string; numero_ot: string | null; fecha: string; estado: MantenimientoEstado }
  const porId = new Map(((data || []) as unknown as OtRow[]).map((o) => [o.id, o]))
  for (const p of planes) {
    const ot = p.otId ? porId.get(p.otId) : undefined
    if (!ot) continue
    p.otNumero = ot.numero_ot ?? null
    p.otFecha = ot.fecha
    p.otEstado = ot.estado
  }
}

export interface ChecklistComentario {
  id: string
  fecha: string
  dominio: string
  chofer: string | null
  tipo: string
  resultado: string | null
  observaciones: string
}

// Observaciones triviales que no aportan al análisis de mantenimiento.
const OBS_TRIVIALES = new Set([
  "ok", "okey", "oka", "todo ok", "todo bien", "bien", "sin novedad",
  "sin novedades", "sin observaciones", "s/n", "n/a", "na", "-", ".",
])

export async function getChecklistsMtto(): Promise<
  | { data: { itemsNoOk: ChecklistItemNoOk[]; comentarios: ChecklistComentario[] } }
  | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()

    const [respRes, cvRes] = await Promise.all([
      supabase
        .from("checklist_respuestas")
        .select(
          "id, checklist_id, item_id, valor, comentario, item:checklist_items(nombre, categoria, critico), cv:checklist_vehiculos(fecha, hora, dominio, chofer, tipo)"
        )
        .not("valor", "in", '("ok","bueno")'),
      supabase
        .from("checklist_vehiculos")
        .select("id, fecha, dominio, chofer, tipo, resultado, observaciones")
        .not("observaciones", "is", null)
        .order("fecha", { ascending: false })
        .limit(1000),
    ])
    if (respRes.error) throw new Error(respRes.error.message)
    if (cvRes.error) throw new Error(cvRes.error.message)

    type RespRow = {
      id: string
      checklist_id: string
      item_id: string
      valor: string
      comentario: string | null
      item: { nombre: string; categoria: string; critico: boolean } | null
      cv: {
        fecha: string
        hora: string | null
        dominio: string
        chofer: string | null
        tipo: string
      } | null
    }
    const itemsBase = ((respRes.data || []) as unknown as RespRow[])
      .filter((r) => r.cv && r.item)
      // El tanque en reserva no es un foco de mantenimiento: ver
      // `lib/vehiculos/focos-checklist`.
      .filter((r) => esFocoDeMantenimiento(r.item!.nombre))
      .map((r) => ({
        id: r.id,
        checklistId: r.checklist_id,
        fecha: r.cv!.fecha,
        hora: r.cv!.hora ?? null,
        dominio: r.cv!.dominio,
        chofer: r.cv!.chofer,
        tipo: r.cv!.tipo,
        categoria: r.item!.categoria,
        item: r.item!.nombre,
        itemId: r.item_id,
        valor: r.valor,
        critico: r.item!.critico,
        comentario: r.comentario?.trim() || null,
      }))

    // Planes de acción cargados para esos ítems observados.
    const respuestaIds = itemsBase.map((i) => i.id)
    const planesById = new Map<string, ChecklistPlanAccion>()
    if (respuestaIds.length > 0) {
      for (const row of await leerPlanesChecklist(supabase, respuestaIds)) {
        const plan = mapPlanRow(row)
        planesById.set(plan.respuestaId, plan)
      }
      // La OT del plan, para que el foco muestre su N° sin entrar a la orden.
      await completarOtDePlanes(supabase, [...planesById.values()])
    }

    const conPlan = itemsBase.map((i) => ({
      ...i,
      plan: planesById.get(i.id) ?? null,
    }))

    /**
     * Para los focos SIN plan cerrado, cuándo ese ítem volvió a dar OK en la
     * unidad: la única prueba de que el defecto se fue cuando nadie cerró el
     * plan en la app. Se consulta sólo para esos ítems —son un puñado— en vez
     * de traerse las ~50.000 respuestas OK de toda la historia.
     */
    const vueltaOk = new Map<string, string>() // respuesta_id → hora del OK
    const sinCierre = conPlan.filter((i) => i.plan?.estado !== "resuelto" && i.hora)
    if (sinCierre.length > 0) {
      const itemIds = [...new Set(sinCierre.map((i) => i.itemId))]
      const dominios = [...new Set(sinCierre.map((i) => i.dominio))]
      const { data: oks } = await supabase
        .from("checklist_respuestas")
        .select("item_id, valor, cv:checklist_vehiculos!inner(dominio, hora)")
        .in("item_id", itemIds)
        .in("valor", ["ok", "bueno"])
        .in("cv.dominio", dominios)
      type OkRow = { item_id: string; cv: { dominio: string; hora: string | null } | null }
      const porClave = new Map<string, string[]>()
      for (const o of ((oks || []) as unknown as OkRow[])) {
        if (!o.cv?.hora) continue
        const k = `${o.cv.dominio}|${o.item_id}`
        const arr = porClave.get(k) ?? []
        arr.push(o.cv.hora)
        porClave.set(k, arr)
      }
      for (const arr of porClave.values()) arr.sort()
      for (const i of sinCierre) {
        const arr = porClave.get(`${i.dominio}|${i.itemId}`) ?? []
        const ok = arr.find((h) => h > i.hora!)
        if (ok) vueltaOk.set(i.id, ok)
      }
    }

    const conTiempos = conPlan.map((i) => {
      const volvioOkAt = vueltaOk.get(i.id) ?? null
      return {
        ...i,
        horasResolucion: horasEntre(i.hora, i.plan?.resueltoAt ?? null),
        volvioOkAt,
        horasHastaOk: horasEntre(i.hora, volvioOkAt),
      }
    })

    /**
     * Episodios: un defecto que el chofer vuelve a marcar todos los días hasta
     * que se arregla es UN problema con UN tiempo de respuesta. El episodio
     * arranca en el primer reporte y se corta cuando hay prueba de que el
     * defecto se fue (plan cerrado o vuelta a OK del ítem); todo lo que caiga
     * mientras sigue abierto es repetición. Ver `lib/vehiculos/episodios-foco`.
     */
    const marcas = marcarEpisodios(
      conTiempos.map((i) => ({
        id: i.id,
        dominio: i.dominio,
        itemId: i.itemId,
        hora: i.hora,
        fecha: i.fecha,
        // El plan cerrado es la prueba firme; la vuelta a OK vale si se
        // sostiene (el HELI1 carga dos checklists por día y se contradicen).
        cierre: i.plan?.resueltoAt ?? i.volvioOkAt ?? null,
        cierreFirme: i.plan?.resueltoAt != null,
      }))
    )

    /**
     * Severidad del episodio: manda la PEOR marca, no la primera.
     *
     * El plazo de respuesta no es el mismo para un NO OK que para una
     * observación (7 días, ver `lib/vehiculos/tiempo-resolucion`), y un defecto
     * que arrancó como "poco freno" y después se marcó NO OK es un defecto: se
     * mide con el reloj corto. Al revés también importa: si el episodio nunca
     * pasó de REGULAR, medirlo contra las 24 h del ítem crítico pinta rojo algo
     * con lo que la unidad sigue operando a propósito.
     */
    const episodiosConNoOk = new Set<string>()
    for (const i of conTiempos) {
      if ((i.valor || "").toLowerCase() !== "regular") {
        episodiosConNoOk.add(marcas.get(i.id)?.episodioId ?? i.id)
      }
    }

    const itemsNoOk: ChecklistItemNoOk[] = conTiempos
      .map((i) => {
        const marca = marcas.get(i.id)
        const desde = marca?.primeraHora ?? i.hora
        const episodioId = marca?.episodioId ?? i.id
        return {
          ...i,
          episodioObservacion: !episodiosConNoOk.has(episodioId),
          repeticionDe: marca?.repeticionDe ?? null,
          episodioId,
          episodioReportes: marca?.reportes ?? 1,
          episodioDesde: marca?.primeraFecha ?? i.fecha,
          episodioHora: desde,
          episodioCierre: marca?.cierre ?? null,
          episodioCierreFirme: marca?.cierreFirme ?? false,
          horasEpisodio: horasEntre(desde, marca?.cierre ?? null),
        }
      })
      .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0))

    type CvRow = {
      id: string
      fecha: string
      dominio: string
      chofer: string | null
      tipo: string
      resultado: string | null
      observaciones: string | null
    }
    const comentarios: ChecklistComentario[] = ((cvRes.data || []) as CvRow[])
      .map((c) => ({ ...c, obs: (c.observaciones || "").trim() }))
      .filter((c) => c.obs !== "" && !OBS_TRIVIALES.has(c.obs.toLowerCase()))
      .map((c) => ({
        id: c.id,
        fecha: c.fecha,
        dominio: c.dominio,
        chofer: c.chofer,
        tipo: c.tipo,
        resultado: c.resultado,
        observaciones: c.obs,
      }))

    return { data: { itemsNoOk, comentarios } }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

const PLANES_CHECK_BUCKET = "mantenimiento-evidencias"
const TIPOS_PLAN_CHECK = new Set(["correctivo", "preventivo", "proactivo"])
const ESTADOS_PLAN_CHECK = new Set(["pendiente", "en_proceso", "resuelto"])

/**
 * Crea o actualiza el plan de acción de un ítem observado del checklist
 * (1 plan por respuesta). Recibe FormData con: respuesta_id, tipo, estado,
 * descripcion, foto (File opcional) y eliminar_foto ("1" para borrar la actual).
 */
export async function upsertPlanChecklist(
  formData: FormData
): Promise<{ data: ChecklistPlanAccion } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const respuestaId = String(formData.get("respuesta_id") || "").trim()
    const tipo = String(formData.get("tipo") || "").trim()
    const estado = String(formData.get("estado") || "resuelto").trim()
    const descripcion = String(formData.get("descripcion") || "").trim()
    if (!respuestaId) return { error: "Falta el ítem del checklist" }
    if (!TIPOS_PLAN_CHECK.has(tipo)) return { error: "Tipo inválido (correctivo / preventivo / proactivo)" }
    if (!ESTADOS_PLAN_CHECK.has(estado)) return { error: "Estado inválido" }
    if (!descripcion) return { error: "Escribí qué se trabajó / reparó" }

    // Repuesto del pañol usado para resolver el ítem (foco, mica, destellador,
    // carro). Opcional: la enorme mayoría de los planes no consume nada.
    // OT en la que se repara el defecto, cuando es más grave que un foco o un
    // relay. Opcional: el plan es válido igual sin OT.
    const otId = String(formData.get("ot_id") || "").trim() || null
    const repuestoId = String(formData.get("repuesto_id") || "").trim() || null
    const repuestoCantidadRaw = String(formData.get("repuesto_cantidad") || "").trim()
    const repuestoCantidad = repuestoId
      ? Number(repuestoCantidadRaw.replace(",", ".")) || 1
      : null
    if (repuestoId && !(repuestoCantidad! > 0))
      return { error: "La cantidad del repuesto tiene que ser mayor a 0" }

    // Plan existente (para conservar foto / created_by si corresponde).
    // 🚨 Este select NO pide las columnas del repuesto: si la migración todavía
    // no corrió, fallaría con 42703, `existing` quedaría en null y el upsert se
    // iría por la rama de INSERT contra un plan que ya existe, rompiendo el
    // unique(respuesta_id). El movimiento se lee aparte, y ahí sí se puede
    // tolerar el error.
    const { data: existing } = await supabase
      .from("checklist_planes_accion")
      .select("id, foto_url, foto_path, estado")
      .eq("respuesta_id", respuestaId)
      .maybeSingle()

    // ¿Este plan ya descontó del pañol? Es el candado contra el doble egreso:
    // el plan es editable y se guarda cada vez que se toca la descripción o la
    // foto. `hayColumnas` en false = la migración no está aplicada todavía, así
    // que el repuesto simplemente se ignora y el resto del plan se guarda igual.
    const sonda = await supabase
      .from("checklist_planes_accion")
      .select("movimiento_id")
      .limit(1)
    let hayColumnas = true
    if (sonda.error) {
      if (sonda.error.code !== "42703") return { error: sonda.error.message }
      hayColumnas = false
    }

    // Misma sonda para `ot_id`: si la migración no corrió, el vínculo con la OT
    // se ignora y el resto del plan se guarda igual.
    const sondaOt = await supabase
      .from("checklist_planes_accion")
      .select("ot_id")
      .limit(1)
    let hayOt = true
    if (sondaOt.error) {
      if (sondaOt.error.code !== "42703") return { error: sondaOt.error.message }
      hayOt = false
    }

    let movimientoPrevio: string | null = null
    if (hayColumnas && existing) {
      const mov = await supabase
        .from("checklist_planes_accion")
        .select("movimiento_id")
        .eq("id", existing.id)
        .maybeSingle()
      if (mov.error) return { error: mov.error.message }
      movimientoPrevio = (mov.data?.movimiento_id as string | null) ?? null
    }
    // Un plan que ya estaba cerrado y sigue cerrado NO mueve `updated_at`:
    // mientras `resuelto_at` no exista en la base, esa fecha es el momento de
    // cierre que alimenta el tiempo de respuesta, y corregir la descripción o
    // cambiar la foto no puede reescribir cuánto tardó la reparación.
    const sigueResuelto =
      existing?.estado === "resuelto" && estado === "resuelto"

    let fotoUrl: string | null = (existing?.foto_url as string | null) ?? null
    let fotoPath: string | null = (existing?.foto_path as string | null) ?? null

    const eliminarFoto = String(formData.get("eliminar_foto") || "") === "1"
    const file = formData.get("foto")
    const tieneFotoNueva = file instanceof File && file.size > 0

    if ((eliminarFoto || tieneFotoNueva) && fotoPath) {
      // Borrar la foto anterior del storage antes de reemplazarla/quitarla.
      await supabase.storage.from(PLANES_CHECK_BUCKET).remove([fotoPath])
      fotoUrl = null
      fotoPath = null
    }

    if (tieneFotoNueva) {
      const f = file as File
      const clean = f.name.replace(/[^a-zA-Z0-9._-]/g, "_")
      const path = `planes-check/${respuestaId}/${Date.now()}-${clean}`
      const ab = await f.arrayBuffer()
      const { error: upErr } = await supabase.storage
        .from(PLANES_CHECK_BUCKET)
        .upload(path, ab, {
          contentType: f.type || "application/octet-stream",
          upsert: false,
        })
      if (upErr) return { error: `Subiendo foto: ${upErr.message}` }
      const { data: pub } = supabase.storage.from(PLANES_CHECK_BUCKET).getPublicUrl(path)
      fotoUrl = pub.publicUrl
      fotoPath = path
    }

    /**
     * Egreso del pañol.
     *
     * Se hace ANTES de guardar el plan a propósito: si el stock no alcanza, el
     * plan no se guarda y el usuario ve el error de la base ("Stock
     * insuficiente: hay 2 y querés egresar 3"). Al revés quedaría el plan
     * cerrado diciendo que se cambió un foco que el pañol no tenía.
     *
     * Descuenta una sola vez: sólo cuando el plan pasa a resuelto y todavía no
     * tiene movimiento. Editar después la descripción o la foto no vuelve a
     * mover stock. Cambiar el repuesto de un plan ya cerrado tampoco: eso se
     * corrige a mano desde el pañol, que es donde se ve el historial.
     */
    /**
     * Correctivo INTERNO = OT (DPO 2.4 / R2.4.1). El auditor marcó que los
     * cambios de foco hechos en depósito no estaban en la base de OT: «mapear
     * cuando un check sale NO OK y sumar la OT para cerrar el círculo con el
     * descuento en el stock». Cuando un plan correctivo se cierra sin OT, la
     * app crea la OT interna completada (taller Depósito, costo 0, sistema
     * deducido del ítem) y la vincula. Si el plan trae repuesto, el egreso
     * sale por la OT —así cuenta en la trazabilidad— y el plan hereda ese
     * movimiento en vez de registrar el suyo. El formulario puede apagarlo
     * («no es una reparación»: se lavó, se ajustó la carga).
     */
    let otId_ = otId
    let movimientoDeOt: string | null = null
    const quiereOtInterna = String(formData.get("crear_ot_interna") || "1") !== "0"
    let otPrevia: string | null = null
    if (hayOt && existing) {
      const prev = await supabase.from("checklist_planes_accion").select("ot_id").eq("id", existing.id).maybeSingle()
      otPrevia = (prev.data?.ot_id as string | null) ?? null
    }
    if (
      hayOt &&
      quiereOtInterna &&
      tipo === "correctivo" &&
      estado === "resuelto" &&
      !otId_ &&
      !otPrevia &&
      !movimientoPrevio
    ) {
      const { data: ctxOt } = await supabase
        .from("checklist_respuestas")
        .select("comentario, item:checklist_items(nombre, categoria), cv:checklist_vehiculos(fecha, dominio)")
        .eq("id", respuestaId)
        .maybeSingle()
      const c = ctxOt as unknown as {
        comentario: string | null
        item: { nombre: string; categoria: string | null } | null
        cv: { fecha: string; dominio: string } | null
      } | null
      if (c?.cv) {
        let nombreRepuesto: string | null = null
        if (repuestoId) {
          const { data: rep } = await supabase.from("mantenimiento_repuestos").select("nombre").eq("id", repuestoId).maybeSingle()
          nombreRepuesto = (rep?.nombre as string | null) ?? null
        }
        const sistema =
          sugerirSistema([c.item?.nombre, descripcion, nombreRepuesto, c.item?.categoria])?.sistema ?? null
        const creada = await createMantenimiento({
          dominio: c.cv.dominio,
          fecha: new Date().toISOString().slice(0, 10),
          tipo: "correctivo",
          estado: "completado",
          taller: "Depósito",
          costo: null,
          sistema,
          origen: "checklist",
          observaciones:
            `OT interna: sale del plan de acción del checklist del ${c.cv.fecha}${c.item ? ` — ${c.item.nombre}` : ""}. ` +
            `Hecha en depósito, sin taller.` +
            (c.comentario?.trim() ? ` El chofer anotó: "${c.comentario.trim()}"` : ""),
          tareas: [{ descripcion: descripcion.slice(0, 300) }],
          repuestos:
            repuestoId && hayColumnas
              ? [{ descripcion: nombreRepuesto ?? "Repuesto del pañol", cantidad: repuestoCantidad ?? 1, repuestoId }]
              : [],
        })
        if ("error" in creada) return { error: `No se pudo crear la OT interna: ${creada.error}` }
        otId_ = creada.data.id
        if (repuestoId && hayColumnas) {
          const { data: filaRep } = await supabase
            .from("mantenimiento_realizado_repuestos")
            .select("movimiento_id")
            .eq("mantenimiento_id", creada.data.id)
            .not("movimiento_id", "is", null)
            .limit(1)
            .maybeSingle()
          movimientoDeOt = (filaRep?.movimiento_id as string | null) ?? null
        }
      }
    }
    // Lo que sigue usa la OT efectiva (la elegida o la interna recién creada).
    const otIdFinal = otId_

    let movimientoId: string | null = movimientoPrevio ?? movimientoDeOt
    if (hayColumnas && repuestoId && estado === "resuelto" && !movimientoPrevio && !movimientoDeOt) {
      const { data: ctx } = await supabase
        .from("checklist_respuestas")
        .select("item:checklist_items(nombre), cv:checklist_vehiculos(fecha, dominio)")
        .eq("id", respuestaId)
        .maybeSingle()
      const c = ctx as unknown as {
        item: { nombre: string } | null
        cv: { fecha: string; dominio: string } | null
      } | null
      const motivo = c?.cv
        ? `Checklist ${c.cv.dominio} ${c.cv.fecha}${c.item ? ` — ${c.item.nombre}` : ""}`
        : "Plan de acción de checklist"

      const { data: mov, error: movErr } = await supabase.rpc(
        "registrar_movimiento_repuesto",
        {
          p_repuesto_id: repuestoId,
          p_tipo: "egreso",
          p_cantidad: repuestoCantidad,
          p_motivo: motivo,
          p_fecha: c?.cv?.fecha ?? null,
        }
      )
      if (movErr) return { error: movErr.message }
      movimientoId = ((mov as { id?: string } | null)?.id as string) ?? null
    }

    const payload = {
      respuesta_id: respuestaId,
      tipo,
      estado,
      descripcion,
      foto_url: fotoUrl,
      foto_path: fotoPath,
      ...(hayColumnas
        ? {
            repuesto_id: repuestoId,
            repuesto_cantidad: repuestoCantidad,
            movimiento_id: movimientoId,
          }
        : {}),
      // `otIdFinal`, no `otId`: cuando la OT la crea esta misma acción (la OT
      // interna de depósito) el formulario manda ot_id vacío, y guardar el
      // valor del form dejaba el plan sin vínculo. La OT quedaba creada y el
      // círculo plan→OT del DPO 2.4 / R2.4.1 no cerraba.
      ...(hayOt ? { ot_id: otIdFinal } : {}),
      ...(sigueResuelto ? {} : { updated_at: new Date().toISOString() }),
    }

    // La escritura no pide columnas de vuelta: `resuelto_at` lo escribe el
    // trigger de la base, así que la fila se relee después (con fallback por si
    // la migración todavía no está aplicada).
    if (existing) {
      const { error } = await supabase
        .from("checklist_planes_accion")
        .update(payload)
        .eq("id", existing.id)
      if (error) return { error: error.message }
    } else {
      const { error } = await supabase
        .from("checklist_planes_accion")
        .insert({ ...payload, created_by: profile.id })
      if (error) return { error: error.message }
    }

    // Un mismo defecto se reporta un checklist por día mientras dura: la
    // pérdida de fluidos del HELI1 dejó 16 filas en julio. Cuando el plan se
    // carga desde el arrastre agrupado llegan acá los ids de toda la serie y se
    // cierran todos con el mismo plan; si no, el foco sigue figurando abierto
    // una vez por día. La foto queda sólo en el ítem de origen: es una
    // reparación, no una por checklist.
    const extras = String(formData.get("respuesta_ids_extra") || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && s !== respuestaId)
    if (extras.length > 0) {
      const { data: yaTienen, error: leerErr } = await supabase
        .from("checklist_planes_accion")
        .select("id, respuesta_id")
        .in("respuesta_id", extras)
      if (leerErr) return { error: `Leyendo la serie: ${leerErr.message}` }
      const planPorRespuesta = new Map(
        ((yaTienen ?? []) as { id: string; respuesta_id: string }[]).map((p) => [
          p.respuesta_id,
          p.id,
        ])
      )
      // La OT también va a toda la serie: es la misma reparación del mismo
      // defecto repetido día a día, no una orden por checklist.
      const comunes = {
        tipo,
        estado,
        descripcion,
        ...(hayOt ? { ot_id: otIdFinal } : {}),
        updated_at: new Date().toISOString(),
      }
      for (const rid of extras) {
        const planExistente = planPorRespuesta.get(rid)
        const { error } = planExistente
          ? await supabase
              .from("checklist_planes_accion")
              .update(comunes)
              .eq("id", planExistente)
          : await supabase
              .from("checklist_planes_accion")
              .insert({ respuesta_id: rid, ...comunes, created_by: profile.id })
        if (error) return { error: `Propagando a la serie: ${error.message}` }
      }
    }

    // Misma cascada que en la lectura: OT → repuesto → resuelto_at → legacy.
    const filas = await leerPlanesChecklist(supabase, [respuestaId])
    const row = filas[0]
    if (!row) return { error: "El plan se guardó pero no se pudo releer" }
    const plan = mapPlanRow(row)
    await completarOtDePlanes(supabase, [plan])
    return { data: plan }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/** Descripción por defecto del plan cuando se marca la gestión en curso. */
const DESC_EN_CURSO = "Plan de acción en curso: reparación en gestión."
/** Descripciones que no dicen nada y se pueden reemplazar sin perder información. */
const DESC_VACIAS = new Set(["", "-", ".", "pendiente", "en proceso", "en curso", "sin datos"])

/**
 * Marca que el plan de acción de un foco YA ESTÁ EN CURSO, para todo el episodio.
 *
 * Un desperfecto que tarda en resolverse lo vuelve a reportar el chofer en cada
 * checklist. Antes eso obligaba a cargar un plan por día —los frenos del HELI1
 * tenían tres planes "pendiente" cargados a mano en tres días— y cada fila
 * seguía ofreciendo crear SU propia OT por el mismo defecto. Con un click acá
 * todos los reportes del episodio pasan a **en proceso** con la misma
 * descripción y la misma OT: un problema, un plan, un tiempo de respuesta.
 *
 * Reglas:
 *  - Un plan ya **resuelto NO se reabre**: el cierre es evidencia y no se pisa.
 *    Si el episodio tiene un cierre, lo que vino después es otro episodio.
 *  - La OT se toma de la serie: si alguno de los reportes ya deriva en una OT,
 *    el resto la recibe en vez de habilitar una segunda orden por lo mismo.
 *  - La descripción se unifica: la que pase el llamador o la más completa que ya
 *    tenga la serie (un "pendiente" no tapa un "se pidió turno al taller").
 */
export async function marcarGestionEnCursoChecklist(input: {
  /** Reportes del episodio: el primero y todas sus repeticiones. */
  respuestaIds: string[]
  /** Qué se está gestionando. Opcional: si no viene, se conserva lo cargado. */
  descripcion?: string
}): Promise<{ data: { planes: number; otId: string | null } } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const ids = [...new Set((input.respuestaIds ?? []).filter(Boolean))]
    if (ids.length === 0) return { error: "Falta el ítem del checklist" }

    // Misma sonda que el upsert: si la migración del vínculo con la OT no está
    // aplicada, la gestión se marca igual y el plan simplemente no la referencia.
    const sondaOt = await supabase.from("checklist_planes_accion").select("ot_id").limit(1)
    let hayOt = true
    if (sondaOt.error) {
      if (sondaOt.error.code !== "42703") return { error: sondaOt.error.message }
      hayOt = false
    }

    const planes = (await leerPlanesChecklist(supabase, ids)).map(mapPlanRow)
    const porRespuesta = new Map(planes.map((p) => [p.respuestaId, p]))

    const esVacia = (d: string | null | undefined) =>
      DESC_VACIAS.has((d ?? "").trim().toLowerCase())
    const descripcion =
      input.descripcion?.trim() ||
      planes
        .map((p) => p.descripcion ?? "")
        .filter((d) => !esVacia(d))
        .sort((a, b) => b.length - a.length)[0] ||
      DESC_EN_CURSO
    const tipo = planes.find((p) => p.tipo)?.tipo ?? "correctivo"
    const otId = planes.map((p) => p.otId).find((id) => !!id) ?? null

    let tocados = 0
    for (const id of ids) {
      const plan = porRespuesta.get(id)
      // El plan cerrado no se reabre nunca.
      if (plan?.estado === "resuelto") continue
      const comunes = {
        tipo,
        estado: "en_proceso" as const,
        descripcion,
        ...(hayOt ? { ot_id: otId } : {}),
        updated_at: new Date().toISOString(),
      }
      const { error } = plan
        ? await supabase.from("checklist_planes_accion").update(comunes).eq("id", plan.id)
        : await supabase
            .from("checklist_planes_accion")
            .insert({ respuesta_id: id, ...comunes, created_by: profile.id })
      if (error) return { error: error.message }
      tocados++
    }

    if (tocados === 0)
      return { error: "El plan de este foco ya está cerrado: no hay nada que poner en curso" }
    return { data: { planes: tocados, otId } }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/** Una OT de la unidad, lo mínimo para elegirla desde el plan de acción. */
export interface OtParaPlan {
  id: string
  numeroOt: string | null
  fecha: string
  tipo: MantenimientoTipo
  estado: MantenimientoEstado
  taller: string | null
}

/**
 * OTs de una unidad para asociarlas al plan de acción de un foco.
 *
 * Trae las últimas, de la más nueva a la más vieja: el defecto que deriva en OT
 * se repara en una orden reciente o en una programada que todavía no se hizo.
 */
export async function getOtsDeUnidad(
  dominio: string
): Promise<{ data: OtParaPlan[] } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("mantenimiento_realizados")
      .select("id, numero_ot, fecha, tipo, estado, taller")
      .eq("dominio", dominio.trim().toUpperCase())
      .order("fecha", { ascending: false })
      .limit(50)
    if (error) return { error: error.message }
    type Row = {
      id: string
      numero_ot: string | null
      fecha: string
      tipo: MantenimientoTipo
      estado: MantenimientoEstado
      taller: string | null
    }
    return {
      data: ((data || []) as unknown as Row[]).map((o) => ({
        id: o.id,
        numeroOt: o.numero_ot,
        fecha: o.fecha,
        tipo: o.tipo,
        estado: o.estado,
        taller: o.taller,
      })),
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Crea la OT programada que sale de un plan de acción y la deja vinculada.
 *
 * Es el último tramo de la cadena del rechazo: cuando el defecto es más grave
 * que un foco o un relay no se arregla en el momento, hay que programar la
 * reparación. La OT nace **correctiva y programada** —el defecto ya existe y el
 * trabajo todavía no se hizo— con la unidad, el ítem del checklist y el
 * comentario del chofer ya escritos, para no volver a tipear lo mismo.
 *
 * El vínculo se escribe acá y no al guardar el plan: si quedara sólo en el
 * formulario, cerrar el diálogo sin guardar dejaría una OT programada suelta,
 * sin ningún foco que explique por qué existe.
 */
export async function crearOtProgramadaDesdePlan(input: {
  /** Respuestas del foco: la del ítem y, si es una serie, el resto. */
  respuestaIds: string[]
  /** Fecha en que se programa la reparación. */
  fecha: string
  taller?: string
  /** Qué hay que hacer. Por defecto, el ítem del checklist. */
  descripcion?: string
}): Promise<{ data: OtParaPlan } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const ids = [...new Set(input.respuestaIds.filter(Boolean))]
    if (ids.length === 0) return { error: "Falta el ítem del checklist" }
    if (!input.fecha) return { error: "Elegí la fecha en que se programa la OT" }

    const { data: ctx, error: ctxErr } = await supabase
      .from("checklist_respuestas")
      .select("comentario, item:checklist_items(nombre), cv:checklist_vehiculos(fecha, dominio)")
      .eq("id", ids[0])
      .maybeSingle()
    if (ctxErr) return { error: ctxErr.message }
    const c = ctx as unknown as {
      comentario: string | null
      item: { nombre: string } | null
      cv: { fecha: string; dominio: string } | null
    } | null
    if (!c?.cv) return { error: "No se encontró el checklist del ítem" }

    const item = c.item?.nombre ?? "Defecto del checklist"
    const comentario = c.comentario?.trim()
    const creada = await createMantenimiento({
      dominio: c.cv.dominio,
      fecha: input.fecha,
      tipo: "correctivo",
      estado: "programado",
      taller: input.taller?.trim() || undefined,
      tareas: [{ descripcion: input.descripcion?.trim() || item }],
      observaciones:
        `Sale del plan de acción del checklist del ${c.cv.fecha} — ${item}` +
        (comentario ? `. El chofer anotó: "${comentario}"` : ""),
    })
    if ("error" in creada) return { error: creada.error }
    const ot = creada.data

    // Vínculo inmediato con los planes que ya existen para ese foco. Los que
    // todavía no existen lo reciben al guardarse, con el `ot_id` del formulario.
    const { error: linkErr } = await supabase
      .from("checklist_planes_accion")
      .update({ ot_id: ot.id })
      .in("respuesta_id", ids)
    // 42703 = la migración del vínculo no está aplicada todavía: la OT queda
    // creada igual y el plan simplemente no la referencia.
    if (linkErr && linkErr.code !== "42703") return { error: linkErr.message }

    return {
      data: {
        id: ot.id,
        numeroOt: ot.numero_ot ?? null,
        fecha: ot.fecha,
        tipo: ot.tipo,
        estado: ot.estado,
        taller: ot.taller ?? null,
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/** Elimina el plan de acción de un ítem del checklist (y su foto). */
export async function eliminarPlanChecklist(
  respuestaId: string
): Promise<{ ok: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { data: existing } = await supabase
      .from("checklist_planes_accion")
      .select("foto_path")
      .eq("respuesta_id", respuestaId)
      .maybeSingle()
    if (existing?.foto_path) {
      await supabase.storage.from(PLANES_CHECK_BUCKET).remove([existing.foto_path as string])
    }
    const { error } = await supabase
      .from("checklist_planes_accion")
      .delete()
      .eq("respuesta_id", respuestaId)
    if (error) return { error: error.message }
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Elimina por completo una observación No OK del listado: borra primero su plan
 * de acción (y la foto asociada) y luego la respuesta del checklist. Destructivo
 * sobre el dato del check → solo admin/supervisor.
 */
export async function eliminarItemChecklist(
  respuestaId: string
): Promise<{ ok: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    /**
     * 🚨 No se puede borrar el ítem que sostiene un rechazo.
     *
     * El resultado del checklist se calcula una sola vez, al cargarlo, y no se
     * recalcula NUNCA: un desaprobado queda desaprobado para siempre. Si lo que
     * se borra es el único ítem en NO OK, el cartel rojo se queda sin un solo
     * dato que explique por qué, y no hay forma de reconstruirlo.
     *
     * Es exactamente lo que pasó con los tres desaprobados sin motivo que
     * aparecieron el 06/10/2026: al AE908DF del 03/08 (salida) y del 07/08
     * (retorno) les falta la respuesta de «Luces de frenos» —crítico— y al HELI1
     * del 26/06 le faltan «Estado del matafuegos» y «Pérdida de fluidos». Las
     * respuestas no están: se borraron desde acá.
     *
     * La salida es corregir el ítem desde el checklist, que ya exige dejar la
     * observación del motivo, y no borrarlo. Si el checklist YA tiene esa
     * observación, el borrado se permite: el motivo quedó escrito.
     */
    const { data: respuesta } = await supabase
      .from("checklist_respuestas")
      .select("valor, checklist_id, item:checklist_items(nombre)")
      .eq("id", respuestaId)
      .maybeSingle()
    const resp = respuesta as unknown as {
      valor: string
      checklist_id: string
      item: { nombre: string } | null
    } | null
    if (resp && !VALORES_OK.has(resp.valor)) {
      const { data: cl } = await supabase
        .from("checklist_vehiculos")
        .select("resultado, observaciones")
        .eq("id", resp.checklist_id)
        .maybeSingle()
      const checklist = cl as { resultado: string | null; observaciones: string | null } | null
      if (
        checklist?.resultado === "rechazado" &&
        !(checklist.observaciones ?? "").trim()
      ) {
        const { data: otras } = await supabase
          .from("checklist_respuestas")
          .select("valor")
          .eq("checklist_id", resp.checklist_id)
          .neq("id", respuestaId)
        const quedaOtroNoOk = ((otras ?? []) as { valor: string }[]).some(
          (o) => !VALORES_OK.has(o.valor)
        )
        if (!quedaOtroNoOk) {
          return {
            error: `«${resp.item?.nombre ?? "Este ítem"}» es el único ítem en NO OK de un checklist DESAPROBADO: si lo borrás, el rechazo queda sin motivo para siempre (el resultado no se recalcula nunca). Corregí el ítem desde el checklist —ahí la app pide la observación que explica el rechazo— en vez de borrarlo.`,
          }
        }
      }
    }

    // 1) plan de acción + foto (si tiene)
    const { data: plan } = await supabase
      .from("checklist_planes_accion")
      .select("foto_path")
      .eq("respuesta_id", respuestaId)
      .maybeSingle()
    if (plan?.foto_path) {
      await supabase.storage.from(PLANES_CHECK_BUCKET).remove([plan.foto_path as string])
    }
    const { error: planErr } = await supabase
      .from("checklist_planes_accion")
      .delete()
      .eq("respuesta_id", respuestaId)
    if (planErr) return { error: planErr.message }
    // 2) la respuesta observada del checklist
    const { error } = await supabase
      .from("checklist_respuestas")
      .delete()
      .eq("id", respuestaId)
    if (error) return { error: error.message }
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== GESTIÓN / CARGA (novedades, repuestos, OC) ============

export interface Novedad {
  id: string
  dominio: string
  fecha: string
  descripcion: string
  origen: string
  prioridad: string
  estado: string
  created_at: string
}
export interface Repuesto {
  id: string
  codigo: string | null
  nombre: string
  unidad: string | null
  stock_actual: number
  stock_min: number
  stock_max: number | null
  ubicacion: string | null
  /**
   * Política de stock declarada (DPO Flota 2.3 / R2.3.2).
   *
   * Las columnas existen desde el 17/07/2026 pero nunca se habían expuesto, así
   * que estaban vacías en las 19 piezas y el requisito quedaba a medias: el
   * verificador pide mínimo, **objetivo** y máximo, los **días de stock
   * deseados** y la **curva ABC**.
   */
  stock_objetivo: number | null
  /** Días de cobertura que se quieren tener de esta pieza. */
  dias_stock: number | null
  clase_abc: "A" | "B" | "C" | null
  /**
   * Columnas de la migración 20261105120000 (DPO 2.3): precio para el capital
   * inmovilizado, proveedor y lead time para la criticidad, y la fecha en que
   * se adoptó la política sugerida. Opcionales hasta que corra el SQL.
   */
  precio_unitario?: number | null
  proveedor_id?: string | null
  lead_time_dias?: number | null
  parada_por_falta?: boolean | null
  politica_actualizada_at?: string | null
  en_panol?: boolean | null
}

/**
 * Lo que el consumo real dice de una pieza, para contrastar con la política
 * declarada.
 *
 * El verificador de R2.3.2 no sólo pide que el mínimo/objetivo/máximo existan:
 * pide saber **cómo se definieron** y si se actualizan "en función de los
 * cambios en el comportamiento de las salidas". Por eso el número declarado se
 * muestra siempre al lado del calculado desde los egresos del pañol.
 */
export interface ConsumoRepuesto {
  repuestoId: string
  /** Unidades que salieron en la ventana. */
  consumo: number
  /** Días de la ventana observada (tope 90, o lo que haya de historia). */
  ventanaDias: number
  /** Unidades por día. 0 = la pieza no se movió. */
  consumoDia: number
  /** Días que dura el stock actual a ese ritmo. null = no se mueve. */
  coberturaDias: number | null
  /** Clase sugerida por Pareto sobre el consumo: A ≤80 %, B ≤95 %, C el resto. */
  claseSugerida: "A" | "B" | "C"
  /** Unidades que harían falta para cubrir los días deseados. */
  objetivoSugerido: number | null
}

/**
 * Política de stock calculada para el pañol entero (DPO 2.3 / R2.3.2): por
 * ítem, lo que el consumo real sugiere contra lo declarado, FUERA/SOBRE,
 * criticidad y valor; y los totales para la cabecera de Inventario.
 * `items` va como objeto y no como Map porque viaja al cliente.
 */
export interface PoliticaInventario {
  desde: string
  hasta: string
  items: Record<string, PoliticaItem>
  resumen: ResumenPolitica
  /** false = la migración 20261105120000 todavía no corrió (sin precio, proveedor, lead time). */
  columnasNuevas: boolean
}

export interface OrdenCompra {
  id: string
  numero: string | null
  proveedor: string | null
  descripcion: string | null
  monto: number | null
  fecha: string
  estado: string
}
export interface Residuo {
  id: string
  fecha: string
  material: string
  descripcion: string | null
  cantidad: number | null
  unidad: string | null
  proveedor: string
  numeros_fuego: string | null
  certificado_url: string | null
  certificado_path: string | null
  /**
   * Cuántas unidades ampara el certificado adjunto. Los operadores no emiten un
   * papel por viaje sino uno por CANTIDAD —el de Kumen cubre 300 cubiertas, el
   * manifiesto de aceite 200 kg—, así que el saldo se calcula descontando los
   * retiros contra este número. null = el certificado no declara cantidad.
   */
  certificado_unidades: number | null
  /**
   * Cuándo se le reclamó la constancia al operador. null = nadie la pidió
   * todavía. Ante el auditor no es lo mismo "falta" que "falta y está pedida".
   */
  constancia_solicitada_at?: string | null
  /**
   * Comprobante de que la constancia está EN TRÁMITE (el remito, el mail, la
   * foto del pedido). 🚨 No es el certificado: si esto viviera en
   * `certificado_path` el registro figuraría como amparado sin estarlo.
   */
  tramite_path?: string | null
  tramite_url?: string | null
  tramite_nombre?: string | null
  tramite_mime?: string | null
  observaciones: string | null
  created_at: string
}

/** El error que tira PostgREST cuando la migración del trámite no se corrió. */
function faltaMigracionTramite(code?: string): boolean {
  return code === "42703" || code === "PGRST204"
}

const AVISO_MIGRACION_TRAMITE =
  "Falta correr en la base el archivo APLICAR_EN_PAMPEANA_RESIDUOS_TRAMITE.sql (agrega las columnas del trámite)."

/**
 * Un UPDATE sobre `mantenimiento_residuos`, pidiendo de vuelta la fila tocada.
 *
 * 🚨 Pedir la fila no es decorativo: la tabla tiene RLS y durante un tiempo no
 * tuvo policy de UPDATE, así que escribir no fallaba — matcheaba CERO filas y
 * devolvía éxito. El botón "Solicitada" y el editor de litros guardaban contra
 * la nada y la pantalla no tenía cómo enterarse. Con `select()` eso se detecta
 * y se avisa en vez de mentir.
 */
async function actualizarResiduo(
  supabase: Awaited<ReturnType<typeof createClient>>,
  id: string,
  update: Record<string, unknown>
): Promise<{ success: true } | { error: string }> {
  const { data, error } = await supabase
    .from("mantenimiento_residuos")
    .update(update)
    .eq("id", id)
    .select("id")
  if (error) {
    return { error: faltaMigracionTramite(error.code) ? AVISO_MIGRACION_TRAMITE : error.message }
  }
  if (!data || data.length === 0) {
    return {
      error:
        "El cambio no se guardó: la base no permite modificar este registro. Falta correr APLICAR_EN_PAMPEANA_RESIDUOS_UPDATE_POLICY.sql.",
    }
  }
  return { success: true }
}

/**
 * Marca —o desmarca— que la constancia de disposición final ya se le pidió al
 * operador. Guarda la fecha del reclamo, que es lo que después se le muestra al
 * auditor para explicar un registro sin certificado.
 */
export async function marcarConstanciaSolicitada(input: {
  id: string
  solicitada: boolean
  fecha?: string
}): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    if (!input.id) return { error: "ID de residuo inválido" }
    const supabase = await createClient()
    return actualizarResiduo(supabase, input.id, {
      constancia_solicitada_at: input.solicitada
        ? (input.fecha ?? new Date().toISOString().slice(0, 10))
        : null,
    })
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Adjunta el comprobante de que la constancia está en trámite. FormData:
 * `archivo` (foto o PDF del remito / del pedido al taller).
 *
 * 🚨 Va a columnas propias, no a `certificado_url`: un trámite no ampara nada y
 * el panel tiene que poder seguir diciendo que a ese residuo le falta el papel.
 */
export async function subirConstanciaTramite(
  id: string,
  formData: FormData
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    if (!id) return { error: "ID de residuo inválido" }
    const file = formData.get("archivo")
    if (!(file instanceof File) || file.size === 0) return { error: "Elegí un archivo" }

    const supabase = await createClient()
    const clean = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80)
    const path = `residuos/tramite/${id}/${Date.now()}-${clean}`
    const { error: upErr } = await supabase.storage
      .from(RESIDUOS_BUCKET)
      .upload(path, await file.arrayBuffer(), {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      })
    if (upErr) return { error: upErr.message }
    const { data: pub } = supabase.storage.from(RESIDUOS_BUCKET).getPublicUrl(path)

    // El anterior se reemplaza: el trámite es uno solo, el último estado.
    const { data: previo } = await supabase
      .from("mantenimiento_residuos")
      .select("tramite_path")
      .eq("id", id)
      .single()

    const res = await actualizarResiduo(supabase, id, {
      tramite_path: path,
      tramite_url: pub.publicUrl,
      tramite_nombre: file.name,
      tramite_mime: file.type || null,
    })
    if ("error" in res) {
      // Si la fila no se tocó, el archivo no queda huérfano en el bucket.
      await supabase.storage.from(RESIDUOS_BUCKET).remove([path])
      return res
    }
    const anterior = (previo as { tramite_path?: string | null } | null)?.tramite_path
    if (anterior && anterior !== path) {
      await supabase.storage.from(RESIDUOS_BUCKET).remove([anterior])
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function quitarConstanciaTramite(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    if (!id) return { error: "ID de residuo inválido" }
    const supabase = await createClient()
    const { data: previo } = await supabase
      .from("mantenimiento_residuos")
      .select("tramite_path")
      .eq("id", id)
      .single()
    const res = await actualizarResiduo(supabase, id, {
      tramite_path: null,
      tramite_url: null,
      tramite_nombre: null,
      tramite_mime: null,
    })
    if ("error" in res) return res
    const path = (previo as { tramite_path?: string | null } | null)?.tramite_path
    if (path) await supabase.storage.from(RESIDUOS_BUCKET).remove([path])
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Ampara registros de residuo con un certificado QUE YA ESTÁ CARGADO.
 *
 * 🚨 Es la pieza que faltaba del circuito: los papeles de este módulo no son
 * uno por viaje sino uno por CANTIDAD y por AÑO —el manifiesto 14634062 ampara
 * el aceite y los filtros de todos los services de camión de 2026—, así que un
 * service que se registra después tiene que poder colgarse del mismo papel. Sin
 * esto, la única forma de amparar un registro era volver a subir el archivo
 * (duplicándolo en el bucket) o escribir en la base a mano, y por eso quedaron
 * filas en "falta" que en realidad estaban cubiertas.
 *
 * `nota` se agrega a las observaciones de cada fila: cuando el papel no nombra
 * textualmente el material —el manifiesto dice "ACEITE USADO" y también se
 * lleva los filtros— esa aclaración es lo que evita que el auditor lo lea como
 * un hueco.
 */
export async function amparResiduosConCertificado(input: {
  ids: string[]
  certificado_path: string
  nota?: string
}): Promise<{ success: true; amparados: number } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const ids = (input.ids ?? []).filter(Boolean)
    if (ids.length === 0) return { error: "No hay registros para amparar" }
    if (!input.certificado_path) return { error: "Elegí el certificado" }

    const supabase = await createClient()

    // La URL pública sale de una fila que ya use ese papel: así el link es
    // exactamente el mismo y no hay dos copias del archivo en el bucket.
    const { data: fuente, error: errFuente } = await supabase
      .from("mantenimiento_residuos")
      .select("certificado_url")
      .eq("certificado_path", input.certificado_path)
      .not("certificado_url", "is", null)
      .limit(1)
      .maybeSingle()
    if (errFuente) return { error: errFuente.message }
    if (!fuente?.certificado_url) {
      return { error: "Ese certificado no está cargado en ningún registro" }
    }

    const { data: filas, error: errFilas } = await supabase
      .from("mantenimiento_residuos")
      .select("id, observaciones, certificado_path")
      .in("id", ids)
    if (errFilas) return { error: errFilas.message }

    const nota = (input.nota ?? "").trim()
    let amparados = 0
    for (const f of (filas ?? []) as Array<{
      id: string
      observaciones: string | null
      certificado_path: string | null
    }>) {
      // Ya amparado por OTRO papel: no se pisa en silencio. Primero se quita.
      if (f.certificado_path && f.certificado_path !== input.certificado_path) {
        return {
          error:
            "Uno de los registros ya está amparado por otro certificado: quitale el amparo antes de cambiarlo",
        }
      }
      const update: Record<string, unknown> = {
        certificado_path: input.certificado_path,
        certificado_url: fuente.certificado_url,
      }
      if (nota) {
        update.observaciones = f.observaciones?.trim()
          ? `${f.observaciones.trim()} · ${nota}`
          : nota
      }
      const res = await actualizarResiduo(supabase, f.id, update)
      if ("error" in res) return res
      amparados += 1
    }
    return { success: true, amparados }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Sube una constancia NUEVA y ampara con ella los registros indicados (las dos
 * filas del service, aceite y filtros). `unidades` es la cantidad que declara
 * el papel, si la declara: queda en la primera fila, que es la que el panel usa
 * de cabecera para mostrar cuánto ampara.
 *
 * FormData: `archivo` y, opcional, `unidades`.
 */
export async function subirCertificadoResiduos(
  ids: string[],
  formData: FormData
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const limpios = (ids ?? []).filter(Boolean)
    if (limpios.length === 0) return { error: "No hay registros para amparar" }
    const file = formData.get("archivo")
    if (!(file instanceof File) || file.size === 0) return { error: "Elegí un archivo" }

    const supabase = await createClient()
    const clean = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80)
    const path = `residuos/${Date.now()}-${clean}`
    const { error: upErr } = await supabase.storage
      .from(RESIDUOS_BUCKET)
      .upload(path, await file.arrayBuffer(), {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      })
    if (upErr) return { error: upErr.message }
    const { data: pub } = supabase.storage.from(RESIDUOS_BUCKET).getPublicUrl(path)

    const unidadesRaw = String(formData.get("unidades") || "").trim()
    const unidades = unidadesRaw ? Number(unidadesRaw.replace(",", ".")) : null

    let i = 0
    for (const id of limpios) {
      const update: Record<string, unknown> = {
        certificado_path: path,
        certificado_url: pub.publicUrl,
      }
      if (i === 0 && unidades != null && isFinite(unidades) && unidades > 0) {
        update.certificado_unidades = Math.round(unidades)
      }
      const res = await actualizarResiduo(supabase, id, update)
      if ("error" in res) {
        // Si no se pudo escribir, el archivo no queda huérfano en el bucket.
        if (i === 0) await supabase.storage.from(RESIDUOS_BUCKET).remove([path])
        return res
      }
      i += 1
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Quita el amparo de un registro: vuelve a figurar como "falta la constancia".
 * El archivo sólo se borra del bucket si ya no queda ninguna fila usándolo —el
 * mismo papel ampara varios registros, ver `deleteResiduo`—.
 */
export async function quitarCertificadoResiduos(
  ids: string[]
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const limpios = (ids ?? []).filter(Boolean)
    if (limpios.length === 0) return { error: "No hay registros" }
    const supabase = await createClient()

    const { data: filas } = await supabase
      .from("mantenimiento_residuos")
      .select("id, certificado_path")
      .in("id", limpios)
    const paths = new Set(
      ((filas ?? []) as Array<{ certificado_path: string | null }>)
        .map((f) => f.certificado_path)
        .filter((p): p is string => !!p)
    )

    for (const id of limpios) {
      const res = await actualizarResiduo(supabase, id, {
        certificado_path: null,
        certificado_url: null,
        certificado_unidades: null,
      })
      if ("error" in res) return res
    }

    for (const path of paths) {
      const { count } = await supabase
        .from("mantenimiento_residuos")
        .select("id", { count: "exact", head: true })
        .eq("certificado_path", path)
      if (!count) await supabase.storage.from(RESIDUOS_BUCKET).remove([path])
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Lee del catálogo SÓLO las piezas que están en el pañol.
 *
 * 🚨 Desde que el catálogo guarda también piezas de compra —filtros, aceites,
 * refrigerante: lo que el taller trae contra la OT y nunca se stockea acá— todo
 * lo que cuenta stock tiene que filtrar por `en_panol`. Sin esto, las 7 piezas
 * de compra aparecerían en el inventario con stock 0, entrarían al recuento
 * físico y hundirían la exactitud inventando diferencias que no existen.
 *
 * Tolera que la columna no esté aplicada todavía (42703): ahí todo el catálogo
 * es pañol, que es como funcionaba antes.
 */
async function selectRepuestosPanol(
  supabase: Awaited<ReturnType<typeof createClient>>,
  columnas: string
): Promise<{ data: Record<string, unknown>[]; error: { message: string } | null }> {
  const con = await supabase
    .from("mantenimiento_repuestos")
    .select(columnas)
    .eq("en_panol", true)
    .order("nombre")
  const salida = (r: { data: unknown; error: { message: string } | null }) => ({
    data: (r.data ?? []) as Record<string, unknown>[],
    error: r.error,
  })
  if (!con.error) return salida(con)
  if (con.error.code !== "42703") return salida(con)
  const sin = await supabase.from("mantenimiento_repuestos").select(columnas).order("nombre")
  return salida(sin)
}

export async function getGestionMtto(): Promise<
  | {
      data: {
        novedades: Novedad[]
        repuestos: Repuesto[]
        ordenesCompra: OrdenCompra[]
        residuos: Residuo[]
        conteos: ConteoResumen[]
        /** Consumo real por pieza, para contrastar la política declarada. */
        consumos: ConsumoRepuesto[]
        /** Política completa (sugeridos, FUERA/SOBRE, criticidad, valor) — DPO 2.3. */
        politica: PoliticaInventario
        /** Proveedores (talleres y de repuestos) con sus datos, para el maestro y la solapa Proveedores. */
        proveedores: MantenimientoProveedor[]
        /** Cada cuántos días se declaró el recuento físico. null = sin declarar. */
        recuentoFrecuenciaDias: number | null
      }
    }
  | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const [nov, rep, oc, res, conteos, movs, provs] = await Promise.all([
      supabase.from("mantenimiento_novedades").select("*").order("fecha", { ascending: false }),
      selectRepuestosPanol(supabase, "*"),
      supabase
        .from("mantenimiento_ordenes_compra")
        .select("*")
        .order("fecha", { ascending: false }),
      supabase
        .from("mantenimiento_residuos")
        .select("*")
        .order("fecha", { ascending: false })
        .limit(500),
      loadConteosResumen(supabase),
      // Todos los movimientos: la ventana de consumo la corta la lib (90 días),
      // pero el lote de compra sale del mayor ingreso de la historia.
      supabase
        .from("mantenimiento_repuestos_movimientos")
        .select("repuesto_id, tipo, cantidad, fecha, motivo")
        .order("fecha", { ascending: true })
        .limit(5000),
      supabase.from("mantenimiento_proveedores").select("*").order("nombre"),
    ])
    for (const r of [nov, rep, oc, res, movs, provs]) if (r.error) throw new Error(r.error.message)
    const repuestos = (rep.data || []) as unknown as Repuesto[]
    const politica = calcularPoliticaInventario(
      repuestos,
      (movs.data || []) as unknown as Array<{
        repuesto_id: string
        tipo: "ingreso" | "egreso"
        cantidad: number
        fecha: string
        motivo: string | null
      }>
    )
    return {
      data: {
        novedades: (nov.data || []) as Novedad[],
        repuestos,
        ordenesCompra: (oc.data || []) as OrdenCompra[],
        residuos: (res.data || []) as Residuo[],
        conteos,
        consumos: consumosDesdePolitica(politica),
        politica,
        proveedores: (provs.data || []) as MantenimientoProveedor[],
        recuentoFrecuenciaDias: await leerFrecuenciaRecuento(supabase),
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/** Corre la lib de política y la deja lista para viajar al cliente. */
function calcularPoliticaInventario(
  repuestos: Repuesto[],
  movimientos: Array<{
    repuesto_id: string
    tipo: "ingreso" | "egreso"
    cantidad: number
    fecha: string
    motivo: string | null
  }>
): PoliticaInventario {
  const a = analizarPolitica({
    repuestos: repuestos.map((r) => ({
      ...r,
      stock_actual: Number(r.stock_actual),
      stock_min: r.stock_min != null ? Number(r.stock_min) : null,
      stock_max: r.stock_max != null ? Number(r.stock_max) : null,
      stock_objetivo: r.stock_objetivo != null ? Number(r.stock_objetivo) : null,
      precio_unitario: r.precio_unitario != null ? Number(r.precio_unitario) : null,
    })),
    movimientos: movimientos.map((m) => ({ ...m, cantidad: Number(m.cantidad), fecha: m.fecha.slice(0, 10) })),
    hoy: today(),
  })
  return {
    desde: a.desde,
    hasta: a.hasta,
    items: Object.fromEntries(a.porItem),
    resumen: a.resumen,
    columnasNuevas: repuestos.length === 0 || repuestos.some((r) => "precio_unitario" in r),
  }
}

/** Compatibilidad: el diálogo de repuesto todavía lee `ConsumoRepuesto`. */
function consumosDesdePolitica(p: PoliticaInventario): ConsumoRepuesto[] {
  return Object.values(p.items).map((i) => ({
    repuestoId: i.repuestoId,
    consumo: i.consumo,
    ventanaDias: i.ventanaDias,
    consumoDia: i.consumoDia,
    coberturaDias: i.coberturaDias,
    claseSugerida: i.claseSugerida,
    objetivoSugerido: i.consumoDia > 0 ? i.objetivoSugerido : null,
  }))
}

/** Frecuencia declarada del recuento. null si la migración no corrió todavía. */
async function leerFrecuenciaRecuento(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<number | null> {
  const { data, error } = await supabase
    .from("mantenimiento_config")
    .select("recuento_frecuencia_dias")
    .maybeSingle()
  if (error) return null
  return (data?.recuento_frecuencia_dias as number | null) ?? null
}

/** Define cada cuántos días se hace el recuento físico del pañol (R2.3.2). */
export async function setFrecuenciaRecuento(
  dias: number | null
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    if (dias != null && !(dias > 0)) return { error: "La frecuencia tiene que ser mayor a 0 días" }
    const supabase = await createClient()
    const { error } = await supabase
      .from("mantenimiento_config")
      .update({ recuento_frecuencia_dias: dias, updated_at: new Date().toISOString() })
      .eq("id", true)
    if (error) {
      if (error.code === "42703")
        return { error: "Falta aplicar la migración de la frecuencia de recuento en la base" }
      return { error: error.message }
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Residuos de mantenimiento (DPO Flota 1.4) -----

const RESIDUOS_BUCKET = "mantenimiento-evidencias"

/**
 * Registra una disposición de residuos. FormData: fecha, material, proveedor,
 * descripcion?, cantidad?, unidad?, numeros_fuego?, observaciones? y
 * certificado? (File con el certificado de descarte del proveedor).
 */
export async function createResiduo(
  formData: FormData
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const fecha = String(formData.get("fecha") || "").trim()
    const material = String(formData.get("material") || "").trim()
    const proveedor = String(formData.get("proveedor") || "").trim()
    if (!fecha || !material || !proveedor)
      return { error: "Completá fecha, material y proveedor" }

    let certificadoUrl: string | null = null
    let certificadoPath: string | null = null
    const cert = formData.get("certificado")
    if (cert instanceof File && cert.size > 0) {
      const clean = cert.name.replace(/[^a-zA-Z0-9._-]/g, "_")
      const path = `residuos/${Date.now()}-${clean}`
      const ab = await cert.arrayBuffer()
      const { error: upErr } = await supabase.storage
        .from(RESIDUOS_BUCKET)
        .upload(path, ab, {
          contentType: cert.type || "application/octet-stream",
          upsert: false,
        })
      if (upErr) return { error: upErr.message }
      const { data: pub } = supabase.storage.from(RESIDUOS_BUCKET).getPublicUrl(path)
      certificadoUrl = pub.publicUrl
      certificadoPath = path
    }

    const cantidadRaw = String(formData.get("cantidad") || "").trim()
    const cantidad = cantidadRaw ? Number(cantidadRaw.replace(",", ".")) : null
    const { error } = await supabase.from("mantenimiento_residuos").insert({
      fecha,
      material,
      proveedor,
      descripcion: String(formData.get("descripcion") || "").trim() || null,
      cantidad: cantidad != null && !isNaN(cantidad) ? cantidad : null,
      unidad: String(formData.get("unidad") || "").trim() || null,
      numeros_fuego: String(formData.get("numeros_fuego") || "").trim() || null,
      observaciones: String(formData.get("observaciones") || "").trim() || null,
      certificado_url: certificadoUrl,
      certificado_path: certificadoPath,
      created_by: profile.id,
    })
    if (error) {
      if (certificadoPath) {
        await supabase.storage.from(RESIDUOS_BUCKET).remove([certificadoPath])
      }
      return { error: error.message }
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Tareas CIL / ATO (DPO Flota 4.1) -----

const CIL_BUCKET = "mantenimiento-evidencias"

export interface TareaCil {
  id: string
  fecha: string
  dominio: string
  tarea: string
  descripcion: string | null
  operario: string
  foto_url: string | null
  foto_path: string | null
  created_at: string
}

export async function getTareasCil(): Promise<
  { data: TareaCil[] } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("mantenimiento_cil")
      .select("*")
      .order("fecha", { ascending: false })
      .limit(300)
    if (error) return { error: error.message }
    return { data: (data || []) as TareaCil[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Registra las tareas CIL de una unidad. FormData: fecha, dominio, operario,
 * descripcion?, foto? (evidencia opcional, comprimida en el cliente) y `tarea`
 * REPETIDO, una vez por trabajo.
 *
 * 🚨 Varias tareas en una sola carga, igual que en `/mi-cil`: lavar, controlar
 * fluidos y engrasar se hacen en la misma parada y cargarlas de a una obligaba a
 * repetir el formulario entero. Se inserta una fila por trabajo —el KPI cuenta
 * tareas y la cobertura mira las tres letras por separado— compartiendo la foto.
 */
export async function createTareaCil(
  formData: FormData
): Promise<{ success: true; creadas: number } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const fecha = String(formData.get("fecha") || "").trim()
    const dominio = String(formData.get("dominio") || "").trim().toUpperCase()
    const operario = String(formData.get("operario") || "").trim()
    // Se valida contra el catálogo y se deduplica: la columna tiene un CHECK y
    // un id inventado hace fallar el INSERT entero.
    const pedidas = new Set(formData.getAll("tarea").map((t) => String(t).trim()))
    const tareas = TAREAS_CIL.filter((t) => pedidas.has(t.id)).map((t) => t.id)
    if (!fecha || !dominio || tareas.length === 0 || !operario)
      return { error: "Completá fecha, unidad, tarea y operario" }

    // Control de aceite (DPO 4.1): obligatorio con la I del CIL, igual que en
    // /mi-cil. Ver `lib/flota/cil-aceite.ts`.
    let aceite: ControlAceite | null = null
    if (tareas.includes(TAREA_CONTROL_ACEITE)) {
      const { data: veh } = await supabase
        .from("catalogo_vehiculos")
        .select("tipo")
        .eq("dominio", dominio)
        .maybeSingle()
      const leido = leerControlAceite(formData, (veh?.tipo as string | null) ?? null)
      if ("error" in leido) return { error: leido.error }
      aceite = leido.data
    }

    let fotoUrl: string | null = null
    let fotoPath: string | null = null
    const foto = formData.get("foto")
    if (foto instanceof File && foto.size > 0) {
      const clean = foto.name.replace(/[^a-zA-Z0-9._-]/g, "_")
      const path = `cil/${dominio}/${Date.now()}-${clean}`
      const ab = await foto.arrayBuffer()
      const { error: upErr } = await supabase.storage
        .from(CIL_BUCKET)
        .upload(path, ab, {
          contentType: foto.type || "application/octet-stream",
          upsert: false,
        })
      if (upErr) return { error: upErr.message }
      const { data: pub } = supabase.storage.from(CIL_BUCKET).getPublicUrl(path)
      fotoUrl = pub.publicUrl
      fotoPath = path
    }

    const descripcion = String(formData.get("descripcion") || "").trim() || null
    const { error } = await supabase.from("mantenimiento_cil").insert(
      tareas.map((tarea) => ({
        fecha,
        dominio,
        tarea,
        operario,
        descripcion,
        foto_url: fotoUrl,
        foto_path: fotoPath,
        created_by: profile.id,
        ...(aceite && tarea === TAREA_CONTROL_ACEITE ? { ...aceite, origen: "app" } : {}),
      }))
    )
    if (error) {
      if (fotoPath) await supabase.storage.from(CIL_BUCKET).remove([fotoPath])
      return { error: error.message }
    }
    return { success: true, creadas: tareas.length }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Adjunta la evidencia a una tarea CIL ya registrada.
 *
 * 🚨 Existe porque la foto y la tarea no siempre se pueden cargar juntas: el
 * 10/08/2026 se hizo la limpieza profunda de dos camionetas y del HELI1 y el
 * celular no dejó tomar la foto, así que la tarea quedó registrada sin
 * evidencia. Sin esto la única salida era borrar la fila y cargarla de nuevo,
 * que es justo lo que hace que se abandone la carga.
 *
 * No pisa una evidencia existente: si la fila ya tiene foto hay que borrar la
 * tarea y rehacerla, para que no se reemplace en silencio lo que ya miró el
 * auditor.
 */
export async function subirFotoTareaCil(
  id: string,
  formData: FormData
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const foto = formData.get("foto")
    if (!(foto instanceof File) || foto.size === 0)
      return { error: "Elegí la foto" }

    const { data: fila, error: errFila } = await supabase
      .from("mantenimiento_cil")
      .select("dominio, foto_path")
      .eq("id", id)
      .maybeSingle()
    if (errFila) return { error: errFila.message }
    if (!fila) return { error: "No se encontró la tarea" }
    if (fila.foto_path)
      return { error: "Esa tarea ya tiene evidencia cargada" }

    const clean = foto.name.replace(/[^a-zA-Z0-9._-]/g, "_")
    const path = `cil/${fila.dominio}/${Date.now()}-${clean}`
    const { error: upErr } = await supabase.storage
      .from(CIL_BUCKET)
      .upload(path, await foto.arrayBuffer(), {
        contentType: foto.type || "application/octet-stream",
        upsert: false,
      })
    if (upErr) return { error: upErr.message }

    const { data: pub } = supabase.storage.from(CIL_BUCKET).getPublicUrl(path)
    const { error } = await supabase
      .from("mantenimiento_cil")
      .update({ foto_url: pub.publicUrl, foto_path: path })
      .eq("id", id)
    if (error) {
      // Si la fila no se actualiza, la foto no queda colgada en el bucket.
      await supabase.storage.from(CIL_BUCKET).remove([path])
      return { error: error.message }
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function deleteTareaCil(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { data: row } = await supabase
      .from("mantenimiento_cil")
      .select("foto_path")
      .eq("id", id)
      .single()
    const { error } = await supabase.from("mantenimiento_cil").delete().eq("id", id)
    if (error) return { error: error.message }
    if (row?.foto_path) {
      // 🚨 La foto puede estar compartida: una carga con los tres trabajos deja
      // tres filas apuntando al mismo archivo. Borrarlo al eliminar una sola
      // dejaría a las otras dos con la evidencia rota — justo lo que el auditor
      // va a abrir.
      const { count } = await supabase
        .from("mantenimiento_cil")
        .select("id", { count: "exact", head: true })
        .eq("foto_path", row.foto_path)
      if (!count) {
        await supabase.storage.from(CIL_BUCKET).remove([row.foto_path])
      }
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Conteos físicos de stock (DPO Flota 2.3) -----

export interface ConteoResumen {
  id: string
  fecha: string
  realizado_por: string
  observaciones: string | null
  ajustado: boolean
  items_total: number
  items_con_diferencia: number
  exactitud_pct: number | null
  created_at: string
}

export interface ConteoItemDetalle {
  repuesto_id: string
  nombre: string
  unidad: string | null
  stock_sistema: number
  stock_contado: number
  /** Por qué dio distinto (R2.3.2: "toda diferencia se explica"). null = sin causa cargada. */
  causa: CausaDiferencia | null
  nota: string | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadConteosResumen(supabase: any): Promise<ConteoResumen[]> {
  const [conteosRes, itemsRes] = await Promise.all([
    supabase
      .from("mantenimiento_conteos")
      .select("*")
      .order("fecha", { ascending: false })
      .limit(100),
    supabase
      .from("mantenimiento_conteo_items")
      .select("conteo_id, stock_sistema, stock_contado"),
  ])
  if (conteosRes.error) throw new Error(conteosRes.error.message)
  if (itemsRes.error) throw new Error(itemsRes.error.message)

  const acc = new Map<string, { total: number; conDif: number }>()
  for (const it of (itemsRes.data || []) as Array<{
    conteo_id: string
    stock_sistema: number
    stock_contado: number
  }>) {
    const a = acc.get(it.conteo_id) ?? { total: 0, conDif: 0 }
    a.total++
    if (Number(it.stock_sistema) !== Number(it.stock_contado)) a.conDif++
    acc.set(it.conteo_id, a)
  }

  return ((conteosRes.data || []) as Array<Omit<
    ConteoResumen,
    "items_total" | "items_con_diferencia" | "exactitud_pct"
  >>).map((c) => {
    const a = acc.get(c.id) ?? { total: 0, conDif: 0 }
    return {
      ...c,
      items_total: a.total,
      items_con_diferencia: a.conDif,
      exactitud_pct: a.total > 0 ? ((a.total - a.conDif) / a.total) * 100 : null,
    }
  })
}

export async function getConteoDetalle(
  id: string
): Promise<{ data: ConteoItemDetalle[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const leer = (cols: string) =>
      supabase.from("mantenimiento_conteo_items").select(cols).eq("conteo_id", id)
    let { data, error } = await leer(
      "repuesto_id, stock_sistema, stock_contado, causa, nota, repuesto:mantenimiento_repuestos(nombre, unidad)"
    )
    // Sin la migración 20261105120000 no hay causa: se lee lo que hay.
    if (error && faltaColumna(error)) {
      ;({ data, error } = await leer(
        "repuesto_id, stock_sistema, stock_contado, repuesto:mantenimiento_repuestos(nombre, unidad)"
      ))
    }
    if (error) return { error: error.message }
    type Row = {
      repuesto_id: string
      stock_sistema: number
      stock_contado: number
      causa?: CausaDiferencia | null
      nota?: string | null
      repuesto: { nombre: string; unidad: string | null } | null
    }
    const detalle = ((data || []) as unknown as Row[])
      .map((r) => ({
        repuesto_id: r.repuesto_id,
        nombre: r.repuesto?.nombre ?? "(repuesto eliminado)",
        unidad: r.repuesto?.unidad ?? null,
        stock_sistema: Number(r.stock_sistema),
        stock_contado: Number(r.stock_contado),
        causa: r.causa ?? null,
        nota: r.nota ?? null,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
    return { data: detalle }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Registra un conteo físico. `items` trae lo contado por repuesto; el stock
 * del sistema se congela acá (no confía en el que vio el cliente). Con
 * `ajustar`, además pisa stock_actual con lo contado.
 */
export async function createConteo(input: {
  fecha: string
  realizadoPor: string
  observaciones?: string
  ajustar: boolean
  /** Por ítem: lo contado y, si difiere del sistema, la causa (R2.3.2). */
  items: Array<{ repuestoId: string; contado: number; causa?: CausaDiferencia | null; nota?: string | null }>
}): Promise<{ success: true; warning?: string } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    if (!input.realizadoPor.trim()) return { error: "Indicá quién hizo el conteo" }
    if (input.items.length === 0) return { error: "Cargá al menos un ítem contado" }
    const supabase = await createClient()

    const { data: repuestos, error: repErr } = await supabase
      .from("mantenimiento_repuestos")
      .select("id, stock_actual")
      .in("id", input.items.map((i) => i.repuestoId))
    if (repErr) return { error: repErr.message }
    const stockById = new Map(
      ((repuestos || []) as Array<{ id: string; stock_actual: number }>).map((r) => [
        r.id,
        Number(r.stock_actual),
      ])
    )

    const { data: conteo, error: conteoErr } = await supabase
      .from("mantenimiento_conteos")
      .insert({
        fecha: input.fecha,
        realizado_por: input.realizadoPor.trim(),
        observaciones: input.observaciones?.trim() || null,
        ajustado: input.ajustar,
        created_by: profile.id,
      })
      .select("id")
      .single()
    if (conteoErr) return { error: conteoErr.message }

    const causaPorItem = new Map(input.items.map((i) => [i.repuestoId, i]))
    const payload = input.items
      .filter((i) => stockById.has(i.repuestoId))
      .map((i) => ({
        conteo_id: conteo.id,
        repuesto_id: i.repuestoId,
        stock_sistema: stockById.get(i.repuestoId)!,
        stock_contado: i.contado,
      }))
    const conCausa = payload.map((p) => {
      const i = causaPorItem.get(p.repuesto_id)
      const difiere = p.stock_sistema !== p.stock_contado
      return {
        ...p,
        causa: difiere ? (i?.causa ?? null) : null,
        nota: difiere ? i?.nota?.trim() || null : null,
      }
    })
    let warning: string | undefined
    let { data: insertados, error: itemsErr } = await supabase
      .from("mantenimiento_conteo_items")
      .insert(conCausa)
      .select("id, repuesto_id")
    // Sin la migración 20261105120000: se guarda sin causa, avisando.
    if (itemsErr && faltaColumna(itemsErr)) {
      ;({ data: insertados, error: itemsErr } = await supabase
        .from("mantenimiento_conteo_items")
        .insert(payload)
        .select("id, repuesto_id"))
      warning = "Conteo guardado sin las causas: falta aplicar APLICAR_EN_PAMPEANA_INVENTARIO_2_3.sql."
    }
    if (itemsErr) {
      await supabase.from("mantenimiento_conteos").delete().eq("id", conteo.id)
      return { error: itemsErr.message }
    }

    // Ajuste: el stock NO se pisa a mano (SOP 4.2). Cada diferencia entra como
    // movimiento con su causa, así el historial de la pieza explica el salto y
    // la trazabilidad puede dejar los ajustes afuera.
    if (input.ajustar) {
      const itemIdPorRepuesto = new Map(
        ((insertados || []) as Array<{ id: string; repuesto_id: string }>).map((r) => [r.repuesto_id, r.id])
      )
      const fechaCorta = input.fecha.slice(0, 10).split("-").reverse().join("/")
      for (const i of conCausa) {
        const dif = Number(i.stock_contado) - Number(i.stock_sistema)
        if (dif === 0) continue
        const causaTxt = i.causa ? CAUSA_DIFERENCIA_LABEL[i.causa] : "sin causa"
        const { data: mov, error: adjErr } = await supabase.rpc("registrar_movimiento_repuesto", {
          p_repuesto_id: i.repuesto_id,
          p_tipo: dif > 0 ? "ingreso" : "egreso",
          p_cantidad: Math.abs(dif),
          p_motivo: `Ajuste por conteo ${fechaCorta} — ${causaTxt}${i.nota ? `: ${i.nota}` : ""}`,
          p_fecha: input.fecha,
        })
        if (adjErr) return { error: `Conteo guardado pero falló el ajuste: ${adjErr.message}` }
        const movId = (mov as { id?: string } | null)?.id
        const itemId = itemIdPorRepuesto.get(i.repuesto_id)
        if (movId && itemId && !warning) {
          await supabase.from("mantenimiento_conteo_items").update({ movimiento_id: movId }).eq("id", itemId)
        }
      }
    }
    return warning ? { success: true, warning } : { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function deleteConteo(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin"])
    const supabase = await createClient()
    const { error } = await supabase.from("mantenimiento_conteos").delete().eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Carga la cantidad de un residuo ya registrado.
 *
 * Los registros de aceite de los services nacieron sin litros: el taller retiene
 * el aceite drenado y no lo informa en la factura, así que la fila quedó con el
 * material y el proveedor pero sin cuánto. El R1.4.2 pide fecha, material y
 * proveedor —la cantidad no es requisito—, pero sin ella no se puede contrastar
 * lo generado contra lo que ampara el manifiesto. Esto permite completarla a
 * medida que el taller la informa, sin tener que borrar y volver a cargar.
 */
export async function setResiduoCantidad(input: {
  id: string
  cantidad: number | null
  unidad?: string | null
}): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    if (!input.id) return { error: "ID de residuo inválido" }
    if (input.cantidad != null && (!isFinite(input.cantidad) || input.cantidad < 0)) {
      return { error: "La cantidad tiene que ser un número positivo" }
    }
    const supabase = await createClient()
    const update: Record<string, unknown> = { cantidad: input.cantidad }
    if (input.unidad !== undefined) update.unidad = input.unidad?.trim() || null
    return actualizarResiduo(supabase, input.id, update)
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function deleteResiduo(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { data: row } = await supabase
      .from("mantenimiento_residuos")
      .select("certificado_path")
      .eq("id", id)
      .single()
    const { error } = await supabase.from("mantenimiento_residuos").delete().eq("id", id)
    if (error) return { error: error.message }
    // 🚨 El certificado es POR CANTIDAD y lo comparten varias filas: el de Kumen
    // ampara los tres retiros de cubiertas y el manifiesto de aceite ampara los
    // 28 registros de service. Borrar el archivo con la primera fila dejaba a
    // las demás con el link roto, así que sólo se borra si ya no lo usa nadie.
    if (row?.certificado_path) {
      const { count } = await supabase
        .from("mantenimiento_residuos")
        .select("id", { count: "exact", head: true })
        .eq("certificado_path", row.certificado_path)
      if (!count) {
        await supabase.storage.from(RESIDUOS_BUCKET).remove([row.certificado_path])
      }
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Novedades -----
export async function createNovedad(input: {
  dominio: string
  fecha: string
  descripcion: string
  prioridad?: string
  origen?: string
}): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    if (!input.dominio || !input.descripcion.trim())
      return { error: "Completá unidad y descripción" }
    const supabase = await createClient()
    const { error } = await supabase.from("mantenimiento_novedades").insert({
      dominio: input.dominio.trim().toUpperCase(),
      fecha: input.fecha,
      descripcion: input.descripcion.trim(),
      prioridad: input.prioridad ?? "media",
      origen: input.origen ?? "manual",
      created_by: profile.id,
    })
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function updateNovedadEstado(
  id: string,
  estado: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase
      .from("mantenimiento_novedades")
      .update({
        estado,
        resuelta_at: estado === "resuelta" ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Repuestos -----
export async function upsertRepuesto(input: {
  id?: string
  codigo?: string
  nombre: string
  unidad?: string
  stock_actual?: number | null
  stock_min?: number | null
  stock_max?: number | null
  ubicacion?: string
  /** Política de stock (R2.3.2): objetivo, días de cobertura y clase ABC. */
  stock_objetivo?: number | null
  dias_stock?: number | null
  clase_abc?: "A" | "B" | "C" | null
  /** Migración 20261105120000 (DPO 2.3): precio, proveedor, lead time, parada por falta. */
  precio_unitario?: number | null
  proveedor_id?: string | null
  lead_time_dias?: number | null
  parada_por_falta?: boolean
  /** true = la persona revisó/adoptó la política: se sella `politica_actualizada_at`. */
  politica_revisada?: boolean
}): Promise<{ success: true; warning?: string } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    if (!input.nombre.trim()) return { error: "Ingresá el nombre del repuesto" }
    const supabase = await createClient()
    const row = {
      codigo: input.codigo?.trim() || null,
      nombre: input.nombre.trim(),
      unidad: input.unidad?.trim() || null,
      stock_actual: input.stock_actual ?? 0,
      stock_min: input.stock_min ?? 0,
      stock_max: input.stock_max ?? null,
      ubicacion: input.ubicacion?.trim() || null,
      stock_objetivo: input.stock_objetivo ?? null,
      dias_stock: input.dias_stock ?? null,
      clase_abc: input.clase_abc ?? null,
      updated_at: new Date().toISOString(),
    }
    const extra: Record<string, unknown> = {}
    if (input.precio_unitario !== undefined) extra.precio_unitario = input.precio_unitario
    if (input.proveedor_id !== undefined) extra.proveedor_id = input.proveedor_id || null
    if (input.lead_time_dias !== undefined) extra.lead_time_dias = input.lead_time_dias
    if (input.parada_por_falta !== undefined) extra.parada_por_falta = input.parada_por_falta
    if (input.politica_revisada) {
      extra.politica_actualizada_at = new Date().toISOString()
      extra.politica_actualizada_por = profile.id
    }
    const guardar = (datos: Record<string, unknown>) =>
      input.id
        ? supabase.from("mantenimiento_repuestos").update(datos).eq("id", input.id)
        : supabase.from("mantenimiento_repuestos").insert({ ...datos, created_by: profile.id })
    let { error } = await guardar({ ...row, ...extra })
    let warning: string | undefined
    // El SQL lo corre otra persona después del deploy: si las columnas nuevas
    // no están, el repuesto se guarda igual con lo que sí existe.
    if (error && faltaColumna(error) && Object.keys(extra).length > 0) {
      ;({ error } = await guardar(row))
      warning = "Guardado sin precio/proveedor/lead time: falta aplicar APLICAR_EN_PAMPEANA_INVENTARIO_2_3.sql."
    }
    if (error) return { error: error.message }
    return warning ? { success: true, warning } : { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Adopta la política sugerida por el consumo (mínimo, objetivo, máximo y clase
 * ABC) en una pieza o en todo el pañol. Es el "se actualizan en función de las
 * salidas" del R2.3.2 hecho acción, y deja fecha y autor en la pieza.
 */
export async function adoptarPoliticaSugerida(input: {
  repuestoId: string | "todos"
  /** Qué campos adoptar; por defecto todos. */
  campos?: Array<"min" | "objetivo" | "max" | "abc">
}): Promise<{ success: true; actualizados: number; warning?: string } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const campos = new Set(input.campos ?? ["min", "objetivo", "max", "abc"])
    const [rep, movs] = await Promise.all([
      selectRepuestosPanol(supabase, "*"),
      supabase
        .from("mantenimiento_repuestos_movimientos")
        .select("repuesto_id, tipo, cantidad, fecha, motivo")
        .order("fecha", { ascending: true })
        .limit(5000),
    ])
    if (rep.error) return { error: rep.error.message }
    if (movs.error) return { error: movs.error.message }
    const repuestos = (rep.data || []) as unknown as Repuesto[]
    const politica = calcularPoliticaInventario(
      repuestos,
      (movs.data || []) as unknown as Array<{
        repuesto_id: string
        tipo: "ingreso" | "egreso"
        cantidad: number
        fecha: string
        motivo: string | null
      }>
    )
    const objetivo = input.repuestoId === "todos" ? repuestos : repuestos.filter((r) => r.id === input.repuestoId)
    let actualizados = 0
    let warning: string | undefined
    for (const r of objetivo) {
      const p = politica.items[r.id]
      if (!p) continue
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if (campos.has("min")) patch.stock_min = p.minSugerido
      if (campos.has("objetivo")) patch.stock_objetivo = p.objetivoSugerido
      if (campos.has("max")) patch.stock_max = p.maxSugerido
      if (campos.has("abc")) patch.clase_abc = p.claseSugerida
      if (r.dias_stock == null) patch.dias_stock = 30
      let { error } = await supabase
        .from("mantenimiento_repuestos")
        .update({ ...patch, politica_actualizada_at: new Date().toISOString(), politica_actualizada_por: profile.id })
        .eq("id", r.id)
      if (error && faltaColumna(error)) {
        ;({ error } = await supabase.from("mantenimiento_repuestos").update(patch).eq("id", r.id))
        warning = "Política adoptada, pero sin fecha de revisión: falta aplicar APLICAR_EN_PAMPEANA_INVENTARIO_2_3.sql."
      }
      if (error) return { error: `${r.nombre}: ${error.message}` }
      actualizados++
    }
    return warning ? { success: true, actualizados, warning } : { success: true, actualizados }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Movimientos de stock de repuestos (ingreso / egreso) -----

export interface MovimientoRepuesto {
  id: string
  repuesto_id: string
  tipo: "ingreso" | "egreso"
  cantidad: number
  motivo: string | null
  stock_resultante: number
  fecha: string
  created_at: string
  /** Nombre de quien registró el movimiento (null si no se pudo resolver). */
  autor: string | null
  /**
   * A qué unidad fue la pieza. Sale del vínculo real —la fila de repuesto de la
   * OT, o el plan de acción del checklist—, no del texto del motivo: el motivo
   * se tipea a mano y no sirve ni para filtrar ni para sumar.
   */
  dominio: string | null
  otId: string | null
  otNumero: string | null
}

/**
 * Registra un movimiento de stock (ingreso o egreso) de un repuesto y ajusta
 * el stock_actual atómicamente vía la función registrar_movimiento_repuesto.
 * El mensaje de error de "Stock insuficiente…" viene de la función y se
 * devuelve tal cual para mostrarlo al usuario.
 */
export async function registrarMovimientoRepuesto(input: {
  repuestoId: string
  tipo: "ingreso" | "egreso"
  cantidad: number
  motivo?: string
  fecha?: string
}): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    if (!input.repuestoId) return { error: "Falta el repuesto" }
    if (input.tipo !== "ingreso" && input.tipo !== "egreso")
      return { error: "Tipo de movimiento inválido" }
    if (!(input.cantidad > 0)) return { error: "La cantidad debe ser mayor a 0" }
    const supabase = await createClient()
    const { error } = await supabase.rpc("registrar_movimiento_repuesto", {
      p_repuesto_id: input.repuestoId,
      p_tipo: input.tipo,
      p_cantidad: input.cantidad,
      p_motivo: input.motivo?.trim() || null,
      p_fecha: input.fecha || null,
    })
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export interface RepuestoPanol {
  id: string
  nombre: string
  stock: number
}

/**
 * Catálogo del pañol para elegir el repuesto en el plan de acción del
 * checklist. Es un select liviano a propósito: `getGestionMtto` trae novedades,
 * órdenes de compra, residuos y conteos, y el diálogo sólo necesita el nombre y
 * cuánto queda.
 */
export async function getRepuestosPanol(): Promise<
  { data: RepuestoPanol[] } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    // Sólo pañol: un plan de acción descuenta stock, y una pieza de compra no
    // tiene stock que descontar.
    const { data, error } = await selectRepuestosPanol(supabase, "id, nombre, stock_actual")
    if (error) return { error: error.message }
    return {
      data: (data ?? []).map((r) => ({
        id: r.id as string,
        nombre: r.nombre as string,
        stock: Number(r.stock_actual ?? 0),
      })),
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * ¿A qué unidad fue cada egreso? El vínculo vive en dos lados: la fila de
 * repuesto de la OT (`mantenimiento_realizado_repuestos.movimiento_id`) y el
 * plan de acción del checklist que descontó sin OT. Lo que no aparece en
 * ninguno de los dos salió del pañol sin decir para qué unidad — y eso es justo
 * lo que hay que poder ver.
 */
async function unidadPorMovimiento(
  supabase: Awaited<ReturnType<typeof createClient>>,
  movimientoIds: string[]
): Promise<Map<string, UnidadDeMovimiento>> {
  const mapa = new Map<string, UnidadDeMovimiento>()
  if (movimientoIds.length === 0) return mapa
  const [otRes, planRes] = await Promise.all([
    supabase
      .from("mantenimiento_realizado_repuestos")
      .select("movimiento_id, ot:mantenimiento_realizados(id, numero_ot, dominio, taller)")
      .in("movimiento_id", movimientoIds),
    supabase
      .from("checklist_planes_accion")
      .select("movimiento_id, respuesta:checklist_respuestas(cv:checklist_vehiculos(dominio))")
      .in("movimiento_id", movimientoIds),
  ])
  for (const r of (otRes.data || []) as unknown as Array<{
    movimiento_id: string | null
    ot: { id: string; numero_ot: string | null; dominio: string; taller: string | null } | null
  }>) {
    if (!r.movimiento_id || !r.ot) continue
    mapa.set(r.movimiento_id, {
      dominio: r.ot.dominio,
      otId: r.ot.id,
      otNumero: r.ot.numero_ot,
      taller: r.ot.taller,
      origen: "ot",
    })
  }
  // El plan sólo completa lo que la OT no explicó. Si la columna no está
  // aplicada (Misiones), `planRes.data` viene vacío y no pasa nada.
  for (const p of (planRes.data || []) as unknown as Array<{
    movimiento_id: string | null
    respuesta: { cv: { dominio: string } | null } | null
  }>) {
    if (!p.movimiento_id || mapa.has(p.movimiento_id)) continue
    const dominio = p.respuesta?.cv?.dominio ?? null
    if (!dominio) continue
    mapa.set(p.movimiento_id, {
      dominio,
      otId: null,
      otNumero: null,
      taller: null,
      origen: "checklist",
    })
  }
  return mapa
}

interface UnidadDeMovimiento {
  dominio: string | null
  otId: string | null
  otNumero: string | null
  taller: string | null
  origen: SalidaOrigen
}

/** De dónde salió el egreso: OT, plan del checklist, ajuste de conteo o a mano. */
export type SalidaOrigen = "ot" | "checklist" | "conteo" | "manual"

export interface SalidaPanol {
  /** Id del movimiento de stock. */
  id: string
  fecha: string
  repuestoId: string
  repuesto: string
  unidadMedida: string | null
  cantidad: number
  /** Unidad a la que fue la pieza. null = salió sin destino declarado. */
  dominio: string | null
  otId: string | null
  otNumero: string | null
  taller: string | null
  origen: SalidaOrigen
  motivo: string | null
}

/**
 * Trazabilidad del pañol al revés (DPO 2.3 / R2.3.2): qué salió, cuándo y a qué
 * unidad fue — sin tener que abrir las OT una por una.
 *
 * Lo que sale con `dominio` en null es el agujero: pieza que bajó del stock sin
 * decir a qué camión fue. Hasta el 06/11/2026 eran los 15 ajustes del conteo
 * físico («se usó sin cargar»), que es la forma cara de enterarse.
 */
export async function getSalidasPanol(
  limite = 400
): Promise<{ data: SalidaPanol[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("mantenimiento_repuestos_movimientos")
      .select(
        "id, repuesto_id, cantidad, motivo, fecha, created_at, repuesto:mantenimiento_repuestos(nombre, unidad)"
      )
      .eq("tipo", "egreso")
      .order("fecha", { ascending: false })
      .limit(limite)
    if (error) return { error: error.message }

    type Row = {
      id: string
      repuesto_id: string
      cantidad: number
      motivo: string | null
      fecha: string
      created_at: string
      repuesto: { nombre: string; unidad: string | null } | null
    }
    const filas = (data || []) as unknown as Row[]
    const unidades = await unidadPorMovimiento(
      supabase,
      filas.map((f) => f.id)
    )

    /*
     * Ajustes de conteo ya imputados.
     *
     * Cuando una salida «usada sin cargar» se le imputa después a una unidad,
     * la pieza no se descuenta dos veces: entra un ingreso que revierte el
     * ajuste y el egreso real lo hace la OT interna. El ajuste queda en el
     * historial —un auditor espera ver el movimiento y su reverso, no un
     * número que cambió sin rastro—, pero acá ya no es una salida: si se
     * listara igual, las 7 cortinas del NY aparecerían dos veces, una con
     * unidad y otra sin.
     *
     * Se descuenta por pieza y de lo más viejo a lo más nuevo, que es el orden
     * en que se imputan. Si se imputó de a partes (2 de 4 focos), el resto
     * sigue figurando sin unidad, que es exactamente lo que queda por aclarar.
     */
    const revertido = new Map<string, number>()
    const { data: reversos } = await supabase
      .from("mantenimiento_repuestos_movimientos")
      .select("repuesto_id, cantidad, motivo")
      .eq("tipo", "ingreso")
      .ilike("motivo", "Reverso del ajuste del conteo%")
      .limit(limite)
    for (const r of (reversos || []) as unknown as Array<{ repuesto_id: string; cantidad: number }>) {
      revertido.set(r.repuesto_id, (revertido.get(r.repuesto_id) ?? 0) + Number(r.cantidad))
    }

    const salidas: SalidaPanol[] = []
    for (const f of [...filas].reverse()) {
      const u = unidades.get(f.id)
      const pendiente = revertido.get(f.repuesto_id) ?? 0
      if (!u && pendiente > 0 && f.motivo?.startsWith("Ajuste por conteo")) {
        const usa = Math.min(pendiente, Number(f.cantidad))
        revertido.set(f.repuesto_id, pendiente - usa)
        if (usa >= Number(f.cantidad)) continue
        f.cantidad = Number(f.cantidad) - usa
      }
      /*
       * Egreso con motivo de OT pero sin fila viva que lo sostenga = quedó
       * revertido (editar o borrar la OT devuelve la pieza con un ingreso
       * «Reverso ·»). La salida real es la fila nueva, que sí está vinculada:
       * si se listara igual, el mismo foco contaría dos veces.
       */
      if (!u && f.motivo?.startsWith("OT ")) continue
      salidas.push({
        id: f.id,
        fecha: f.fecha,
        repuestoId: f.repuesto_id,
        repuesto: f.repuesto?.nombre ?? "(pieza dada de baja)",
        unidadMedida: f.repuesto?.unidad ?? null,
        cantidad: Number(f.cantidad),
        dominio: u?.dominio ?? null,
        otId: u?.otId ?? null,
        otNumero: u?.otNumero ?? null,
        taller: u?.taller ?? null,
        origen: u?.origen ?? (f.motivo?.startsWith("Ajuste por conteo") ? "conteo" : "manual"),
        motivo: f.motivo,
      })
    }
    // El recorrido fue de lo más viejo a lo más nuevo para netear los ajustes;
    // la pantalla los quiere al revés.
    salidas.reverse()
    return { data: salidas }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/** Historial de movimientos de un repuesto (más recientes primero). */
export async function getMovimientosRepuesto(
  repuestoId: string
): Promise<{ data: MovimientoRepuesto[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("mantenimiento_repuestos_movimientos")
      .select(
        "id, repuesto_id, tipo, cantidad, motivo, stock_resultante, fecha, created_by, created_at"
      )
      .eq("repuesto_id", repuestoId)
      .order("created_at", { ascending: false })
    if (error) return { error: error.message }

    type Row = {
      id: string
      repuesto_id: string
      tipo: "ingreso" | "egreso"
      cantidad: number
      motivo: string | null
      stock_resultante: number
      fecha: string
      created_by: string | null
      created_at: string
    }
    const rows = (data || []) as Row[]

    // Nombre del autor: se resuelve en una segunda consulta a profiles para no
    // depender del nombre del FK en el embed.
    const autorById = new Map<string, string>()
    const ids = [...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x))]
    if (ids.length > 0) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id, nombre")
        .in("id", ids)
      for (const p of (profs || []) as Array<{ id: string; nombre: string }>) {
        autorById.set(p.id, p.nombre)
      }
    }

    // A qué unidad fue cada salida: es la pregunta que antes obligaba a abrir
    // Órdenes de Trabajo y revisar OT por OT qué había salido del pañol.
    const unidades = await unidadPorMovimiento(
      supabase,
      rows.map((r) => r.id)
    )

    const movimientos: MovimientoRepuesto[] = rows.map((r) => ({
      id: r.id,
      repuesto_id: r.repuesto_id,
      tipo: r.tipo,
      cantidad: Number(r.cantidad),
      motivo: r.motivo,
      stock_resultante: Number(r.stock_resultante),
      fecha: r.fecha,
      created_at: r.created_at,
      autor: r.created_by ? (autorById.get(r.created_by) ?? null) : null,
      dominio: unidades.get(r.id)?.dominio ?? null,
      otId: unidades.get(r.id)?.otId ?? null,
      otNumero: unidades.get(r.id)?.otNumero ?? null,
    }))
    return { data: movimientos }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Órdenes de compra -----
export async function createOrdenCompra(input: {
  numero?: string
  proveedor?: string
  descripcion?: string
  monto?: number | null
  fecha: string
}): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase.from("mantenimiento_ordenes_compra").insert({
      numero: input.numero?.trim() || null,
      proveedor: input.proveedor?.trim() || null,
      descripcion: input.descripcion?.trim() || null,
      monto: input.monto ?? null,
      fecha: input.fecha,
      created_by: profile.id,
    })
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function updateOrdenCompraEstado(
  id: string,
  estado: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase
      .from("mantenimiento_ordenes_compra")
      .update({ estado, updated_at: new Date().toISOString() })
      .eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ----- Borrado genérico de filas de gestión -----
export async function deleteGestionRow(
  tabla: "novedades" | "repuestos" | "ordenes_compra",
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase
      .from(`mantenimiento_${tabla}`)
      .delete()
      .eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== COSTOS ====================

export async function getCostosMantenimiento(anio?: number): Promise<
  { data: CostosMantenimiento } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    // Un año cerrado se mira desde su 31/12.
    const hoy = anio ? finDeAnio(anio) : today()
    const inicioAnio = startOfYear(hoy)
    const mesActual = hoy.slice(0, 7)
    // Ventana: desde inicio de año, pero nunca menos de 3 meses hacia atrás
    // (la tendencia del tablero de indicadores necesita porMes aun en ene/feb).
    const d3 = new Date(`${mesActual}-01T12:00:00`)
    d3.setMonth(d3.getMonth() - 2)
    const inicio3Meses = d3.toISOString().slice(0, 10)
    const desde = inicio3Meses < inicioAnio ? inicio3Meses : inicioAnio

    const { data, error } = await supabase
      .from("mantenimiento_realizados")
      .select(
        "fecha, tipo, costo, costo_mano_obra, tareas:mantenimiento_realizado_tareas(costo), repuestos:mantenimiento_realizado_repuestos(cantidad, costo_unitario)"
      )
      .neq("estado", "cancelado")
      .gte("fecha", desde)
      .lte("fecha", `${hoy.slice(0, 4)}-12-31`)
    if (error) return { error: error.message }

    let costoMes = 0
    let costoYTD = 0
    const porMesMap = new Map<
      string,
      { preventivo: number; correctivo: number; proactivo: number }
    >()
    for (const m of (data || []) as Array<{
      fecha: string
      tipo: MantenimientoTipo
      costo: number | null
      costo_mano_obra: number | null
      tareas: { costo: number | null }[]
      repuestos: { cantidad: number | null; costo_unitario: number | null }[]
    }>) {
      const costoTareas = (m.tareas || []).reduce((a, t) => a + Number(t.costo || 0), 0)
      const costoRepuestos = (m.repuestos || []).reduce(
        (a, r) => a + Number(r.cantidad || 1) * Number(r.costo_unitario || 0),
        0
      )
      // 🚨 Si la suma de las tareas coincide con `costo_mano_obra` es LA MISMA
      // PLATA y va una sola vez: el sync de Cloudfleet carga cada labor como
      // tarea con su costo Y su total en `costo_mano_obra`. Mismo criterio que
      // `costoTotalOt` — ver el comentario largo ahí.
      const manoObra = Number(m.costo_mano_obra || 0)
      const duplicada = costoTareas > 0 && Math.abs(costoTareas - manoObra) < 1
      const desglosado = costoTareas + (duplicada ? 0 : manoObra) + costoRepuestos
      // Tomar el mayor entre cabecera y desglose suma lo que falte sin duplicar,
      // y conserva las OT viejas que solo tienen costo de cabecera.
      const costo = Math.max(Number(m.costo || 0), desglosado)
      if (m.fecha >= inicioAnio) costoYTD += costo
      if (m.fecha.slice(0, 7) === mesActual) costoMes += costo
      const mes = m.fecha.slice(0, 7)
      if (!porMesMap.has(mes))
        porMesMap.set(mes, { preventivo: 0, correctivo: 0, proactivo: 0 })
      porMesMap.get(mes)![m.tipo] += costo
    }

    const porMes = Array.from(porMesMap.entries())
      .map(([mes, v]) => ({ mes, ...v }))
      .sort((a, b) => a.mes.localeCompare(b.mes))

    return {
      data: {
        costoMes: Math.round(costoMes * 100) / 100,
        costoYTD: Math.round(costoYTD * 100) / 100,
        porMes,
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== SEGUIMIENTO DE FLOTA ====================

/**
 * Días en que cada unidad ruteó (para utilización y disponibilidad), desde una
 * fecha.
 *
 * 🚨 PAGINA de a 1000. PostgREST topea ahí y esta consulta pide **13 meses**:
 * al 07/08/2026 la ventana tenía 1513 filas y llegaban 1000, sin `order`, así
 * que lo que se perdía era arbitrario. Efecto medido ese día: de agosto entraban
 * **24 días ruteados de 44** y de julio **130 de 201**, y la utilización de flota
 * mostraba menos de 50 % cuando la real rondaba el 73 %. Nadie veía un error: el
 * número simplemente estaba mal, calculado sobre la mitad de los datos.
 *
 * El `order` explícito no es decorativo — sin él, `range()` no garantiza qué
 * filas trae cada página y se pueden repetir o saltear registros.
 */
export async function getDiasRuteo(
  desde: string
): Promise<{ data: DiaRuteo[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const PAGE = 1000
    const out: DiaRuteo[] = []
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase
        .from("vista_dias_ruteo")
        .select("dominio, fecha")
        .gte("fecha", desde)
        .order("fecha", { ascending: true })
        .order("dominio", { ascending: true })
        .range(offset, offset + PAGE - 1)
      if (error) return { error: error.message }
      const filas = (data || []) as DiaRuteo[]
      out.push(...filas)
      if (filas.length < PAGE) break
    }
    return { data: out }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function getIndisponibilidades(): Promise<
  { data: FlotaIndisponibilidad[] } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("flota_indisponibilidad")
      .select("*")
      .order("fecha_desde", { ascending: false })
    if (error) return { error: error.message }
    return { data: (data || []) as FlotaIndisponibilidad[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function registrarIndisponibilidad(input: {
  dominio: string
  fecha_desde: string
  fecha_hasta: string
  motivo?: string
}): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    if (!input.dominio || !input.fecha_desde || !input.fecha_hasta)
      return { error: "Faltan datos (unidad y fechas)" }
    if (input.fecha_hasta < input.fecha_desde)
      return { error: "La fecha hasta no puede ser anterior a la desde" }
    const supabase = await createClient()
    const { error } = await supabase.from("flota_indisponibilidad").insert({
      dominio: input.dominio.toUpperCase(),
      fecha_desde: input.fecha_desde,
      fecha_hasta: input.fecha_hasta,
      motivo: input.motivo?.trim() || null,
      created_by: profile.id,
    })
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function eliminarIndisponibilidad(input: {
  id: string
}): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase
      .from("flota_indisponibilidad")
      .delete()
      .eq("id", input.id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== LECTURAS MANUALES (odómetro/horómetro) ====================

export interface RegistrarLecturaInput {
  dominio: string
  fecha: string
  valor: number
  observaciones?: string
}

/**
 * Registra una lectura manual de odómetro (km) u horómetro (hs) para unidades
 * sin fuente automática (autoelevadores sin checklist diario, camionetas del
 * depósito). Alimenta el "km/hs actual" y la proyección del service general.
 */
export async function registrarLecturaVehiculo(
  input: RegistrarLecturaInput
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const valor = Number(input.valor)
    if (!input.dominio.trim()) return { error: "Falta el dominio" }
    if (!Number.isFinite(valor) || valor < 0) return { error: "Lectura inválida" }
    const { error } = await supabase.from("vehiculos_lecturas").insert({
      dominio: input.dominio.trim().toUpperCase(),
      fecha: input.fecha,
      valor,
      observaciones: input.observaciones?.trim() || null,
      created_by: profile.id,
    })
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}
