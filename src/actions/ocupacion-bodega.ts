"use server"
/**
 * Consultas para el reporte de Ocupación de Bodega.
 * El cálculo está pre-agregado en `ocupacion_bodega_diaria` (lo carga el
 * cron de rechazos). Esta capa sólo lee y agrega para el dashboard.
 */
import { anioEnCurso, hoyArgentina } from "@/lib/anio"
import { traerTodas } from "@/lib/supabase/paginar"
import { createClient } from "@/lib/supabase/server"
import { requireAuth } from "@/lib/session"
import {
  CAPACIDAD_CEQ,
  OBJETIVO_CEQ,
  alcanzaObjetivo,
  cumplimientoPct,
  obPct,
} from "@/lib/ocupacion-bodega"

export interface ViajeOB {
  fecha: string
  patente: string
  ceq_total: number
  bultos_total: number
  hl_total: number
  lineas: number
  skus_distintos: number
  /** % de la bodega ocupado (sobre CAPACIDAD_CEQ), calculado en la app. */
  ob_pct: number
  /** % del objetivo de carga alcanzado (sobre OBJETIVO_CEQ). */
  cumplimiento_pct: number
}

export interface OBKpis {
  desde: string
  hasta: string
  /** CEq que entran en el camión: el 100% de ocupación. */
  capacidad: number
  /** Carga mínima esperada por viaje. */
  minimo: number
  viajes: number
  ceq_promedio: number
  ceq_total: number
  pct_meta: number              // % de viajes que alcanzan la carga mínima
  ceq_max: number
  ceq_min: number
  patente_top: string | null
  hl_total: number
  bultos_total: number
}

export interface PatenteSummary {
  patente: string
  viajes: number
  ceq_promedio: number
  ceq_total: number
  ceq_max: number
  ceq_min: number
  pct_meta: number
}

export interface DiaSummary {
  fecha: string
  viajes: number
  ceq_promedio: number
  ceq_total: number
}

export interface MesSummary {
  mes: string  // YYYY-MM
  viajes: number
  ceq_promedio: number
  ceq_total: number
  patentes_distintas: number
  pct_meta: number
}

function defaultRange(): { desde: string; hasta: string } {
  const hoy = hoyArgentina()
  return { desde: `${hoy.slice(0, 7)}-01`, hasta: hoy }
}

type FilaOB = {
  fecha: string
  patente: string
  ceq_total: number
  bultos_total: number
  hl_total: number
}

/** Viajes con carga del rango, completos (un año son ~2.500 filas: hay que paginar). */
async function filasOB(f: { desde: string; hasta: string; patente?: string }): Promise<FilaOB[]> {
  const sb = await createClient()
  return traerTodas<FilaOB>((r0, r1) => {
    let q = sb.from("ocupacion_bodega_diaria")
      .select("fecha, patente, ceq_total, bultos_total, hl_total")
      .gte("fecha", f.desde)
      .lte("fecha", f.hasta)
      .gt("ceq_total", 0)
    if (f.patente) q = q.eq("patente", f.patente)
    return q.order("fecha").order("patente").range(r0, r1)
  })
}

export async function getOBKpis(filters?: { desde?: string; hasta?: string; patente?: string }): Promise<
  { data: OBKpis } | { error: string }
> {
  try {
    await requireAuth()
    const { desde, hasta } = { ...defaultRange(), ...(filters ?? {}) }
    const rows = await filasOB({ desde, hasta, patente: filters?.patente })
    if (rows.length === 0) {
      return { data: { desde, hasta, capacidad: CAPACIDAD_CEQ, minimo: OBJETIVO_CEQ, viajes: 0, ceq_promedio: 0, ceq_total: 0, pct_meta: 0, ceq_max: 0, ceq_min: 0, patente_top: null, hl_total: 0, bultos_total: 0 } }
    }
    const ceqArr = rows.map(r => Number(r.ceq_total))
    const ceqTotal = ceqArr.reduce((a, b) => a + b, 0)
    const ceqProm = ceqTotal / ceqArr.length
    const enMeta = ceqArr.filter(x => alcanzaObjetivo(x)).length
    const max = Math.max(...ceqArr)
    const min = Math.min(...ceqArr)
    const topRow = rows.find(r => Number(r.ceq_total) === max)
    return {
      data: {
        desde, hasta, capacidad: CAPACIDAD_CEQ, minimo: OBJETIVO_CEQ,
        viajes: rows.length,
        ceq_promedio: Math.round(ceqProm * 10) / 10,
        ceq_total: Math.round(ceqTotal * 10) / 10,
        pct_meta: Math.round((enMeta / rows.length) * 1000) / 10,
        ceq_max: Math.round(max * 10) / 10,
        ceq_min: Math.round(min * 10) / 10,
        patente_top: topRow?.patente ?? null,
        hl_total: Math.round(rows.reduce((a, r) => a + Number(r.hl_total), 0) * 100) / 100,
        bultos_total: Math.round(rows.reduce((a, r) => a + Number(r.bultos_total), 0) * 10) / 10,
      },
    }
  } catch (e) { return { error: e instanceof Error ? e.message : "Error" } }
}

export async function getOBViajes(filters?: { desde?: string; hasta?: string; patente?: string; limit?: number }): Promise<
  { data: ViajeOB[] } | { error: string }
