"use server"

import { revalidatePath } from "next/cache"
import * as XLSX from "xlsx"
import { createClient } from "@/lib/supabase/server"
import { requireAuth } from "@/lib/session"
import {
  getEjecucionPorRubro,
  getPresupuestoAnualPorRubro,
} from "@/actions/presupuesto-generador"
import {
  AREAS,
  AREA_LABELS,
  CATEGORIA_A_AREA,
  ESTADO_LABELS,
  MESES_CORTOS,
  RESPONSABLE_DEFAULT,
  RUBROS_VENTAS,
  RUBROS_EXTRA,
  driversOperativos,
  importesLinea,
  indiceInflacion,
  normalizarRubro,
  num,
  sumar,
  sumarMeses,
  vacio12,
  type AreaPresupuesto,
  type EstadoPaquete,
} from "@/lib/presupuesto/formulacion"
import { listInversiones } from "@/actions/presupuesto-inversiones"
import type { InversionConDetalle, Profile } from "@/types/database"

const PATH = "/presupuesto/formulacion"
/**
 * Gestores de la formulación: abren el año, asignan dueños, cargan la
 * inflación y revisan los paquetes (aprueban, observan, reabren). Son el JDL
 * (C en la RACI) y la Analista de Presupuesto, que arma el consolidado; reciben
 * el aviso cuando un dueño envía su paquete. NO se usa el rol: todos los dueños
 * son admin y podrían aprobar o tocar el paquete de otro.
 */
const GESTORES = [
  "41d38555-7a9b-454d-ae47-9afa3a7e5aa7", // Sebastian Roselli
  "b6105e20-f0eb-49a4-b03c-4fe1c896e9fe", // Estefania Martinez
]

/**
 * Inflación con la que arranca cada año al abrir la formulación: 2 % mensual
 * (Sebastián, 15/12/2026). Los gestores la pueden cambiar desde la pantalla.
 */
const INFLACION_INICIAL_PCT = Array.from({ length: 12 }, () => 2)

type Result<T> = { data: T } | { error: string }

// =============================================
// Tipos
// =============================================

export interface PaqueteFormulacion {
  id: string
  anio: number
  area: AreaPresupuesto
  responsable_id: string | null
  responsable_nombre: string | null
  estado: EstadoPaquete
  observacion: string | null
  enviado_at: string | null
  revisado_at: string | null
  revisado_por_nombre: string | null
  updated_at: string
}

export interface LineaFormulacion {
  id: string
  paquete_id: string
  tipo: "gasto" | "volumen"
  rubro: string
  detalle: string | null
  driver: string | null
  p: number[]
  q: number[]
  justificacion: string | null
  orden: number
  updated_at: string
  updated_by_nombre: string | null
}

/** Referencia del año anterior por rubro (clave normalizada). */
export interface ReferenciaRubro {
  ppto: number | null
  /** Presupuesto del año anterior mes a mes (índice 0 = enero). */
  pptoMeses: number[] | null
  real: number | null
  /** Meses cerrados que suma `real`. */
  mesesReal: number
}

export interface FormulacionData {
  anio: number
  paquetes: PaqueteFormulacion[]
  lineas: LineaFormulacion[]
  inflacionPct: number[]
  /** Rubros sugeridos por paquete (catálogo del EERR + Ventas). */
  rubrosPorArea: Record<AreaPresupuesto, string[]>
  referencia: Record<string, ReferenciaRubro>
  referenciaAviso: string | null
  perfilId: string
  esGestor: boolean
  usuarios: { id: string; nombre: string }[]
  /** Inversiones del año (módulo Inversiones): las del paquete y las sin paquete. */
  inversiones: InversionConDetalle[]
}

// =============================================
// Helpers
// =============================================

function esGestor(p: Profile): boolean {
  return GESTORES.includes(p.id)
}

function arr12(v: unknown): number[] {
  const a = Array.isArray(v) ? v : []
  return Array.from({ length: 12 }, (_, i) => num(a[i]))
}

