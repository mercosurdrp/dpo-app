"use server"
/**
 * Valores del Árbol de KPI: Rechazo (ver `@/lib/arbol-kpi/rechazo` para la
 * topología y para qué quedó afuera y por qué).
 *
 * Cada nodo se publica con dos números, igual que el árbol corporativo:
 *   - MTH: el mes en curso.
 *   - YTD: del 1 de enero a hoy.
 *
 * Todo sale de fuentes que ya alimentan otras pantallas de la app: no se
 * inventa ningún cálculo nuevo, para que el árbol no diga algo distinto del
 * módulo del que cuelga.
 */

import { createClient } from "@/lib/supabase/server"
import { requireAuth } from "@/lib/session"
import { IS_MISIONES } from "@/lib/empresa"
import { cumplimientoPct } from "@/lib/ocupacion-bodega"
import { esRutaLimpia } from "@/lib/foxtrot/ruta-limpia"
import { getFueraRutaMensual } from "@/actions/fuera-ruta"
import { getDqi, getDqiPorTipoSku } from "@/actions/dqi"
import { ENVASE_SKU_ORDEN, nodoArbolEnvase } from "@/lib/dqi/tipo-sku"
import { resumirModulacion, type AlertaModulacion } from "@/lib/foxtrot-alertas/modulacion"

export interface NodoValor {
  mth: number | null
  ytd: number | null
}

/** Serie mensual de cada nodo, para el histórico del diálogo. */
export interface ArbolKpiSeries {
  /** "YYYY-MM" de enero al mes en curso. */
  meses: string[]
  /** key de nodo → un valor por mes (null = sin dato ese mes). */
  series: Record<string, (number | null)[]>
  /** Nodos que no tienen serie, con el motivo (se muestra en pantalla). */
  sinSerie: Record<string, string>
}

export interface ArbolKpiData {
  anio: number
  mes: number
  mesLabel: string
  /** key del nodo → valores. Un nodo sin dato no aparece o viene en null. */
  valores: Record<string, NodoValor>
}

/** Meses de historia que se piden donde la fuente devuelve "los N más nuevos". */
const MESES_HISTORIA = 120

const MESES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]

/** Hoy en hora argentina (la app corre en UTC en Vercel). */
function hoyAR(): { anio: number; mes: number; iso: string } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
  const iso = fmt.format(new Date())
  const [y, m] = iso.split("-").map(Number)
  return { anio: y, mes: m, iso }
}

function div(a: number, b: number): number | null {
  return b > 0 ? a / b : null
}

function prom(xs: number[]): number | null {
  return xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null
}

/** Paginado genérico: PostgREST corta en 1000 y el año se pasa largo. */
async function traerTodo<T>(
  hacerQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const PAGE = 1000
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await hacerQuery(from, from + PAGE - 1)
    if (error || !data || data.length === 0) break
    out.push(...data)
    if (data.length < PAGE) break
  }
  return out
}

/**
 * Carga TODO el año una sola vez y devuelve un calculador por rango de fechas.
 *
 * Es el corazón del módulo: las queries son las mismas para la tarjeta (mes y
 * año) y para la serie histórica (un punto por mes), así que se piden una vez
 * y después sólo se cambia qué fechas entran. Sin esto, el histórico costaría
 * doce veces lo mismo.
 */
