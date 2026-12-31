"use server"

import { traerTodas } from "@/lib/supabase/paginar"
import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { requireAuth } from "@/lib/session"
import type {
  ReporteSeguridadAdjunto,
  ReporteSeguridadConAutor,
  ReporteSeguridadDetalle,
  ReporteSeguridadPlan,
  ReporteSeguridadPlanConFoto,
  ReporteSeguridadPlanEvidencia,
  ReporteSeguridadInvestigacionConUrl,
  ReporteSeguridadTipo,
  ReporteSeguridadLocalidad,
  ReporteSeguridadArea,
  ReporteSeguridadPuesto,
  ReporteSeguridadTipoSif,
  ReporteSeguridadTipoAccidente,
} from "@/types/database"
import { MARCA_IN_ITINERE } from "@/lib/seguridad/in-itinere"

const DASHBOARD_PATH = "/reportes-seguridad"
const BUCKET = "reportes-seguridad"

type Result<T> = { data: T } | { error: string }

// ===================================================
// Tipos de input
// ===================================================

interface ReporteSeguridadFilters {
  tipo?: ReporteSeguridadTipo
  localidad?: ReporteSeguridadLocalidad
  fecha_desde?: string
  fecha_hasta?: string
}

interface ReporteInput {
  tipo: ReporteSeguridadTipo
  fecha: string // YYYY-MM-DD
  hora?: string | null // HH:MM
  descripcion: string
  accion_tomada?: string | null
  lugar?: string | null
  localidad?: ReporteSeguridadLocalidad | null
  area?: ReporteSeguridadArea | null
  damnificado_nombre?: string | null
  damnificado_puesto?: ReporteSeguridadPuesto | null
  dentro_cd?: boolean | null
  sif?: boolean | null
  tipo_sif?: ReporteSeguridadTipoSif | null
  tipo_accidente?: ReporteSeguridadTipoAccidente | null
  quien_que?: string | null
}

interface UploadedAdjunto {
  storage_path: string
  mime_type: string
  tamano_bytes: number
}

interface PlanInput {
  descripcion: string
  foto_path?: string | null
  fecha_planificada?: string | null // YYYY-MM-DD
}

interface UploadedEvidencia {
  nombre_original: string
  storage_path: string
  mime_type: string
  tamano_bytes: number
}

interface UploadedInvestigacion {
  titulo?: string | null
  nombre_original: string
  storage_path: string
  mime_type: string
  tamano_bytes: number
  fecha_investigacion?: string | null // YYYY-MM-DD
}

function isAccidenteOIncidente(tipo: ReporteSeguridadTipo): boolean {
  return tipo === "accidente" || tipo === "incidente"
}

function normalizeReporteFields(input: ReporteInput) {
  const esAccIncid = isAccidenteOIncidente(input.tipo)
  return {
    tipo: input.tipo,
    fecha: input.fecha,
    hora: input.hora || null,
    descripcion: input.descripcion.trim(),
    accion_tomada: input.accion_tomada?.trim() || null,
    lugar: input.lugar?.trim() || null,
    localidad: input.localidad || null,
    area: input.area || null,
    damnificado_nombre: esAccIncid ? input.damnificado_nombre?.trim() || null : null,
    damnificado_puesto: esAccIncid ? input.damnificado_puesto || null : null,
    dentro_cd: esAccIncid ? input.dentro_cd ?? null : null,
    // El selector de SIF está disponible para todos los tipos de reporte, así
    // que `sif` (false = "No es SIF") no se limita a accidentes/incidentes.
    sif: input.sif ?? null,
    tipo_sif: input.tipo_sif ?? null,
    tipo_accidente: input.tipo_accidente ?? null,
    // Accidentes: `quien_que` lleva la marca in itinere (NULL = laboral);
    // ver lib/seguridad/in-itinere. Incidentes: siempre NULL.
    quien_que: !esAccIncid
      ? input.quien_que?.trim() || null
      : input.tipo === "accidente" && input.quien_que === MARCA_IN_ITINERE
        ? MARCA_IN_ITINERE
        : null,
  }
}

// ===================================================
// Lectura
// ===================================================

