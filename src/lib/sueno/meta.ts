/**
 * Meta y gatillo de un nodo del Árbol del Sueño, para que otros tableros
 * (hoy la grilla de indicadores de reuniones) semaforicen contra el MISMO
 * target y no contra una copia que se desincroniza.
 *
 * Lee `sueno_kpi_valores` (meta/gatillo/mejor_si por kpi_key + año) con
 * fallback al `metaDefault` de la topología. Es la versión liviana de lo que
 * hace `getSuenoArbol`: una sola query (con las metas
 * heredadas del año anterior si el año no tiene las suyas), sin recalcular los valores vivos —
 * ahí está el costo, y para leer una meta no hace falta.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { ARBOL_SUENO, type MejorSi } from "./arbol-config"

export interface MetaSueno {
  meta: number | null
  gatillo: number | null
  mejorSi: MejorSi | undefined
}

interface FilaMeta {
  kpi_key: string
  anio: number
  meta: number | null
  gatillo: number | null
  mejor_si: string | null
}

/**
 * Metas de un año, por kpi_key. Un KPI que en ese año todavía no tiene meta ni
 * gatillo propios hereda los del último año que sí los tuvo: el 1° de enero el
 * árbol arranca con las metas vigentes y no con el `metaDefault` de la
 * topología (que es más viejo: en VLC/HL es 10.500 contra 15.500). Cuando se
 * carga la meta del año nuevo, manda ésa.
 *
 * Tira Error si la tabla no se puede leer (Misiones no la tiene).
 */
export async function leerMetasSueno(
  supabase: SupabaseClient,
  anio: number,
): Promise<Map<string, MetaSueno>> {
  const { data, error } = await supabase
    .from("sueno_kpi_valores")
    .select("kpi_key, anio, meta, gatillo, mejor_si")
    .lte("anio", anio)
    .order("anio", { ascending: false })
  if (error) throw new Error(error.message)
  const out = new Map<string, MetaSueno>()
  for (const r of (data ?? []) as FilaMeta[]) {
    if (out.has(r.kpi_key)) continue
    // Fila sin meta: la creó el cron o la carga mensual, no fija nada.
    if (r.meta == null && r.gatillo == null) continue
    out.set(r.kpi_key, {
      meta: r.meta,
      gatillo: r.gatillo,
      mejorSi:
        r.mejor_si === "mayor" || r.mejor_si === "menor"
          ? r.mejor_si
          : undefined,
    })
  }
  return out
}

/**
 * Crea las filas del año que falten, sin meta (se hereda al leer).
 * `sueno_kpi_refresh` sólo hace UPDATE: sin la fila, los KPIs automáticos del
 * año nuevo quedan vacíos. No toca las filas que ya existen.
 */
export async function asegurarFilasSueno(
  supabase: SupabaseClient,
  anio: number,
): Promise<string | null> {
  const { error } = await supabase.from("sueno_kpi_valores").upsert(
    ARBOL_SUENO.map((n) => ({ kpi_key: n.key, anio, mejor_si: n.mejorSi })),
    { onConflict: "kpi_key,anio", ignoreDuplicates: true },
  )
  return error?.message ?? null
}

export async function getMetaSueno(
  supabase: SupabaseClient,
  kpiKey: string,
  anio: number,
): Promise<MetaSueno> {
  const cfg = ARBOL_SUENO.find((n) => n.key === kpiKey)
  // Sin Árbol del Sueño (Misiones no tiene la tabla) el indicador queda SIN
  // meta, que es lo honesto: heredar el target de otra empresa sería peor,
  // sobre todo cuando el mismo KPI se calcula distinto en cada una.
  const sinArbol: MetaSueno = {
    meta: null,
    gatillo: null,
    mejorSi: cfg?.mejorSi,
  }
  // La topología sí sirve cuando el árbol existe pero al año le falta la fila.
  const sinFila: MetaSueno = {
    meta: cfg?.metaDefault ?? null,
    gatillo: null,
    mejorSi: cfg?.mejorSi,
  }
  try {
    const row = (await leerMetasSueno(supabase, anio)).get(kpiKey)
    if (!row) return sinFila
    return {
      // La meta cargada manda; si la fila existe pero sin meta, el default de
      // la topología evita que el indicador quede sin semáforo.
      meta: row.meta ?? sinFila.meta,
      gatillo: row.gatillo ?? null,
      mejorSi: row.mejorSi ?? cfg?.mejorSi,
    }
  } catch {
    return sinArbol
  }
}
