"use server"
/**
 * Formación del día cargada por el propio equipo al marcar la matinal (Mi
 * Panel). Escribe en `salidas_programadas`, la misma tabla de /salidas: ver
 * src/lib/salidas/formacion.ts para las reglas.
 */
import { revalidatePath } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { getMiEmpleado, requireAuth } from "@/lib/session"
import { IS_MISIONES } from "@/lib/empresa"
import { hoyAR } from "@/lib/herramientas-gestion"
import {
  armarFormacion,
  dondeFigura,
  filaVacia,
  type FilaFormacion,
  type Lugar,
  type RolFormacion,
} from "@/lib/salidas/formacion"

const COLS =
  "id, patente, chofer_empleado_id, ayudante1_empleado_id, ayudante1_texto, ayudante2_empleado_id, ayudante2_texto, notas, updated_at"

interface FilaDb {
  id: string
  patente: string
  chofer_empleado_id: string | null
  ayudante1_empleado_id: string | null
  ayudante1_texto: string | null
  ayudante2_empleado_id: string | null
  ayudante2_texto: string | null
  notas: string | null
  updated_at: string
}

export interface MiFormacionData {
  miId: string
  patentes: string[]
  companeros: { id: string; nombre: string }[]
  /** Formaciones ya cargadas hoy (todos los camiones). */
  hoy: FilaFormacion[]
  /** Dónde figuro hoy, o null si todavía no estoy en ningún camión. */
  miLugar: { patente: string; rol: RolFormacion } | null
  /** Mi última formación, para no arrancar de cero. */
  sugerencia: { patente: string; rol: RolFormacion; ayudantes: Lugar[] } | null
}

const aFila = (r: FilaDb): FilaFormacion => ({
  patente: r.patente,
  chofer: r.chofer_empleado_id,
  ayudantes: [
    { empleadoId: r.ayudante1_empleado_id, texto: r.ayudante1_texto },
    { empleadoId: r.ayudante2_empleado_id, texto: r.ayudante2_texto },
  ],
})

async function cargarBase() {
  const admin = createAdminClient()
  const [vehiculos, empleados] = await Promise.all([
    admin
      .from("catalogo_vehiculos")
      .select("dominio")
      .eq("active", true)
      .eq("sector", "distribucion")
      .eq("tipo", "camion")
      .order("dominio"),
    admin
      .from("empleados")
      .select("id, nombre")
      .eq("activo", true)
      .eq("sector", "Distribución")
      .order("nombre"),
  ])
  if (vehiculos.error) throw new Error(vehiculos.error.message)
  if (empleados.error) throw new Error(empleados.error.message)
  return {
    admin,
    patentes: (vehiculos.data ?? []).map((v) => (v.dominio as string).trim().toUpperCase()),
    companeros: (empleados.data ?? []) as { id: string; nombre: string }[],
  }
}

async function filasDelDia(admin: ReturnType<typeof createAdminClient>, fecha: string) {
  const { data, error } = await admin
    .from("salidas_programadas")
    .select(COLS)
    .eq("fecha", fecha)
    .order("patente")
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as FilaDb[]
}