export async function getReportes(
  filters?: ReporteSeguridadFilters
): Promise<Result<ReporteSeguridadConAutor[]>> {
  try {
    await requireAuth()
    const supabase = await createClient()

    // Paginado: vienen todos los años (la pirámide elige cuál contar) y sin
    // esto, al pasar los 1000, se perderían justo los más viejos.
    const consulta = (r0: number, r1: number) => {
    let query = supabase
      .from("reportes_seguridad")
      .select(
        "*, autor:profiles!reportes_seguridad_creado_por_fkey(id, nombre), investigaciones:reporte_seguridad_investigaciones(id)"
      )
      .order("fecha", { ascending: false })
      .order("hora", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })

    if (filters?.tipo) query = query.eq("tipo", filters.tipo)
    if (filters?.localidad) query = query.eq("localidad", filters.localidad)
    if (filters?.fecha_desde) query = query.gte("fecha", filters.fecha_desde)
    if (filters?.fecha_hasta) query = query.lte("fecha", filters.fecha_hasta)
      return query.order("id").range(r0, r1)
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = await traerTodas<any>(consulta)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const enriched: ReporteSeguridadConAutor[] = ((data ?? []) as any[]).map((row) => ({
      id: row.id,
      tipo: row.tipo,
      fecha: row.fecha,
      hora: row.hora,
      descripcion: row.descripcion,
      accion_tomada: row.accion_tomada,
      lugar: row.lugar,
      localidad: row.localidad,
      area: row.area,
      damnificado_nombre: row.damnificado_nombre,
      damnificado_puesto: row.damnificado_puesto,
      dentro_cd: row.dentro_cd,
      sif: row.sif,
      tipo_sif: row.tipo_sif,
      tipo_accidente: row.tipo_accidente,
      quien_que: row.quien_que,
      creado_por: row.creado_por,
      created_at: row.created_at,
      updated_at: row.updated_at,
      autor_nombre: row.autor?.nombre ?? "Desconocido",
      tiene_investigacion: (row.investigaciones ?? []).length > 0,
    }))

    return { data: enriched }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error cargando reportes",
    }
  }
}

// Meta de días sin accidente del contador de la Etapa 1 (reuniones), copiada
// de Misiones. Una sola, como el contador (que es global). Vive en `app_config`
// bajo `seguridad_meta_dias`; si nunca se tocó, vale META_DIAS_DEFAULT.
const CLAVE_META_DIAS = "seguridad_meta_dias"
const META_DIAS_DEFAULT = 300

export async function getSeguridadMetaDias(): Promise<Result<number | null>> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("app_config")
      .select("valor")
      .eq("clave", CLAVE_META_DIAS)
      .maybeSingle()
    if (error) return { error: error.message }
    const fila = data as { valor: string } | null
    if (!fila) return { data: META_DIAS_DEFAULT }
    // Vacío = la borraron a propósito: sin meta.
    const meta = fila.valor === "" ? null : Number(fila.valor)
    return { data: meta != null && Number.isFinite(meta) ? meta : null }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error cargando la meta",
    }
  }
}

export async function setSeguridadMetaDias(
  dias: number | null
): Promise<Result<true>> {
  try {
    const profile = await requireAuth()
    if (!["admin", "admin_rrhh", "supervisor"].includes(profile.role)) {
      return { error: "Sin permisos para editar la meta" }
    }
    if (dias !== null && (!Number.isFinite(dias) || dias < 0)) {
      return { error: "Meta inválida" }
    }
    // La RLS de `app_config` no deja escribir desde la sesión; el permiso ya
    // se validó arriba.
    const admin = createAdminClient()
    const { error } = await admin.from("app_config").upsert(
      {
        clave: CLAVE_META_DIAS,
        valor: dias === null ? "" : String(Math.round(dias)),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "clave" }
    )
    if (error) return { error: error.message }
    return { data: true }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Error guardando la meta" }
  }
}