> {
  try {
    await requireAuth()
    const sb = await createClient()
    const { desde, hasta } = { ...defaultRange(), ...(filters ?? {}) }
    let q = sb.from("ocupacion_bodega_diaria")
      .select("fecha, patente, ceq_total, bultos_total, hl_total, lineas, skus_distintos")
      .gte("fecha", desde).lte("fecha", hasta)
      .order("fecha", { ascending: false })
      .order("ceq_total", { ascending: false })
      .limit(filters?.limit ?? 500)
    if (filters?.patente) q = q.eq("patente", filters.patente)
    const { data, error } = await q
    if (error) return { error: error.message }
    // El % se calcula acá: la columna generada de la base divide por el target
    // viejo y mostraba una ocupación distinta a la del resto del sistema.
    const viajes: ViajeOB[] = ((data ?? []) as Omit<ViajeOB, "ob_pct" | "cumplimiento_pct">[]).map((v) => ({
      ...v,
      ob_pct: obPct(v.ceq_total),
      cumplimiento_pct: cumplimientoPct(v.ceq_total),
    }))
    return { data: viajes }
  } catch (e) { return { error: e instanceof Error ? e.message : "Error" } }
}

export async function getOBPorPatente(filters?: { desde?: string; hasta?: string }): Promise<
  { data: PatenteSummary[] } | { error: string }
> {
  try {
    await requireAuth()
    const rows = await filasOB({ ...defaultRange(), ...(filters ?? {}) })
    const map = new Map<string, number[]>()
    for (const r of rows) {
      const arr = map.get(r.patente) ?? []
      arr.push(Number(r.ceq_total))
      map.set(r.patente, arr)
    }
    const out: PatenteSummary[] = []
    for (const [patente, ceqs] of map.entries()) {
      const total = ceqs.reduce((a, b) => a + b, 0)
      const prom = total / ceqs.length
      const enMeta = ceqs.filter(x => alcanzaObjetivo(x)).length
      out.push({
        patente,
        viajes: ceqs.length,
        ceq_total: Math.round(total * 10) / 10,
        ceq_promedio: Math.round(prom * 10) / 10,
        ceq_max: Math.round(Math.max(...ceqs) * 10) / 10,
        ceq_min: Math.round(Math.min(...ceqs) * 10) / 10,
        pct_meta: Math.round((enMeta / ceqs.length) * 1000) / 10,
      })
    }
    out.sort((a, b) => b.ceq_promedio - a.ceq_promedio)
    return { data: out }
  } catch (e) { return { error: e instanceof Error ? e.message : "Error" } }
}

export async function getOBPorDia(filters?: { desde?: string; hasta?: string; patente?: string }): Promise<
  { data: DiaSummary[] } | { error: string }
> {
  try {
    await requireAuth()
    const rows = await filasOB({ ...defaultRange(), ...(filters ?? {}) })
    const map = new Map<string, number[]>()
    for (const r of rows) {
      const arr = map.get(r.fecha) ?? []
      arr.push(Number(r.ceq_total))
      map.set(r.fecha, arr)
    }
    const out: DiaSummary[] = [...map.entries()]
      .map(([fecha, ceqs]) => ({
        fecha,
        viajes: ceqs.length,
        ceq_total: Math.round(ceqs.reduce((a, b) => a + b, 0) * 10) / 10,
        ceq_promedio: Math.round((ceqs.reduce((a, b) => a + b, 0) / ceqs.length) * 10) / 10,
      }))
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
    return { data: out }
  } catch (e) { return { error: e instanceof Error ? e.message : "Error" } }
}

export async function getOBPorMes(filters?: { anio?: number }): Promise<
  { data: MesSummary[] } | { error: string }
> {
  try {
    await requireAuth()
    const anio = filters?.anio ?? anioEnCurso()
    const rows = await filasOB({ desde: `${anio}-01-01`, hasta: `${anio}-12-31` })
    const map = new Map<string, { ceqs: number[]; patentes: Set<string> }>()
    for (const r of rows) {
      const mes = r.fecha.slice(0, 7)
      const slot = map.get(mes) ?? { ceqs: [], patentes: new Set() }
      slot.ceqs.push(Number(r.ceq_total))
      slot.patentes.add(r.patente)
      map.set(mes, slot)
    }
    const out: MesSummary[] = [...map.entries()].map(([mes, s]) => {
      const total = s.ceqs.reduce((a, b) => a + b, 0)
      const enMeta = s.ceqs.filter(x => alcanzaObjetivo(x)).length
      return {
        mes,
        viajes: s.ceqs.length,
        ceq_total: Math.round(total * 10) / 10,
        ceq_promedio: Math.round((total / s.ceqs.length) * 10) / 10,
        patentes_distintas: s.patentes.size,
        pct_meta: Math.round((enMeta / s.ceqs.length) * 1000) / 10,
      }
    }).sort((a, b) => a.mes.localeCompare(b.mes))
    return { data: out }
  } catch (e) { return { error: e instanceof Error ? e.message : "Error" } }
}

export async function getPatentesDisponibles(): Promise<{ data: string[] } | { error: string }> {
  try {
    await requireAuth()
    const sb = await createClient()
    const filas = await traerTodas<{ patente: string }>((r0, r1) =>
      sb.from("ocupacion_bodega_diaria")
        .select("patente").gt("ceq_total", 0)
        .order("patente").order("fecha")
        .range(r0, r1),
    )
    return { data: [...new Set(filas.map(r => r.patente))] }
  } catch (e) { return { error: e instanceof Error ? e.message : "Error" } }
}