export async function getMiFormacion(): Promise<{ data: MiFormacionData | null } | { error: string }> {
  if (IS_MISIONES) return { data: null }
  try {
    await requireAuth()
    const yo = await getMiEmpleado()
    if (!yo || !yo.activo || yo.sector !== "Distribución") return { data: null }

    const { admin, patentes, companeros } = await cargarBase()
    const fecha = hoyAR()
    const [filasDb, previa] = await Promise.all([
      filasDelDia(admin, fecha),
      admin
        .from("salidas_programadas")
        .select(COLS)
        .lt("fecha", fecha)
        .or(
          `chofer_empleado_id.eq.${yo.id},ayudante1_empleado_id.eq.${yo.id},ayudante2_empleado_id.eq.${yo.id}`,
        )
        .order("fecha", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])
    const hoy = filasDb.map(aFila)
    const lugar = dondeFigura(hoy, yo.id)

    let sugerencia: MiFormacionData["sugerencia"] = null
    if (previa.data) {
      const fila = aFila(previa.data as unknown as FilaDb)
      const activos = new Set(companeros.map((c) => c.id))
      if (patentes.includes(fila.patente)) {
        sugerencia = {
          patente: fila.patente,
          rol: fila.chofer === yo.id ? "chofer" : "ayudante",
          ayudantes: fila.ayudantes.filter((l) => l.texto || (l.empleadoId && activos.has(l.empleadoId))),
        }
      }
    }

    return {
      data: {
        miId: yo.id,
        patentes,
        companeros,
        hoy,
        miLugar: lugar ? { patente: lugar.fila.patente, rol: lugar.rol } : null,
        sugerencia,
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error cargando la formación" }
  }
}

export async function guardarMiFormacion(input: {
  patente: string
  rol: RolFormacion
  ayudantes: Lugar[]
  confirmado: boolean
}): Promise<{ success: true } | { confirmar: string[] } | { error: string }> {
  if (IS_MISIONES) return { error: "No disponible" }
  try {
    const profile = await requireAuth()
    const yo = await getMiEmpleado()
    if (!yo || !yo.activo || yo.sector !== "Distribución") return { error: "No se encontró tu legajo de Distribución" }
    if (input.rol !== "chofer" && input.rol !== "ayudante") return { error: "Elegí si vas de chofer o de ayudante" }

    const { admin, patentes, companeros } = await cargarBase()
    if (!patentes.includes(input.patente)) return { error: "Elegí un camión de la lista" }
    const nombres = new Map(companeros.map((c) => [c.id, c.nombre]))
    const ayudantes = input.rol === "chofer" ? input.ayudantes : []
    if (ayudantes.some((l) => l.empleadoId && !nombres.has(l.empleadoId))) {
      return { error: "Uno de los ayudantes no está en la lista de Distribución" }
    }

    const fecha = hoyAR()
    // Varios se anotan a la vez en el mismo camión: cada escritura exige que la
    // fila siga como la leímos y, si alguien la tocó en el medio, se recalcula.
    for (let intento = 0; intento < 4; intento++) {
      const filasDb = await filasDelDia(admin, fecha)
      const r = armarFormacion(
        filasDb.map(aFila),
        { yo: yo.id, rol: input.rol, patente: input.patente, ayudantes, confirmado: input.confirmado },
        (id) => nombres.get(id) ?? "Otra persona",
      )
      if (r.tipo === "error") return { error: r.error }
      if (r.tipo === "confirmar") return { confirmar: r.avisos }

      let choque = false
      for (const f of r.cambios) {
        const previa = filasDb.find((x) => x.patente === f.patente)
        const valores = {
          chofer_empleado_id: f.chofer,
          ayudante1_empleado_id: f.ayudantes[0].empleadoId,
          ayudante1_texto: f.ayudantes[0].texto,
          ayudante2_empleado_id: f.ayudantes[1].empleadoId,
          ayudante2_texto: f.ayudantes[1].texto,
          origen: "matinal",
          updated_by: profile.id,
        }
        if (!previa) {
          const { error } = await admin
            .from("salidas_programadas")
            .insert({ fecha, patente: f.patente, created_by: profile.id, ...valores })
          if (error?.code === "23505") choque = true
          else if (error) return { error: error.message }
        } else {
          const tabla = admin.from("salidas_programadas")
          const q = filaVacia(f) && !previa.notas ? tabla.delete() : tabla.update(valores)
          const { data, error } = await q
            .eq("id", previa.id)
            .eq("updated_at", previa.updated_at)
            .select("id")
          if (error) return { error: error.message }
          if ((data ?? []).length === 0) choque = true
        }
        if (choque) break
      }
      if (!choque) {
        revalidatePath("/mis-capacitaciones")
        revalidatePath("/salidas")
        return { success: true }
      }
    }
    return { error: "Se están anotando varios a la vez. Probá de nuevo en unos segundos." }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error guardando la formación" }
  }
}