export async function getReporte(
  id: string
): Promise<Result<ReporteSeguridadDetalle>> {
  try {
    await requireAuth()
    const supabase = await createClient()

    const { data: rep, error } = await supabase
      .from("reportes_seguridad")
      .select("*, autor:profiles!reportes_seguridad_creado_por_fkey(id, nombre)")
      .eq("id", id)
      .single()

    if (error || !rep) {
      return { error: error?.message ?? "Reporte no encontrado" }
    }

    const { data: adjs, error: errAdjs } = await supabase
      .from("reporte_seguridad_adjuntos")
      .select("*")
      .eq("reporte_id", id)
      .order("created_at", { ascending: true })

    if (errAdjs) return { error: errAdjs.message }

    const adjuntosConUrl = ((adjs ?? []) as ReporteSeguridadAdjunto[]).map((a) => {
      const { data: pub } = supabase.storage
        .from(BUCKET)
        .getPublicUrl(a.storage_path)
      return { ...a, url: pub.publicUrl }
    })

    const { data: planRow } = await supabase
      .from("reporte_seguridad_planes")
      .select("*")
      .eq("reporte_id", id)
      .maybeSingle()

    let plan: ReporteSeguridadPlanConFoto | null = null
    if (planRow) {
      const p = planRow as ReporteSeguridadPlan
      const foto_url = p.foto_path
        ? supabase.storage.from(BUCKET).getPublicUrl(p.foto_path).data.publicUrl
        : null

      const { data: evs } = await supabase
        .from("reporte_seguridad_plan_evidencias")
        .select("*")
        .eq("plan_id", p.id)
        .order("created_at", { ascending: true })

      const evidencias = ((evs ?? []) as ReporteSeguridadPlanEvidencia[]).map(
        (e) => ({
          ...e,
          url: supabase.storage.from(BUCKET).getPublicUrl(e.storage_path).data
            .publicUrl,
        })
      )

      plan = { ...p, foto_url, evidencias }
    }

    const { data: invs } = await supabase
      .from("reporte_seguridad_investigaciones")
      .select(
        "*, autor:profiles!reporte_seguridad_investigaciones_creado_por_fkey(id, nombre)"
      )
      .eq("reporte_id", id)
      .order("created_at", { ascending: false })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const investigaciones: ReporteSeguridadInvestigacionConUrl[] = ((invs ??
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      []) as any[]).map((row) => ({
      id: row.id,
      reporte_id: row.reporte_id,
      titulo: row.titulo,
      nombre_original: row.nombre_original,
      storage_path: row.storage_path,
      mime_type: row.mime_type,
      "tamaño_bytes": row["tamaño_bytes"],
      fecha_investigacion: row.fecha_investigacion,
      creado_por: row.creado_por,
      created_at: row.created_at,
      url: supabase.storage.from(BUCKET).getPublicUrl(row.storage_path).data
        .publicUrl,
      autor_nombre: row.autor?.nombre ?? "Desconocido",
    }))

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row = rep as any
    const detalle: ReporteSeguridadDetalle = {
      id: row.id,
      tipo: row.tipo,
      fecha: row.fecha,
      hora: row.hora,
      descripcion: row.descripcion,
      accion_tomada: row.accion_tomada,
      lugar: row.lugar,
      localidad: row.localidad,
      area: row.area,
      damnificado_nombre: row.damnificado_nombre,
      damnificado_puesto: row.damnificado_puesto,
      dentro_cd: row.dentro_cd,
      sif: row.sif,
      tipo_sif: row.tipo_sif,
      tipo_accidente: row.tipo_accidente,
      quien_que: row.quien_que,
      creado_por: row.creado_por,
      created_at: row.created_at,
      updated_at: row.updated_at,
      autor_nombre: row.autor?.nombre ?? "Desconocido",
      adjuntos: adjuntosConUrl,
      plan,
      investigaciones,
    }

    return { data: detalle }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error cargando reporte",
    }
  }
}

// ===================================================
// Crear / editar
// ===================================================