function mensajeError(err: unknown, def: string): string {
  return err instanceof Error ? err.message : def
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = any

async function cargarPaquete(supabase: Sb, id: string) {
  const { data, error } = await supabase
    .from("presupuesto_form_paquetes")
    .select("id, anio, area, responsable_id, estado")
    .eq("id", id)
    .single()
  if (error || !data) throw new Error("No se encontró el paquete")
  return data as {
    id: string
    anio: number
    area: AreaPresupuesto
    responsable_id: string | null
    estado: EstadoPaquete
  }
}

/**
 * Quién puede tocar las líneas: el dueño mientras el paquete está en carga u
 * observado; un gestor también cuando está en revisión (para corregir antes de
 * aprobar). Aprobado no se toca: hay que reabrirlo.
 */
function puedeEditarLineas(
  perfil: Profile,
  pq: { responsable_id: string | null; estado: EstadoPaquete },
): string | null {
  if (pq.estado === "aprobado") {
    return "El paquete está aprobado: reabrilo para modificarlo"
  }
  const dueno = pq.responsable_id === perfil.id
  if (esGestor(perfil) && (pq.estado !== "enviado" || !dueno)) return null
  if (dueno && pq.estado !== "enviado") return null
  if (dueno) return "El paquete está en revisión: esperá la devolución"
  return "Sólo el dueño del paquete puede cargarlo"
}

async function notificar(
  supabase: Sb,
  userIds: string[],
  titulo: string,
  mensaje: string,
  anio: number,
) {
  const filas = [...new Set(userIds.filter(Boolean))].map((user_id) => ({
    user_id,
    tipo: "presupuesto_formulacion",
    titulo,
    mensaje,
    link: `${PATH}?anio=${anio}`,
  }))
  if (filas.length === 0) return
  try {
    await supabase.from("notificaciones").insert(filas)
  } catch {
    // El aviso no frena la operación.
  }
}

// =============================================
// Lectura
// =============================================

export async function getFormulacion(anio: number): Promise<Result<FormulacionData>> {
  try {
    const perfil = await requireAuth()
    const supabase = await createClient()

    const [paqRes, parRes, catRes, usrRes, pptoRes, ejecRes, invRes] = await Promise.all([
      supabase
        .from("presupuesto_form_paquetes")
        .select(
          "*, responsable:profiles!presupuesto_form_paquetes_responsable_id_fkey(nombre), revisor:profiles!presupuesto_form_paquetes_revisado_por_fkey(nombre)",
        )
        .eq("anio", anio),
      supabase
        .from("presupuesto_form_parametros")
        .select("inflacion_pct")
        .eq("anio", anio)
        .maybeSingle(),
      supabase
        .from("presupuesto_rubros_catalogo")
        .select("rubro, categoria")
        .eq("activo", true)
        .order("rubro"),
      supabase.from("profiles").select("id, nombre").eq("active", true).order("nombre"),
      getPresupuestoAnualPorRubro(anio - 1),
      getEjecucionPorRubro(anio - 1),
      listInversiones(anio),
    ])
    if (paqRes.error) return { error: paqRes.error.message }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const paquetes: PaqueteFormulacion[] = (paqRes.data ?? []).map((r: any) => ({
      id: r.id,
      anio: r.anio,
      area: r.area,
      responsable_id: r.responsable_id,
      responsable_nombre: r.responsable?.nombre ?? null,
      estado: r.estado,
      observacion: r.observacion,
      enviado_at: r.enviado_at,
      revisado_at: r.revisado_at,
      revisado_por_nombre: r.revisor?.nombre ?? null,
      updated_at: r.updated_at,
    }))
    paquetes.sort((a, b) => AREAS.indexOf(a.area) - AREAS.indexOf(b.area))

    let lineas: LineaFormulacion[] = []
    if (paquetes.length > 0) {
      const { data, error } = await supabase
        .from("presupuesto_form_lineas")
        .select("*, autor:profiles!presupuesto_form_lineas_updated_by_fkey(nombre)")
        .in(
          "paquete_id",
          paquetes.map((p) => p.id),
        )
        .order("orden")
        .order("created_at")
      if (error) return { error: error.message }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      lineas = (data ?? []).map((r: any) => ({
        id: r.id,
        paquete_id: r.paquete_id,
        tipo: r.tipo,
        rubro: r.rubro,
        detalle: r.detalle,
        driver: r.driver,
        p: arr12(r.p),
        q: arr12(r.q),
        justificacion: r.justificacion,
        orden: r.orden,
        updated_at: r.updated_at,
        updated_by_nombre: r.autor?.nombre ?? null,
      }))
    }

    const rubrosPorArea = Object.fromEntries(
      AREAS.map((a) => [a, [] as string[]]),
    ) as Record<AreaPresupuesto, string[]>
    for (const r of catRes.data ?? []) {
      const area = CATEGORIA_A_AREA[normalizarRubro(r.categoria ?? "")]
      if (area) rubrosPorArea[area].push(normalizarRubro(r.rubro))
    }
    rubrosPorArea.ventas.push(...RUBROS_VENTAS)
    for (const [a, extra] of Object.entries(RUBROS_EXTRA)) {
      for (const r of extra ?? []) {
        if (!rubrosPorArea[a as AreaPresupuesto].includes(r)) rubrosPorArea[a as AreaPresupuesto].push(r)
      }
    }

    // Referencia del año anterior: presupuesto anual y real de los meses cerrados.
    const referencia: Record<string, ReferenciaRubro> = {}
    const avisos: string[] = []
    if ("data" in pptoRes) {
      for (const [k, v] of Object.entries(pptoRes.data)) {
        referencia[k] = { ppto: v.total, pptoMeses: v.meses, real: null, mesesReal: 0 }
      }
    } else avisos.push(pptoRes.error)
    if ("data" in ejecRes) {
      for (const [k, v] of Object.entries(ejecRes.data)) {
        const ref = referencia[k] ?? { ppto: null, pptoMeses: null, real: null, mesesReal: 0 }
        ref.real = v.porMes.reduce((s, m) => s + m.real, 0)
        ref.mesesReal = v.porMes.length
        referencia[k] = ref
      }
    } else avisos.push(ejecRes.error)

    return {
      data: {
        anio,
        paquetes,
        lineas,
        inflacionPct: arr12(parRes.data?.inflacion_pct),
        rubrosPorArea,
        referencia,
        referenciaAviso: avisos.length ? avisos.join(" · ") : null,
        perfilId: perfil.id,
        esGestor: esGestor(perfil),
        usuarios: (usrRes.data ?? []) as { id: string; nombre: string }[],
        inversiones: "data" in invRes ? invRes.data : [],
      },
    }
  } catch (err) {
    return { error: mensajeError(err, "Error cargando la formulación") }
  }
}

// =============================================
// Alta del año y dueños
// =============================================

/** Crea los 7 paquetes del año con su dueño por defecto. */
export async function abrirFormulacion(anio: number): Promise<Result<true>> {
  try {
    const perfil = await requireAuth()
    if (!esGestor(perfil)) return { error: "No tenés permiso para abrir la formulación" }
    const supabase = await createClient()

    const { error } = await supabase.from("presupuesto_form_paquetes").upsert(
      AREAS.map((area) => ({
        anio,
        area,
        responsable_id: RESPONSABLE_DEFAULT[area],
      })),
      { onConflict: "anio,area", ignoreDuplicates: true },
    )
    if (error) return { error: error.message }

    await supabase
      .from("presupuesto_form_parametros")
      .upsert(
        { anio, inflacion_pct: INFLACION_INICIAL_PCT, updated_by: perfil.id },
        { onConflict: "anio", ignoreDuplicates: true },
      )

    await notificar(
      supabase,
      Object.values(RESPONSABLE_DEFAULT).filter((x): x is string => !!x),
      `Formulación del presupuesto ${anio}`,
      "Ya podés cargar el P × Q de tu paquete.",
      anio,
    )

    revalidatePath(PATH)
    return { data: true }
  } catch (err) {
    return { error: mensajeError(err, "Error abriendo la formulación") }
  }
}

export async function asignarResponsable(
  paqueteId: string,
  responsableId: string | null,
): Promise<Result<true>> {
  try {
    const perfil = await requireAuth()
    if (!esGestor(perfil)) return { error: "No tenés permiso para cambiar el dueño" }
    const supabase = await createClient()
    const pq = await cargarPaquete(supabase, paqueteId)

    const { error } = await supabase
      .from("presupuesto_form_paquetes")
      .update({ responsable_id: responsableId, updated_at: new Date().toISOString() })
      .eq("id", paqueteId)
    if (error) return { error: error.message }

    if (responsableId) {
      await notificar(
        supabase,
        [responsableId],
        `Sos dueño del paquete ${AREA_LABELS[pq.area]} ${pq.anio}`,
        "Cargá el P × Q de tu paquete en la formulación del presupuesto.",
        pq.anio,
      )
    }
    revalidatePath(PATH)
    return { data: true }
  } catch (err) {
    return { error: mensajeError(err, "Error asignando el dueño") }
  }
}

// =============================================
// Líneas
// =============================================

export interface LineaInput {
  id?: string
  paquete_id: string
  tipo: "gasto" | "volumen"
  rubro: string
  detalle: string | null
  driver: string | null
  p: number[]
  q: number[]
  justificacion: string | null
}

export async function guardarLinea(input: LineaInput): Promise<Result<true>> {
  try {
    const perfil = await requireAuth()
    const supabase = await createClient()
    const pq = await cargarPaquete(supabase, input.paquete_id)
    const bloqueo = puedeEditarLineas(perfil, pq)
    if (bloqueo) return { error: bloqueo }

    const rubro = normalizarRubro(input.rubro)
    if (!rubro) return { error: "Falta el rubro" }
    if (input.tipo === "volumen" && pq.area !== "ventas") {
      return { error: "El volumen lo presupuesta Ventas" }
    }

    const fila = {
      paquete_id: input.paquete_id,
      tipo: input.tipo,
      rubro,
      detalle: input.detalle?.trim() || null,
      driver: input.driver?.trim() || null,
      p: input.tipo === "volumen" ? vacio12() : arr12(input.p),
      q: arr12(input.q),
      justificacion: input.justificacion?.trim() || null,
      updated_by: perfil.id,
      updated_at: new Date().toISOString(),
    }

    const { error } = input.id
      ? await supabase.from("presupuesto_form_lineas").update(fila).eq("id", input.id)
      : await supabase.from("presupuesto_form_lineas").insert(fila)
    if (error) return { error: error.message }

    revalidatePath(PATH)
    return { data: true }
  } catch (err) {
    return { error: mensajeError(err, "Error guardando la línea") }
  }
}

export async function eliminarLinea(id: string): Promise<Result<true>> {
  try {
    const perfil = await requireAuth()
    const supabase = await createClient()
    const { data: linea } = await supabase
      .from("presupuesto_form_lineas")
      .select("paquete_id")
      .eq("id", id)
      .single()
    if (!linea) return { error: "No se encontró la línea" }
    const pq = await cargarPaquete(supabase, linea.paquete_id)
    const bloqueo = puedeEditarLineas(perfil, pq)
    if (bloqueo) return { error: bloqueo }

    const { error } = await supabase.from("presupuesto_form_lineas").delete().eq("id", id)
    if (error) return { error: error.message }
    revalidatePath(PATH)
    return { data: true }
  } catch (err) {
    return { error: mensajeError(err, "Error eliminando la línea") }
  }
}

// =============================================
// Circuito: en carga → en revisión → aprobado / observado
// =============================================

export type AccionPaquete = "enviar" | "aprobar" | "observar" | "reabrir"

export async function cambiarEstadoPaquete(
  paqueteId: string,
  accion: AccionPaquete,
  observacion?: string,
): Promise<Result<true>> {
  try {
    const perfil = await requireAuth()
    const supabase = await createClient()
    const pq = await cargarPaquete(supabase, paqueteId)
    const dueno = pq.responsable_id === perfil.id
    const gestor = esGestor(perfil)
    const ahora = new Date().toISOString()
    const area = AREA_LABELS[pq.area]

    let cambios: Record<string, unknown>
    switch (accion) {
      case "enviar":
        if (!dueno && !gestor) return { error: "Sólo el dueño puede enviarlo" }
        if (pq.estado !== "borrador" && pq.estado !== "observado") {
          return { error: "El paquete ya fue enviado" }
        }
        cambios = { estado: "enviado", enviado_at: ahora }
        break
      case "aprobar":
      case "observar":
        if (!gestor) return { error: "No tenés permiso para revisar paquetes" }
        if (dueno) return { error: "No podés revisar tu propio paquete" }
        if (pq.estado !== "enviado") return { error: "El paquete no está en revisión" }
        if (accion === "observar" && !observacion?.trim()) {
          return { error: "Escribí qué hay que corregir" }
        }
        cambios = {
          estado: accion === "aprobar" ? "aprobado" : "observado",
          observacion: accion === "observar" ? observacion!.trim() : null,
          revisado_at: ahora,
          revisado_por: perfil.id,
        }
        break
      case "reabrir":
        if (!gestor) return { error: "No tenés permiso para reabrir paquetes" }
        cambios = { estado: "borrador" }
        break
    }

    const { error } = await supabase
      .from("presupuesto_form_paquetes")
      .update({ ...cambios, updated_at: ahora })
      .eq("id", paqueteId)
    if (error) return { error: error.message }

    if (accion === "enviar") {
      await notificar(
        supabase,
        GESTORES.filter((id) => id !== perfil.id),
        `Paquete ${area} ${pq.anio} enviado a revisión`,
        `${perfil.nombre ?? "El dueño"} terminó de cargar el paquete ${area}.`,
        pq.anio,
      )
    } else if (pq.responsable_id && pq.responsable_id !== perfil.id) {
      await notificar(
        supabase,
        [pq.responsable_id],
        accion === "aprobar"
          ? `Paquete ${area} ${pq.anio} aprobado`
          : accion === "observar"
            ? `Paquete ${area} ${pq.anio} observado`
            : `Paquete ${area} ${pq.anio} reabierto`,
        accion === "observar"
          ? observacion!.trim()
          : accion === "aprobar"
            ? "Tu paquete quedó aprobado."
            : "Podés volver a modificar tu paquete.",
        pq.anio,
      )
    }

    revalidatePath(PATH)
    return { data: true }
  } catch (err) {
    return { error: mensajeError(err, "Error cambiando el estado") }
  }
}

// =============================================
// Parámetros
// =============================================

export async function guardarInflacion(
  anio: number,
  pct: number[],
): Promise<Result<true>> {
  try {
    const perfil = await requireAuth()
    if (!esGestor(perfil)) return { error: "No tenés permiso para cambiar los parámetros" }
    const supabase = await createClient()
    const { error } = await supabase.from("presupuesto_form_parametros").upsert(
      {
        anio,
        inflacion_pct: arr12(pct),
        updated_by: perfil.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "anio" },
    )
    if (error) return { error: error.message }
    revalidatePath(PATH)
    return { data: true }
  } catch (err) {
    return { error: mensajeError(err, "Error guardando la inflación") }
  }
}

// =============================================
// Exportación (mismo formato P × Q que el Excel MRP)
// =============================================

export async function exportarFormulacion(
  anio: number,
): Promise<Result<{ base64: string; nombre: string }>> {
  try {
    const res = await getFormulacion(anio)
    if ("error" in res) return res
    const { paquetes, lineas, inflacionPct } = res.data

    const wb = XLSX.utils.book_new()
    const indice = indiceInflacion(inflacionPct)
    const volumen = sumarMeses(
      lineas.filter((l) => l.tipo === "volumen").map((l) => l.q),
    )

    // Resumen por paquete
    const resumen: (string | number | null)[][] = [
      [`PRESUPUESTO ${anio} — FORMULACIÓN POR PAQUETE`],
      [],
      ["Inflación mensual %", null, null, ...inflacionPct],
      ["Índice", null, null, ...indice.map((v) => Math.round(v * 10000) / 10000)],
      ["Volumen HL", null, null, ...volumen, sumar(volumen)],
      [],
      ["Paquete", "Dueño", "Estado", ...MESES_CORTOS, "Total"],
    ]
    const totalesMes: number[][] = []
    for (const pq of paquetes) {
      const mes = sumarMeses(
        lineas.filter((l) => l.paquete_id === pq.id).map(importesLinea),
      )
      totalesMes.push(mes)
      resumen.push([
        AREA_LABELS[pq.area],
        pq.responsable_nombre ?? "",
        ESTADO_LABELS[pq.estado],
        ...mes,
        sumar(mes),
      ])
    }
    const total = sumarMeses(totalesMes)
    resumen.push(["TOTAL", null, null, ...total, sumar(total)])
    resumen.push([
      "$/HL",
      null,
      null,
      ...total.map((t, i) => (volumen[i] ? Math.round(t / volumen[i]) : null)),
      sumar(volumen) ? Math.round(sumar(total) / sumar(volumen)) : null,
    ])
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(resumen), "RESUMEN")

    // Drivers operativos: bultos, pickeo, pallets, retiros y viajes desde el volumen
    const drivers: (string | number | null)[][] = [
      [`DRIVERS OPERATIVOS ${anio} (desde el volumen de Ventas, factores reales 2026)`],
      [],
      ["Driver", "Unidad", ...MESES_CORTOS, "Total", "Cálculo"],
    ]
    for (const d of driversOperativos(lineas.filter((l) => l.tipo === "volumen"))) {
      const m = d.meses.map((v) => Math.round(v))
      drivers.push([d.label, d.unidad, ...m, sumar(m), d.nota])
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(drivers), "DRIVERS")

    // Inversiones (CAPEX) del año, por paquete: las mismas del módulo Inversiones
    const inv: (string | number | null)[][] = [
      [`INVERSIONES ${anio} POR PAQUETE`],
      [],
      ["Paquete", "Inversión", "Categoría", "Horizonte (años)", "Cantidad", "Monto estimado", "Fecha programada", "Estado", "Beneficio esperado"],
    ]
    for (const i of res.data.inversiones) {
      if (i.estado === "cancelada") continue
      inv.push([
        i.paquete_area ? AREA_LABELS[i.paquete_area as AreaPresupuesto] : "Sin paquete",
        i.titulo,
        i.categoria,
        i.horizonte_anios,
        i.cantidad,
        i.monto_estimado,
        i.fecha_programada,
        i.estado,
        i.beneficio_esperado,
      ])
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(inv), "INVERSIONES")

    // Una hoja por paquete, en formato P / Q / P×Q por línea
    for (const pq of paquetes) {
      const propias = lineas.filter((l) => l.paquete_id === pq.id)
      const aoa: (string | number | null)[][] = [
        [`${AREA_LABELS[pq.area].toUpperCase()} PXQ ${anio}`, `Dueño: ${pq.responsable_nombre ?? "—"}`, `Estado: ${ESTADO_LABELS[pq.estado]}`],
        [],
        ["Rubro", "Detalle", "Driver", "", ...MESES_CORTOS, "Total", "Justificación"],
      ]
      const rubros = [...new Set(propias.map((l) => l.rubro))]
      for (const rubro of rubros) {
        const delRubro = propias.filter((l) => l.rubro === rubro)
        const totRubro = sumarMeses(delRubro.map(importesLinea))
        aoa.push([rubro, null, null, "TOTAL RUBRO", ...totRubro, sumar(totRubro)])
        for (const l of delRubro) {
          if (l.tipo === "volumen") {
            aoa.push([null, l.detalle, l.driver ?? "HL", "HL", ...l.q, sumar(l.q), l.justificacion])
            continue
          }
          const imp = importesLinea(l)
          aoa.push([null, l.detalle, l.driver, "P", ...l.p, null, l.justificacion])
          aoa.push([null, null, null, "Q", ...l.q, sumar(l.q)])
          aoa.push([null, null, null, "P×Q", ...imp, sumar(imp)])
        }
      }
      const ws = XLSX.utils.aoa_to_sheet(aoa)
      ws["!cols"] = [{ wch: 42 }, { wch: 36 }, { wch: 14 }, { wch: 11 }]
      XLSX.utils.book_append_sheet(wb, ws, `${AREA_LABELS[pq.area].toUpperCase()} PXQ`.slice(0, 31))
    }

    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer
    return {
      data: {
        base64: buf.toString("base64"),
        nombre: `Formulacion presupuesto ${anio}.xlsx`,
      },
    }
  } catch (err) {
    return { error: mensajeError(err, "Error exportando la formulación") }
  }
}