async function cargarCalculadora(anioPedido?: number) {
  const real = hoyAR()
  const anio = anioPedido ?? real.anio
  const cerrado = anio < real.anio
  // Año cerrado: el "mes" es diciembre y el corte, el 31/12.
  const mes = cerrado ? 12 : real.mes
  const hoy = cerrado ? `${anio}-12-31` : real.iso
  const desdeAnio = `${anio}-01-01`
  const desdeMes = `${anio}-${String(mes).padStart(2, "0")}-01`
  const sb = await createClient()

  const enMes = (fecha: string) => fecha >= desdeMes

  // ── Ventas distribuidas (HL y bultos) ────────────────────────────────
  const ventas = await traerTodo<{ fecha: string; total_hl: number | null; total_bultos: number | null }>(
    (from, to) =>
      sb
        .from("ventas_diarias")
        .select("fecha, total_hl, total_bultos")
        .gte("fecha", desdeAnio)
        .lte("fecha", hoy)
        .order("fecha", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
  )

  // ── Rechazos (HL por motivo y pedidos afectados) ─────────────────────
  const rechazos = await traerTodo<{
    fecha_venta: string
    hl_rechazados: number | null
    id_rechazo: number | null
    ds_rechazo: string | null
    id_cliente: number | null
  }>((from, to) =>
    sb
      .from("rechazos")
      .select("fecha_venta, hl_rechazados, id_rechazo, ds_rechazo, id_cliente")
      .gte("fecha_venta", desdeAnio)
      .lte("fecha_venta", hoy)
      .order("fecha_venta", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  )

  // ── Modulación del rechazo (bot de alertas de Foxtrot) ───────────────
  // Mismas definiciones que la Matinal (`lib/foxtrot-alertas/modulacion`).
  // El día en curso NO entra: el vendedor contesta una hora después del aviso
  // y la re-entrega se resuelve con la ruta, así que hoy siempre daría bajo.
  const alertas = await traerTodo<AlertaModulacion & { id: string }>((from, to) =>
    sb
      .from("foxtrot_alertas_rechazo")
      .select("id, fecha, outcome, seguimiento_resultado")
      .gte("fecha", desdeAnio)
      .lte("fecha", hoy)
      .lt("fecha", real.iso)
      .order("fecha", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  )

  // ── Ocupación de bodega (CEq y HL cargados) ──────────────────────────
  const ob = await traerTodo<{ fecha: string; ceq_total: number | null; hl_total: number | null }>(
    (from, to) =>
      sb
        .from("ocupacion_bodega_diaria")
        .select("fecha, ceq_total, hl_total")
        .gte("fecha", desdeAnio)
        .lte("fecha", hoy)
        .gt("ceq_total", 0)
        .order("fecha", { ascending: true })
        .order("patente", { ascending: true })
        .range(from, to),
  )

  // ── Km recorridos: odómetro del checklist (retorno − liberación) ─────
  // 🚨 NO se usa `raw_data.fx_driven_m`: llega inconsistente desde el CSV de
  // ROUTE_ANALYTICS y por eso la operación dio de baja "Km recorridos" de la
  // matinal el 21/07/2026. El odómetro es la misma fuente que ya alimenta el
  // indicador de km del tablero de reuniones.
  const KM_MAX_DIA = 2000
  const checklists = await traerTodo<{
    fecha: string
    dominio: string
    tipo: string
    odometro: number | null
  }>((from, to) =>
    sb
      .from("checklist_vehiculos")
      .select("fecha, dominio, tipo, odometro")
      .gte("fecha", desdeAnio)
      .lte("fecha", hoy)
      .not("odometro", "is", null)
      .order("fecha", { ascending: true })
      .range(from, to),
  )

  /** Km por camión-día: retorno − liberación, descartando saltos absurdos. */
  function kmDelPeriodo(incluye: (fecha: string) => boolean): number {
    const porDia = new Map<string, { lib: number[]; ret: number[] }>()
    for (const c of checklists) {
      if (!incluye(c.fecha)) continue
      const odo = Number(c.odometro ?? 0)
      if (!Number.isFinite(odo) || odo <= 0) continue
      const clave = `${c.fecha}|${(c.dominio || "").trim().toUpperCase()}`
      const acc = porDia.get(clave) ?? { lib: [], ret: [] }
      if (c.tipo === "liberacion") acc.lib.push(odo)
      else if (c.tipo === "retorno") acc.ret.push(odo)
      porDia.set(clave, acc)
    }
    let total = 0
    for (const { lib, ret } of porDia.values()) {
      if (lib.length === 0 || ret.length === 0) continue
      const km = Math.max(...ret) - Math.min(...lib)
      if (km > 0 && km <= KM_MAX_DIA) total += km
    }
    return total
  }

  // ── Foxtrot: una sola query con raw_data PROYECTADO ──────────────────
  // 🚨 Traer raw_data entero mata la consulta (son documentos grandes): se
  // piden sólo las claves necesarias con ->>, que llegan como texto.
  const foxRaw = await traerTodo<Record<string, unknown>>((from, to) =>
    sb
      .from("foxtrot_routes")
      .select(
        "fecha, driver_name, tiempo_ruta_minutos, total_deliveries, deliveries_successful, driver_click_score, adherencia_secuencia, is_finalized, " +
          "ini:raw_data->>started_timestamp, fin:raw_data->>finalized_timestamp, " +
          "visited:raw_data->>tml_visited_customers, plan_sec:raw_data->>fx_planned_journey_sec, " +
          "seq:raw_data->>fx_seq_enabled",
      )
      .gte("fecha", desdeAnio)
      .lte("fecha", hoy)
      .order("fecha", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>,
  )

  type Ruta = {
    fecha: string
    minutos: number | null
    click: number | null
    adherencia: number | null
    visited: number | null
    planSec: number | null
    limpia: boolean
    finalizada: boolean
    /** Resecuenciado en tiempo real activo: sin esto la adherencia no aplica. */
    seqActivo: boolean
  }
  const num = (v: unknown): number | null => {
    if (v == null || v === "") return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  // 🚨 Mismos criterios que la matinal (`lib/foxtrot/auto-indicadores-pampeana`):
  // se descartan las rutas sin chofer asignado, que son plantillas sin operar.
  // Si el árbol promediara distinto que el tablero de reuniones, el mismo
  // indicador mostraría dos números y ninguno sería defendible.
  const rutas: Ruta[] = foxRaw
    .filter((r) => String(r.driver_name ?? "").trim() !== "")
    .map((r) => ({
      fecha: String(r.fecha),
      minutos: num(r.tiempo_ruta_minutos),
      click: num(r.driver_click_score),
      adherencia: num(r.adherencia_secuencia),
      visited: num(r.visited) ?? num(r.deliveries_successful) ?? num(r.total_deliveries),
      planSec: num(r.plan_sec),
      limpia: esRutaLimpia(
        r.ini == null ? null : String(r.ini),
        r.fin == null ? null : String(r.fin),
      ),
      finalizada: r.is_finalized === true || r.is_finalized === "true",
      seqActivo: r.seq === true || r.seq === "true",
    }))

  // ── Cálculo de un período cualquiera ─────────────────────────────────
  // Recibe qué fechas entran, así el mismo cuerpo sirve para el mes, para el
  // año y para cada mes de la serie histórica, sin repetir una sola query.
  function calcular(incluye: (fecha: string) => boolean): Record<string, number | null> {
    const v = ventas.filter((r) => incluye(r.fecha))
    const rech = rechazos.filter((r) => incluye(r.fecha_venta))
    const o = ob.filter((r) => incluye(r.fecha))
    const rt = rutas.filter((r) => incluye(r.fecha))
    const rtLimpias = rt.filter((r) => r.limpia)

    const hlDistribuido = v.reduce((a, r) => a + Number(r.total_hl ?? 0), 0)
    const hlRechazado = rech.reduce((a, r) => a + Number(r.hl_rechazados ?? 0), 0)
    const hlCargado = o.reduce((a, r) => a + Number(r.hl_total ?? 0), 0)
    const ceqCargado = o.reduce((a, r) => a + Number(r.ceq_total ?? 0), 0)

    // Pedidos = cliente × fecha distintos (mismo criterio que el Árbol del
    // Sueño para Sin Dinero / Cerrado). Los pedidos totales salen de las
    // ventas por cliente, que hoy no están en ventas_diarias: se usa como
    // denominador la cantidad de clientes visitados por las rutas.
    const pedidosVisitados = rtLimpias.reduce((a, r) => a + (r.visited ?? 0), 0)
    const claveRech = (r: { fecha_venta: string; id_cliente: number | null }) =>
      `${r.fecha_venta}|${r.id_cliente ?? "s/c"}`
    const pedidosConRechazo = new Set(rech.map(claveRech)).size

    const pctMotivo = (test: (ds: string, id: number | null) => boolean): number | null => {
      const n = new Set(
        rech.filter((r) => test((r.ds_rechazo ?? "").toUpperCase(), r.id_rechazo)).map(claveRech),
      ).size
      const d = div(n, pedidosVisitados)
      return d == null ? null : d * 100
    }

    const kmRecorridos = kmDelPeriodo(incluye)
    const visitados = rtLimpias.reduce((a, r) => a + (r.visited ?? 0), 0)

    const dispersionTiempo = (() => {
      const conPlan = rtLimpias.filter(
        (r) => r.finalizada && (r.planSec ?? 0) > 0 && (r.minutos ?? 0) > 0,
      )
      const real = conPlan.reduce((a, r) => a + (r.minutos ?? 0) * 60, 0)
      const plan = conPlan.reduce((a, r) => a + (r.planSec ?? 0), 0)
      const d = div(real - plan, plan)
      return d == null ? null : d * 100
    })()

    const rechazoPct = div(hlRechazado, hlDistribuido)
    const modulacion = resumirModulacion(alertas.filter((a) => incluye(a.fecha)))

    return {
      rechazo: rechazoPct == null ? null : rechazoPct * 100,
      vol_entregado_pdv: hlDistribuido > 0 ? hlDistribuido : null,
      vol_cargado_camion: hlCargado > 0 ? hlCargado : null,
      rechazo_pedidos: (() => {
        const d = div(pedidosConRechazo, pedidosVisitados)
        return d == null ? null : d * 100
      })(),
      tmr: prom(
        rtLimpias
          .filter((r) => r.finalizada)
          .map((r) => r.minutos)
          .filter((m): m is number => m != null && m > 0)
          .map((m) => m / 60),
      ),
      ob: o.length > 0 ? cumplimientoPct(ceqCargado / o.length) : null,
      pdv_camion: prom(rtLimpias.map((r) => r.visited).filter((n): n is number => n != null && n > 0)),
      // Sólo rutas FINALIZADAS: una ruta sin cerrar trae el score a medio hacer.
      click_score: prom(
        rt.filter((r) => r.finalizada).map((r) => r.click).filter((n): n is number => n != null),
      ),
      // Sólo donde el resecuenciado está ACTIVO: con `fx_seq_enabled = false`
      // Foxtrot devuelve 0, y ese 0 es "no aplica", no "adherencia nula".
      adherencia_secuencia: prom(
        rt
          .filter((r) => r.finalizada && r.seqActivo)
          .map((r) => r.adherencia)
          .filter((n): n is number => n != null),
      ),
      dispersion_tiempo: dispersionTiempo,
      cajas_km: div(ceqCargado, kmRecorridos),
      drop_size: div(hlDistribuido, visitados),
      rech_sin_dinero: pctMotivo((ds, id) => id === 6 || ds.includes("SIN DINERO")),
      rech_cerrado: pctMotivo((ds, id) => id === 1 || ds.includes("CERRADO")),
      // "No pedido" del árbol de Tucumán no existe en nuestro catálogo: se
      // reemplaza por los motivos que de verdad pesan acá, priorizando los
      // que la operación puede cambiar (lo que pide la auditoría).
      rech_producto_no_apto: pctMotivo((ds) => ds.includes("PRODUCTO NO APTO")),
      rech_sin_envases: pctMotivo((ds) => ds.includes("SIN ENVASES")),
      // El catálogo trae la variante con y sin tilde: se matchean las dos.
      rech_error_distribucion: pctMotivo((ds) => ds.startsWith("ERROR DE DISTRIBUCI")),
      // null antes del 05/10/2026 (sin bot) y en meses sin rechazos.
      modulacion: modulacion.pct_modulacion,
      exito_modulacion: modulacion.pct_exito,
    }
  }

  return { anio, mes, hoy, enMes, calcular }
}

export async function getArbolKpiRechazo(
  anioPedido?: number,
): Promise<
  { data: ArbolKpiData } | { error: string }
> {
  try {
    await requireAuth()
    if (IS_MISIONES) {
      return { error: "El árbol de KPI por ahora sólo está armado para Pampeana." }
    }

    const { anio, mes, enMes, calcular } = await cargarCalculadora(anioPedido)
    const mth = calcular(enMes)
    const ytd = calcular(() => true)

    // ── Fuera de ruta: ya tiene su propia action mensual ─────────────────
    try {
      const fr = await getFueraRutaMensual(MESES_HISTORIA)
      if ("data" in fr) {
        const claveMes = `${anio}-${String(mes).padStart(2, "0")}`
        const delAnio = fr.data.filter((m) => m.anio_mes.startsWith(String(anio)))
        const hlFrMes = fr.data.find((m) => m.anio_mes === claveMes)?.hl ?? null
        const hlFrAnio = delAnio.reduce((a, m) => a + Number(m.hl ?? 0), 0)
        // Se expresa como % del volumen distribuido, para que sea comparable.
        mth.fuera_ruta =
          hlFrMes != null && mth.vol_entregado_pdv
            ? (hlFrMes / mth.vol_entregado_pdv) * 100
            : null
        ytd.fuera_ruta = ytd.vol_entregado_pdv
          ? (hlFrAnio / ytd.vol_entregado_pdv) * 100
          : null
      }
    } catch {
      mth.fuera_ruta = null
      ytd.fuera_ruta = null
    }

    // ── DQI: viene del tablero del depósito, un fetch por mes ────────────
    // Se pide sólo el mes en curso: el YTD exigiría 12 llamadas al tablero y
    // la evolución mensual ya se ve en /indicadores/dqi.
    // La apertura por envase (hijos del DQI) se pide en paralelo: mismo
    // tablero, otro endpoint; no suma latencia.
    const [dqiRes, tipoSkuRes] = await Promise.allSettled([
      getDqi(anio, mes),
      getDqiPorTipoSku(anio, mes),
    ])
    mth.dqi = null
    if (dqiRes.status === "fulfilled" && "data" in dqiRes.value) {
      mth.dqi = dqiRes.value.data.dqi.mes ?? null
    }
    ytd.dqi = null
    for (const envase of ENVASE_SKU_ORDEN) {
      const k = nodoArbolEnvase(envase)
      mth[k] = null
      ytd[k] = null
    }
    if (tipoSkuRes.status === "fulfilled" && "data" in tipoSkuRes.value) {
      for (const g of tipoSkuRes.value.data.envases) {
        mth[nodoArbolEnvase(g.envase)] = g.ppm
      }
      // Un envase que no tuvo roturas en el mes vale 0, no "sin dato".
      for (const envase of ENVASE_SKU_ORDEN) {
        const k = nodoArbolEnvase(envase)
        if (mth[k] == null) mth[k] = 0
      }
    }

    const valores: Record<string, NodoValor> = {}
    for (const key of new Set([...Object.keys(mth), ...Object.keys(ytd)])) {
      valores[key] = { mth: mth[key] ?? null, ytd: ytd[key] ?? null }
    }

    return {
      data: {
        anio,
        mes,
        mesLabel: MESES[mes - 1],
        valores,
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

/**
 * Serie mensual de cada nodo, de enero al mes en curso. Reusa exactamente el
 * mismo cálculo que la tarjeta: el último punto de cada serie tiene que dar
 * igual que el valor del mes, o el histórico contradice a lo que se ve.
 */
export async function getArbolKpiRechazoSeries(
  anioPedido?: number,
): Promise<
  { data: ArbolKpiSeries } | { error: string }
> {
  try {
    await requireAuth()
    if (IS_MISIONES) {
      return { error: "El árbol de KPI por ahora sólo está armado para Pampeana." }
    }

    const { anio, mes, calcular } = await cargarCalculadora(anioPedido)

    const meses: string[] = []
    for (let m = 1; m <= mes; m++) meses.push(`${anio}-${String(m).padStart(2, "0")}`)

    const series: Record<string, (number | null)[]> = {}
    for (const clave of meses) {
      const valores = calcular((fecha) => fecha.startsWith(clave))
      for (const [key, valor] of Object.entries(valores)) {
        ;(series[key] ??= []).push(valor)
      }
    }

    const sinSerie: Record<string, string> = {}

    // ── Fuera de ruta: como % del volumen distribuido de cada mes ────────
    try {
      const fr = await getFueraRutaMensual(MESES_HISTORIA)
      if ("data" in fr) {
        const hlPorMes = series.vol_entregado_pdv ?? []
        series.fuera_ruta = meses.map((clave, i) => {
          const hlFr = fr.data.find((m) => m.anio_mes === clave)?.hl ?? null
          const hlMes = hlPorMes[i]
          if (hlFr == null || !hlMes) return null
          return (hlFr / hlMes) * 100
        })
      }
    } catch {
      sinSerie.fuera_ruta = "No se pudo leer la serie mensual de fuera de ruta."
    }

    // El DQI se calcula en el tablero del depósito con un fetch por mes.
    sinSerie.dqi =
      "El DQI lo calcula el tablero del depósito mes a mes; la evolución está en /indicadores/dqi."
    for (const envase of ENVASE_SKU_ORDEN) {
      sinSerie[nodoArbolEnvase(envase)] =
        "La apertura por envase se arma con el detalle por SKU del mes en curso; abajo está el desglose por calibre y SKU."
    }

    return { data: { meses, series, sinSerie } }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}