// Nota: los archivos se suben desde el cliente directo al bucket de Supabase
// para evitar el límite de body de Vercel en Server Actions. Acá sólo
// llegan los storage paths ya subidos.
export async function createReporte(
  input: ReporteInput,
  adjuntos: UploadedAdjunto[] = []
): Promise<Result<{ id: string }>> {
  try {
    const profile = await requireAuth()
    const supabase = await createClient()

    if (!input.tipo) return { error: "Tipo es obligatorio" }
    if (!input.fecha) return { error: "Fecha es obligatoria" }
    if (!input.descripcion?.trim()) {
      return { error: "Descripción es obligatoria" }
    }
    // Área: abre las pirámides por sector y el PI de comportamientos inseguros
    // del Árbol del Sueño (Almacén / Flota). Sin área el reporte queda fuera.
    if (!input.area) return { error: "Área es obligatoria" }

    const fields = normalizeReporteFields(input)

    const { data: inserted, error: errIns } = await supabase
      .from("reportes_seguridad")
      .insert({ ...fields, creado_por: profile.id })
      .select("id")
      .single()

    if (errIns || !inserted) {
      return { error: errIns?.message ?? "No se pudo crear el reporte" }
    }

    const reporteId = inserted.id as string

    if (adjuntos.length > 0) {
      const rows = adjuntos.map((a) => ({
        reporte_id: reporteId,
        storage_path: a.storage_path,
        mime_type: a.mime_type,
        "tamaño_bytes": a.tamano_bytes,
      }))
      const { error: errAdj } = await supabase
        .from("reporte_seguridad_adjuntos")
        .insert(rows)
      if (errAdj) {
        // Cleanup: borrar archivos y reporte
        await supabase.storage.from(BUCKET).remove(adjuntos.map((a) => a.storage_path))
        await supabase.from("reportes_seguridad").delete().eq("id", reporteId)
        return { error: `Error registrando adjuntos: ${errAdj.message}` }
      }
    }

    revalidatePath(DASHBOARD_PATH)
    return { data: { id: reporteId } }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error creando reporte",
    }
  }
}

export async function updateReporte(
  id: string,
  input: ReporteInput
): Promise<Result<{ id: string }>> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede editar reportes." }
    }
    const supabase = await createClient()

    if (!input.tipo) return { error: "Tipo es obligatorio" }
    if (!input.fecha) return { error: "Fecha es obligatoria" }
    if (!input.descripcion?.trim()) {
      return { error: "Descripción es obligatoria" }
    }
    // Área: abre las pirámides por sector y el PI de comportamientos inseguros
    // del Árbol del Sueño (Almacén / Flota). Sin área el reporte queda fuera.
    if (!input.area) return { error: "Área es obligatoria" }

    const fields = normalizeReporteFields(input)

    const { error } = await supabase
      .from("reportes_seguridad")
      .update(fields)
      .eq("id", id)

    if (error) return { error: error.message }

    revalidatePath(DASHBOARD_PATH)
    return { data: { id } }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error editando reporte",
    }
  }
}

export async function deleteReporte(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede eliminar reportes." }
    }
    const supabase = await createClient()

    const { data: adjs } = await supabase
      .from("reporte_seguridad_adjuntos")
      .select("storage_path")
      .eq("reporte_id", id)

    const paths = ((adjs ?? []) as { storage_path: string }[]).map(
      (a) => a.storage_path
    )

    const { data: planRow } = await supabase
      .from("reporte_seguridad_planes")
      .select("id, foto_path")
      .eq("reporte_id", id)
      .maybeSingle()

    if (planRow?.foto_path) paths.push(planRow.foto_path)

    if (planRow?.id) {
      const { data: evs } = await supabase
        .from("reporte_seguridad_plan_evidencias")
        .select("storage_path")
        .eq("plan_id", planRow.id)
      for (const e of (evs ?? []) as { storage_path: string }[]) {
        paths.push(e.storage_path)
      }
    }

    const { data: invs } = await supabase
      .from("reporte_seguridad_investigaciones")
      .select("storage_path")
      .eq("reporte_id", id)
    for (const i of (invs ?? []) as { storage_path: string }[]) {
      paths.push(i.storage_path)
    }

    if (paths.length > 0) {
      await supabase.storage.from(BUCKET).remove(paths)
    }

    const { error } = await supabase.from("reportes_seguridad").delete().eq("id", id)
    if (error) return { error: error.message }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error eliminando reporte",
    }
  }
}

// ===================================================
// Plan de acción (1 por reporte, sólo admin)
// ===================================================

export async function upsertReportePlan(
  reporteId: string,
  input: PlanInput
): Promise<Result<{ id: string }>> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede gestionar el plan." }
    }
    if (!input.descripcion?.trim()) {
      return { error: "La descripción es obligatoria." }
    }
    const supabase = await createClient()

    const { data: existing } = await supabase
      .from("reporte_seguridad_planes")
      .select("id, foto_path")
      .eq("reporte_id", reporteId)
      .maybeSingle()

    const nextFotoPath =
      input.foto_path === undefined ? existing?.foto_path ?? null : input.foto_path

    // Si cambió la foto, borrar la anterior del bucket.
    if (
      existing?.foto_path &&
      input.foto_path !== undefined &&
      existing.foto_path !== input.foto_path
    ) {
      await supabase.storage.from(BUCKET).remove([existing.foto_path])
    }

    if (existing) {
      const { error } = await supabase
        .from("reporte_seguridad_planes")
        .update({
          descripcion: input.descripcion.trim(),
          foto_path: nextFotoPath,
          fecha_planificada: input.fecha_planificada || null,
        })
        .eq("id", existing.id)
      if (error) return { error: error.message }
      revalidatePath(DASHBOARD_PATH)
      return { data: { id: existing.id as string } }
    }

    const { data: inserted, error } = await supabase
      .from("reporte_seguridad_planes")
      .insert({
        reporte_id: reporteId,
        descripcion: input.descripcion.trim(),
        foto_path: nextFotoPath,
        fecha_planificada: input.fecha_planificada || null,
        creado_por: profile.id,
      })
      .select("id")
      .single()

    if (error || !inserted) {
      return { error: error?.message ?? "No se pudo crear el plan." }
    }

    revalidatePath(DASHBOARD_PATH)
    return { data: { id: inserted.id as string } }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error guardando plan",
    }
  }
}

export async function marcarReportePlanCompletado(
  reporteId: string,
  completado: boolean
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede completar el plan." }
    }
    const supabase = await createClient()

    const { error } = await supabase
      .from("reporte_seguridad_planes")
      .update({ fecha_completado: completado ? new Date().toISOString() : null })
      .eq("reporte_id", reporteId)

    if (error) return { error: error.message }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error actualizando plan",
    }
  }
}

export async function deleteReportePlan(
  reporteId: string
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede borrar el plan." }
    }
    const supabase = await createClient()

    const { data: plan } = await supabase
      .from("reporte_seguridad_planes")
      .select("id, foto_path")
      .eq("reporte_id", reporteId)
      .maybeSingle()

    const paths: string[] = []
    if (plan?.foto_path) paths.push(plan.foto_path)
    if (plan?.id) {
      const { data: evs } = await supabase
        .from("reporte_seguridad_plan_evidencias")
        .select("storage_path")
        .eq("plan_id", plan.id)
      for (const e of (evs ?? []) as { storage_path: string }[]) {
        paths.push(e.storage_path)
      }
    }
    if (paths.length > 0) {
      await supabase.storage.from(BUCKET).remove(paths)
    }

    const { error } = await supabase
      .from("reporte_seguridad_planes")
      .delete()
      .eq("reporte_id", reporteId)

    if (error) return { error: error.message }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error borrando plan",
    }
  }
}

// ===================================================
// Evidencia de cierre del plan (comentario + archivos)
// ===================================================

async function getPlanId(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  reporteId: string
): Promise<string | null> {
  const { data } = await supabase
    .from("reporte_seguridad_planes")
    .select("id")
    .eq("reporte_id", reporteId)
    .maybeSingle()
  return (data?.id as string) ?? null
}

export async function setReportePlanComentarioCierre(
  reporteId: string,
  comentario: string
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede gestionar la evidencia." }
    }
    const supabase = await createClient()

    const { error } = await supabase
      .from("reporte_seguridad_planes")
      .update({ comentario_cierre: comentario.trim() || null })
      .eq("reporte_id", reporteId)

    if (error) return { error: error.message }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error guardando comentario",
    }
  }
}

export async function addReportePlanEvidencias(
  reporteId: string,
  evidencias: UploadedEvidencia[]
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede gestionar la evidencia." }
    }
    if (evidencias.length === 0) return { success: true }
    const supabase = await createClient()

    const planId = await getPlanId(supabase, reporteId)
    if (!planId) {
      return { error: "Primero creá el plan de acción." }
    }

    const rows = evidencias.map((e) => ({
      plan_id: planId,
      nombre_original: e.nombre_original,
      storage_path: e.storage_path,
      mime_type: e.mime_type,
      "tamaño_bytes": e.tamano_bytes,
      creado_por: profile.id,
    }))

    const { error } = await supabase
      .from("reporte_seguridad_plan_evidencias")
      .insert(rows)

    if (error) {
      // Cleanup: borrar los archivos recién subidos
      await supabase.storage
        .from(BUCKET)
        .remove(evidencias.map((e) => e.storage_path))
      return { error: `Error registrando evidencia: ${error.message}` }
    }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error guardando evidencia",
    }
  }
}

// ===================================================
// Investigación del accidente / incidente (PDF, sólo admin)
// ===================================================

export async function addReporteInvestigaciones(
  reporteId: string,
  documentos: UploadedInvestigacion[]
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede cargar la investigación." }
    }
    if (documentos.length === 0) return { success: true }
    const supabase = await createClient()

    const { data: rep } = await supabase
      .from("reportes_seguridad")
      .select("tipo")
      .eq("id", reporteId)
      .maybeSingle()

    if (!rep) return { error: "Reporte no encontrado." }
    if (!isAccidenteOIncidente(rep.tipo as ReporteSeguridadTipo)) {
      return {
        error: "La investigación sólo aplica a accidentes e incidentes.",
      }
    }

    const rows = documentos.map((d) => ({
      reporte_id: reporteId,
      titulo: d.titulo?.trim() || null,
      nombre_original: d.nombre_original,
      storage_path: d.storage_path,
      mime_type: d.mime_type,
      "tamaño_bytes": d.tamano_bytes,
      fecha_investigacion: d.fecha_investigacion || null,
      creado_por: profile.id,
    }))

    const { error } = await supabase
      .from("reporte_seguridad_investigaciones")
      .insert(rows)

    if (error) {
      // Cleanup: borrar los archivos recién subidos
      await supabase.storage
        .from(BUCKET)
        .remove(documentos.map((d) => d.storage_path))
      return { error: `Error registrando la investigación: ${error.message}` }
    }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Error guardando la investigación",
    }
  }
}

export async function deleteReporteInvestigacion(
  investigacionId: string
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede borrar la investigación." }
    }
    const supabase = await createClient()

    const { data: inv } = await supabase
      .from("reporte_seguridad_investigaciones")
      .select("storage_path")
      .eq("id", investigacionId)
      .maybeSingle()

    const { error } = await supabase
      .from("reporte_seguridad_investigaciones")
      .delete()
      .eq("id", investigacionId)

    if (error) return { error: error.message }

    if (inv?.storage_path) {
      await supabase.storage.from(BUCKET).remove([inv.storage_path])
    }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Error borrando la investigación",
    }
  }
}

export async function deleteReportePlanEvidencia(
  evidenciaId: string
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireAuth()
    if (profile.role !== "admin") {
      return { error: "Sólo un admin puede gestionar la evidencia." }
    }
    const supabase = await createClient()

    const { data: ev } = await supabase
      .from("reporte_seguridad_plan_evidencias")
      .select("storage_path")
      .eq("id", evidenciaId)
      .maybeSingle()

    const { error } = await supabase
      .from("reporte_seguridad_plan_evidencias")
      .delete()
      .eq("id", evidenciaId)

    if (error) return { error: error.message }

    if (ev?.storage_path) {
      await supabase.storage.from(BUCKET).remove([ev.storage_path])
    }

    revalidatePath(DASHBOARD_PATH)
    return { success: true }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Error borrando evidencia",
    }
  }
}
