"use server"

import { getPool, consultarClusterClientes } from "@/lib/mercosur-dashboard"
import { getPedidosPendientes } from "@/lib/chess/pedidos-pendientes"
import { getPedidosGestion } from "@/lib/gescom/pedidos-gestion"
import {
  priorizarPorCiudad,
  PESOS_DEFAULT,
  VENTANA_DIAS,
  VENTANA_RECIENTE_DIAS,
  VENTANA_RMD_DIAS,
  type EntradaPriorizacion,
  type PesosPriorizacion,
  type CiudadPriorizada,
} from "@/lib/priorizacion/score"
import {
  topeGanadores,
  umbralFacturacionAlta,
  clasificarCluster,
  motivosDeBaja,
  bajarEscalon,
} from "./clusterizacion-tipos"
import type { ClusterId } from "./clusterizacion-tipos"
import { createClient } from "@/lib/supabase/server"
import { requireAuth } from "@/lib/session"
import { IS_MISIONES } from "@/lib/empresa"
import { hoyArg } from "@/lib/fuera-ruta/sync-chess"
import { getDiasPactados } from "@/lib/fuera-ruta/dias-pactados"

type Result<T> = { data: T } | { error: string }

const SOLO_PAMPEANA = "La priorización de entrega solo está disponible en Pampeana."

export interface PriorizacionData {
  fecha_entrega: string
  /** Ventana de comportamiento usada. */
  desde: string
  hasta: string
  ciudades: CiudadPriorizada[]
  total_clientes: number
  total_bultos: number
  total_hl: number
  total_monto: number
  /** Clientes que ya venían pospuestos de días anteriores. */
  pospuestos: number
  pesos: PesosPriorizacion
}

interface PerfilCliente {
  nombre: string | null
  localidad: string | null
  /**
   * Clúster FINAL, ya con la baja por servicio aplicada: es el que le corresponde
   * al cliente hoy. Acá no interesa de dónde bajó —eso se mira en la pantalla de
   * Clusterización 4.2—, solo en qué clúster está para priorizar la entrega.
   */
  cluster: ClusterId
  entregas: number
}

/** Resta días a un YYYY-MM-DD. */
function restarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split("-").map((s) => parseInt(s, 10))
  const dt = new Date(Date.UTC(y, m - 1, d - dias))
  return dt.toISOString().slice(0, 10)
}

/** Días mínimos de semestre en curso para clusterizar sobre él. */
const MIN_DIAS_SEMESTRE_EN_CURSO = 90

/**
 * Semestre del clúster para priorizar: el EN CURSO (el que contiene `hasta`), no el
 * último cerrado que usa por defecto Clusterización 4.2. Con el cerrado, los clientes
 * dados de alta después quedaban sin clúster y sin localidad (24/12/2026: 30 clientes
 * nuevos de jul–dic en "OTRAS"; pedido de Sebastián 22/12/2026). En los primeros
 * `MIN_DIAS_SEMESTRE_EN_CURSO` días el semestre en curso tiene muy pocos datos y se
 * vuelve al último cerrado (`undefined` = default de `consultarClusterClientes`).
 */
function semestreParaPriorizar(hasta: string): string | undefined {
  const [y, m, d] = hasta.split("-").map((s) => parseInt(s, 10))
  const mitad = m <= 6 ? 1 : 2
  const inicio = Date.UTC(y, mitad === 1 ? 0 : 6, 1)
  const dias = (Date.UTC(y, m - 1, d) - inicio) / 86_400_000
  return dias >= MIN_DIAS_SEMESTRE_EN_CURSO ? `${y}-S${mitad}` : undefined
}

/**
 * Localidad y nombre de la ÚLTIMA factura de cada cliente con pedido: respaldo del
 * maestro de clientes de Chess. La ciudad de ruteo NO puede depender de que el
 * cliente haya comprado en el semestre del clúster: un cliente nuevo o que volvió a
 * comprar quedaba sin localidad y caía en "OTRAS".
 */
async function getUltimaLocalidad(
  ids: number[],
): Promise<Map<number, { nombre: string | null; localidad: string | null }>> {
  const out = new Map<number, { nombre: string | null; localidad: string | null }>()
  if (ids.length === 0) return out
  const { rows } = await getPool().query<{
    id_cliente: number; nombre: string | null; localidad: string | null
  }>(`
    select distinct on (id_cliente) id_cliente, nombre_cliente nombre, ds_localidad localidad
    from comprobantes
    where id_cliente = any($1) and anulado = 'NO' and ds_localidad is not null
    order by id_cliente, fecha desc`, [ids])
  for (const r of rows) {
    out.set(Number(r.id_cliente), { nombre: r.nombre?.trim() || null, localidad: r.localidad })
  }
  return out
}

/**
 * Cluster + ENTREGAS REALES por cliente, desde la base de ventas (`comprobantes`).
 *
 * 🚨 El denominador de entregas NO puede salir de `serie`/`nrodoc`: están NULL en el
 * 89% de las filas. Una ENTREGA = un DÍA CON COMPRA del cliente (id_cliente + fecha).
 * Se excluyen notas de crédito y devoluciones, que no son entregas.
 */
async function getPerfilClientes(
  desde: string,
  hasta: string,
): Promise<Map<number, PerfilCliente>> {
  const pool = getPool()
  // 🚨 El clúster NO se recalcula acá con reglas propias: sale de las MISMAS reglas
  // que la pantalla de Clusterización 4.2 (`consultarClusterClientes` + los helpers
  // de `clusterizacion-tipos`). Antes esta función cortaba por mediana sobre fechas
  // fijas, así que el corte de pedidos priorizaba con ~770 "ganadores" mientras la
  // pantalla mostraba 168, y el SOP describía algo que el sistema no hacía.
  // El semestre sí difiere: acá va el EN CURSO (ver `semestreParaPriorizar`).
  const [ventas, entregas] = await Promise.all([
    consultarClusterClientes(semestreParaPriorizar(hasta)),
    pool.query<{ id_cliente: number; n: string }>(`
      select id_cliente, count(distinct fecha::date) n
      from comprobantes
      where anulado = 'NO' and id_cliente is not null
        and fecha >= $1 and fecha <= $2
        and ds_documento in ('FACTURA', 'FACTURA PRESUPUESTO')
      group by id_cliente`, [desde, hasta]),
  ])

  const { periodo, clientes } = ventas
  // Señales de servicio del MISMO período que usa la clusterización para la baja.
  const [rechazosPeriodo, rmdPeriodo, detractores] = await Promise.all([
    getRechazosPorCliente(periodo.sem_desde, periodo.sem_hasta),
    getRmdPromedio(periodo.sem_desde),
    getDetractoresNps(periodo.sem_desde, periodo.sem_hasta),
  ])

  const crece = (r: { facturacion_sem: number; facturacion_sem_prev: number }) =>
    r.facturacion_sem_prev > 0
      ? (r.facturacion_sem - r.facturacion_sem_prev) / r.facturacion_sem_prev >= 0
      : true // cliente nuevo cuenta como "crece"

  // El umbral se calcula sobre la misma población que la pantalla (los que
  // compraron en el semestre), para que el corte dé idéntico; pero se clasifica
  // a TODOS los que facturaron, así ningún pedido del día queda sin clúster.
  const conDrop = clientes.filter((r) => r.dias_sem > 0 && r.bultos_sem > 0)
  const umbral = umbralFacturacionAlta(
    conDrop.filter(crece).map((r) => r.facturacion_sem),
    topeGanadores(conDrop.length),
  )
  const entregasPorCliente = new Map(entregas.rows.map((e) => [Number(e.id_cliente), Number(e.n)]))

  const out = new Map<number, PerfilCliente>()
  for (const r of clientes) {
    if (r.facturacion_sem <= 0) continue
    const base = clasificarCluster(r.facturacion_sem >= umbral, crece(r))
    const rmd = rmdPeriodo.get(r.id_cliente)
    const motivos = motivosDeBaja({
      rechazosPeriodo: rechazosPeriodo.get(r.id_cliente)?.eventos ?? 0,
      rmdProm: rmd ? rmd.suma / rmd.n : null,
      npsDetractor: detractores.has(r.id_cliente),
    })
    out.set(r.id_cliente, {
      nombre: r.nombre,
      localidad: r.localidad,
      cluster: motivos.length > 0 ? bajarEscalon(base) : base,
      entregas: entregasPorCliente.get(r.id_cliente) ?? 0,
    })
  }
  return out
}

/**
 * Rechazos POR CAUSA DEL CLIENTE en la ventana, agregados por cliente.
 * 🚨 `rechazos` tiene UNA FILA POR ARTÍCULO. La agregación (juntar líneas por entrega,
 * motivo predominante, filtrar a los motivos por culpa) la hace la función Postgres
 * `rechazos_culpa_cliente` en UNA llamada, en vez de traer la tabla entera paginada.
 * `motivos` viene ya formateado ("SIN DINERO×3, CERRADO×1").
 */
async function getRechazosPorCliente(desde: string, hasta: string) {
  const supabase = await createClient()
  const acc = new Map<number, { eventos: number; pesados: number; motivos: string }>()
  const { data, error } = await supabase.rpc("rechazos_culpa_cliente", { desde, hasta })
  if (error || !data) return acc   // rechazo es opcional: si la RPC no está, seguimos sin él
  // La RPC devuelve un objeto { "<id>": { eventos, pesados, motivos } }.
  for (const [id, v] of Object.entries(data as Record<string, { eventos: number; pesados: number; motivos: string }>)) {
    acc.set(Number(id), { eventos: v.eventos, pesados: Number(v.pesados), motivos: v.motivos ?? "" })
  }
  return acc
}

/** RMD promedio por cliente desde `desde`, como suma/n para el consumidor. */
async function getRmdPromedio(desde: string): Promise<Map<number, { suma: number; n: number }>> {
  const supabase = await createClient()
  const rmd = new Map<number, { suma: number; n: number }>()
  // La RPC devuelve un objeto { "<cod>": { prom, n } } en un solo request. Se devuelve
  // como jsonb (no set) justamente para no chocar con el techo de 1.000 filas de PostgREST.
  const { data: rmdData } = await supabase.rpc("rmd_promedio_cliente", { desde })
  for (const [cod, v] of Object.entries((rmdData ?? {}) as Record<string, { prom: number; n: number }>)) {
    rmd.set(Number(cod), { suma: Number(v.prom) * v.n, n: v.n })
  }
  return rmd
}

/**
 * Clientes que respondieron como Detractor AL MENOS UNA VEZ en la ventana. Es el
 * mismo criterio que usa la clusterización para la baja: alcanza con una.
 */
async function getDetractoresNps(desde: string, hasta: string): Promise<Set<number>> {
  const supabase = await createClient()
  const set = new Set<number>()
  const { data } = await supabase
    .from("nps_encuestas")
    .select("cod_cliente")
    .eq("categoria", "Detractor")
    .gte("fecha_enc", desde)
    .lte("fecha_enc", `${hasta}T23:59:59`)
    .limit(5000)
  for (const r of (data ?? []) as { cod_cliente: number }[]) set.add(Number(r.cod_cliente))
  return set
}

/** RMD y NPS: banderas informativas, NO entran al score (medidos: no discriminan). */
async function getBanderas(desde: string) {
  const supabase = await createClient()
  const rmd = await getRmdPromedio(desde)
  const nps = new Map<number, string>()
  const { data: enc } = await supabase
    .from("nps_encuestas")
    .select("cod_cliente, categoria, fecha_enc")
    .order("fecha_enc", { ascending: false })
    .limit(5000)
  for (const r of (enc ?? []) as { cod_cliente: number; categoria: string }[]) {
    if (!nps.has(r.cod_cliente)) nps.set(r.cod_cliente, r.categoria)
  }
  return { rmd, nps }
}

/** Cuántas veces ya se le pospuso el pedido a cada cliente (últimos 30 días). */
async function getPospuestos(fechaEntrega: string): Promise<Map<number, number>> {
  const supabase = await createClient()
  const m = new Map<number, number>()
  const { data, error } = await supabase
    .from("entrega_cortes")
    .select("id_cliente")
    .gte("fecha_entrega", restarDias(fechaEntrega, 30))
    .lt("fecha_entrega", fechaEntrega)
  if (error || !data) return m   // si la tabla todavía no existe, seguimos sin envejecimiento
  for (const r of data as { id_cliente: number }[]) {
    m.set(r.id_cliente, (m.get(r.id_cliente) ?? 0) + 1)
  }
  return m
}

export async function getPriorizacionEntrega(
  fechaEntrega: string,
  pesos: PesosPriorizacion = PESOS_DEFAULT,
): Promise<Result<PriorizacionData>> {
  await requireAuth()
  if (IS_MISIONES) return { error: SOLO_PAMPEANA }

  // Una fecha ya entregada no se prioriza: Chess sigue devolviendo en /pedidos/
  // los pedidos facturados de días pasados, y armar un ranking con eso mostraba
  // un día viejo como si estuviera pendiente. Lo que queda de un día pasado es
  // lo que efectivamente pasó: los cortes registrados y los fuera de ruta
  // entregados, que la página muestra sin pasar por acá.
  if (fechaEntrega < hoyArg()) {
    const [a, m, d] = fechaEntrega.split("-")
    return {
      error:
        `El ${d}/${m}/${a} ya se entregó: el ranking se arma sólo con pedidos pendientes. ` +
        "Acá queda lo que efectivamente pasó ese día: los cortes registrados y los pedidos entregados fuera de ruta.",
    }
  }

  try {
    const hasta = restarDias(fechaEntrega, 1)          // el comportamiento se mide hasta ayer
    const desde = restarDias(hasta, VENTANA_DIAS)
    const desdeReciente = restarDias(hasta, VENTANA_RECIENTE_DIAS)  // bandera "rechazó hace poco"

    // Gestión (GESCOM) entra como un pedido más, SIN diferenciarse (definición del
    // usuario 2026-07-17: nada de leyendas ni marcas de canal — un pedido es un
    // pedido). Si la API no contesta, la pantalla sigue con lo de Chess.
    const [pedidosChess, pedidosGestion, perfiles, rechazos, rechazosRecientes, banderas, pospuestos] =
      await Promise.all([
        getPedidosPendientes(fechaEntrega),
        getPedidosGestion(fechaEntrega).catch(() => []),
        getPerfilClientes(desde, hasta),
        getRechazosPorCliente(desde, hasta),
        getRechazosPorCliente(desdeReciente, hasta),
        getBanderas(restarDias(hasta, VENTANA_RMD_DIAS)),
        getPospuestos(fechaEntrega),
      ])

    // Un cliente puede pedir por los dos canales el mismo día: es UN cliente en la
    // lista, con los bultos sumados, porque al camión sube todo junto.
    const pedidosPorCliente = new Map<number, {
      id_cliente: number; bultos: number; hl: number; monto: number
    }>()
    for (const p of pedidosChess) {
      pedidosPorCliente.set(p.id_cliente, {
        id_cliente: p.id_cliente, bultos: p.bultos, hl: p.hl, monto: p.monto,
      })
    }
    for (const g of pedidosGestion) {
      const prev = pedidosPorCliente.get(g.id_cliente)
      if (prev) {
        prev.bultos += g.bultos
        prev.hl += g.hl
        prev.monto += g.monto
      } else {
        pedidosPorCliente.set(g.id_cliente, {
          id_cliente: g.id_cliente, bultos: g.bultos, hl: g.hl, monto: g.monto,
        })
      }
    }
    const pedidos = [...pedidosPorCliente.values()]

    if (pedidos.length === 0) {
      return { error: `No hay pedidos pendientes con fecha de entrega ${fechaEntrega}.` }
    }

    // Localidad: 1º maestro de clientes de Chess (foto diaria del cron de fuera de
    // ruta, es la ficha VIGENTE del cliente, incluye altas que todavía no facturaron);
    // 2º última factura; 3º el perfil del clúster. Ninguna depende del semestre.
    const [maestro, ultimas] = await Promise.all([
      getDiasPactados(hoyArg()).then((r) => r.mapa).catch(() => null),
      getUltimaLocalidad(pedidos.map((p) => p.id_cliente)),
    ])

    const entradas: EntradaPriorizacion[] = pedidos.map((p) => {
      const perfil = perfiles.get(p.id_cliente)
      const ultima = ultimas.get(p.id_cliente)
      const ficha = maestro?.[String(p.id_cliente)]
      const r = rechazos.get(p.id_cliente)
      const rmd = banderas.rmd.get(p.id_cliente)
      return {
        id_cliente: p.id_cliente,
        nombre: perfil?.nombre ?? ficha?.nombre ?? ultima?.nombre ?? null,
        localidad: ficha?.localidad || ultima?.localidad || perfil?.localidad || null,
        bultos: p.bultos,
        hl: p.hl,
        monto: p.monto,
        bultos_gestion: 0,
        cluster: perfil?.cluster ?? null,
        entregas: perfil?.entregas ?? 0,
        rechazos: r?.eventos ?? 0,
        // Todos los motivos valen 1 (PESO_MOTIVO): se usa el conteo, no `pesados`,
        // que la RPC sigue calculando con sin envases ×0,5.
        rechazos_pesados: r?.eventos ?? 0,
        motivos: r?.motivos ?? "",
        rechazos_45d: rechazosRecientes.get(p.id_cliente)?.eventos ?? 0,
        veces_pospuesto: pospuestos.get(p.id_cliente) ?? 0,
        rmd_prom: rmd ? rmd.suma / rmd.n : null,
        nps_categoria: banderas.nps.get(p.id_cliente) ?? null,
      }
    })

    const ciudades = priorizarPorCiudad(entradas, pesos)

    return {
      data: {
        fecha_entrega: fechaEntrega,
        desde,
        hasta,
        ciudades,
        total_clientes: entradas.length,
        total_bultos: entradas.reduce((a, e) => a + e.bultos, 0),
        total_hl: entradas.reduce((a, e) => a + e.hl, 0),
        total_monto: entradas.reduce((a, e) => a + e.monto, 0),
        pospuestos: entradas.filter((e) => e.veces_pospuesto > 0).length,
        pesos,
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error al calcular la priorización." }
  }
}

/** Registra el corte del día: los clientes que quedaron afuera. Alimenta el envejecimiento. */
export async function registrarCorte(
  fechaEntrega: string,
  cortados: {
    id_cliente: number; nombre_cliente: string | null; localidad: string | null
    bultos: number; hl: number; monto: number; score: number; posicion: number
    comportamiento: number; cluster: string | null; veces_previas: number; motivo: string
  }[],
  /** Comentario del que hace el corte (por qué se cortó así). Se guarda en cada fila. */
  nota = "",
): Promise<Result<{ registrados: number }>> {
  const perfil = await requireAuth()
  if (IS_MISIONES) return { error: SOLO_PAMPEANA }
  // Mismo alcance que la RLS de entrega_cortes: si el código pidiera menos que
  // la policy, el corte fallaría con un error opaco de la base en vez de éste.
  if (perfil.role !== "admin" && perfil.role !== "supervisor") {
    return { error: "Solo un admin o un supervisor puede registrar el corte." }
  }
  if (cortados.length === 0) return { error: "No hay clientes cortados para registrar." }

  const supabase = await createClient()
  const comentario = nota.trim().slice(0, 2000) || null
  // 🚨 PostgREST exige claves IDÉNTICAS en un insert múltiple (PGRST102): armamos las
  // filas con exactamente las mismas columnas.
  const filas = cortados.map((c) => ({
    fecha_entrega: fechaEntrega,
    id_cliente: c.id_cliente,
    nombre_cliente: c.nombre_cliente,
    localidad: c.localidad,
    bultos: c.bultos,
    hl: c.hl,
    monto: c.monto,
    score: c.score,
    posicion: c.posicion,
    comportamiento: c.comportamiento,
    cluster: c.cluster,
    veces_previas: c.veces_previas,
    motivo: c.motivo,
    nota: comentario,
    cortado_por: perfil.email,
  }))

  const { error } = await supabase
    .from("entrega_cortes")
    .upsert(filas, { onConflict: "fecha_entrega,id_cliente" })
  if (error) return { error: `No se pudo registrar el corte: ${error.message}` }
  return { data: { registrados: filas.length } }
}

// ─────────────────────────────────────────────────────────────────────────────
// VRL — VOLUMEN REPROGRAMADO LOGÍSTICO
//
// El volumen (BULTOS y HL) de los pedidos que quedaron afuera del ruteo por falta de
// capacidad, acumulado POR MES. Es una variable DISTINTA del "Volumen Reprogramado por
// crédito" (ese mide pedidos trabados por límite de crédito y vive en Railway), pero se
// mide en la MISMA unidad para que sean comparables: bultos + HL, con
// HL = Σ cantBultos × valor_unidad_medida (HL por bulto, maestro `articulos`).
// ─────────────────────────────────────────────────────────────────────────────

export interface VrlMes {
  anio_mes: string
  pedidos_reprogramados: number
  clientes: number
  bultos: number
  hl: number
  monto: number
}

// ─────────────────────────────────────────────────────────────────────────────
// LA FOTO DEL CORTE
//
// `entrega_cortes` guarda una fila por cliente cortado con todo lo que se veía en
// pantalla al momento de cortar (score, posición, comportamiento, cluster, motivo).
// Hasta acá esa foto se escribía y no se leía nunca: el ranking se arma con los
// pedidos PENDIENTES de Chess, que para una fecha pasada ya no existen, así que
// abrir un día viejo mostraba la lista vacía. Estas dos funciones la devuelven.
// ─────────────────────────────────────────────────────────────────────────────

/** Un día con corte registrado (resumen para la lista del mes). */
export interface CorteDia {
  fecha: string
  pedidos: number
  clientes: number
  bultos: number
  hl: number
  monto: number
}

/** Un cliente que quedó abajo, tal como se lo vio el día del corte. */
export interface CorteFila {
  id_cliente: number
  nombre_cliente: string | null
  localidad: string | null
  bultos: number
  hl: number
  monto: number
  score: number
  posicion: number
  comportamiento: number
  cluster: string | null
  veces_previas: number
  motivo: string
}

/** La foto completa de un día: quiénes quedaron abajo, con qué nota y quién cortó. */
export interface CorteRegistrado {
  fecha: string
  filas: CorteFila[]
  total_clientes: number
  total_bultos: number
  total_hl: number
  total_monto: number
  /** Comentario que escribió quien cortó (es el mismo en todas las filas del día). */
  nota: string | null
  cortado_por: string | null
  registrado_en: string | null
}

/**
 * Días con corte registrado de un mes (YYYY-MM), del más reciente al más viejo.
 *
 * Sale de `v_vrl_diario` (ya agregada) en vez de traer las filas y sumar en JS:
 * un mes de cortes puede pasar las 1000 filas con que PostgREST trunca en silencio.
 */
export async function getCortesDiarios(anioMes: string): Promise<Result<CorteDia[]>> {
  await requireAuth()
  if (IS_MISIONES) return { error: SOLO_PAMPEANA }
  if (!/^\d{4}-\d{2}$/.test(anioMes)) return { error: "Mes inválido (se espera YYYY-MM)." }

  const primero = `${anioMes}-01`
  // Último día del mes sin depender de la zona horaria: día 0 del mes siguiente.
  const [y, m] = anioMes.split("-").map((s) => parseInt(s, 10))
  const ultimo = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)

  const supabase = await createClient()
  const { data, error } = await supabase
    .from("v_vrl_diario")
    .select("*")
    .gte("fecha", primero)
    .lte("fecha", ultimo)
    .order("fecha", { ascending: false })
  if (error) return { error: `No se pudieron leer los cortes del mes: ${error.message}` }

  return {
    data: (data ?? []).map((r) => ({
      fecha: String(r.fecha),
      pedidos: Number(r.pedidos_reprogramados ?? 0),
      clientes: Number(r.clientes ?? 0),
      bultos: Number(r.bultos ?? 0),
      hl: Number(r.hl ?? 0),
      monto: Number(r.monto ?? 0),
    })),
  }
}

/** La foto del corte de un día: la lista de clientes que quedaron abajo. */
export async function getCorteDelDia(fecha: string): Promise<Result<CorteRegistrado>> {
  await requireAuth()
  if (IS_MISIONES) return { error: SOLO_PAMPEANA }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { error: "Fecha inválida." }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from("entrega_cortes")
    .select(
      "id_cliente, nombre_cliente, localidad, bultos, hl, monto, score, posicion, comportamiento, cluster, veces_previas, motivo, nota, cortado_por, created_at"
    )
    .eq("fecha_entrega", fecha)
    .order("bultos", { ascending: false })
  if (error) return { error: `No se pudo leer el corte: ${error.message}` }

  const filas: CorteFila[] = (data ?? []).map((r) => ({
    id_cliente: Number(r.id_cliente),
    nombre_cliente: r.nombre_cliente ?? null,
    localidad: r.localidad ?? null,
    bultos: Number(r.bultos ?? 0),
    hl: Number(r.hl ?? 0),
    monto: Number(r.monto ?? 0),
    score: Number(r.score ?? 0),
    posicion: Number(r.posicion ?? 0),
    comportamiento: Number(r.comportamiento ?? 0),
    cluster: r.cluster ?? null,
    veces_previas: Number(r.veces_previas ?? 0),
    motivo: r.motivo ?? "",
  }))
  const primera = (data ?? [])[0]

  return {
    data: {
      fecha,
      filas,
      total_clientes: filas.length,
      total_bultos: filas.reduce((s, f) => s + f.bultos, 0),
      total_hl: filas.reduce((s, f) => s + f.hl, 0),
      total_monto: filas.reduce((s, f) => s + f.monto, 0),
      nota: primera?.nota ?? null,
      cortado_por: primera?.cortado_por ?? null,
      registrado_en: primera?.created_at ? String(primera.created_at) : null,
    },
  }
}

/** VRL acumulado por mes (default: los últimos 12 meses). */
export async function getVrlMensual(meses = 12): Promise<Result<VrlMes[]>> {
  await requireAuth()
  if (IS_MISIONES) return { error: SOLO_PAMPEANA }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from("v_vrl_mensual")
    .select("*")
    .limit(meses)
  if (error) return { error: `No se pudo leer el VRL: ${error.message}` }

  return {
    data: (data ?? []).map((r) => ({
      anio_mes: String(r.anio_mes),
      pedidos_reprogramados: Number(r.pedidos_reprogramados ?? 0),
      clientes: Number(r.clientes ?? 0),
      bultos: Number(r.bultos ?? 0),
      hl: Number(r.hl ?? 0),
      monto: Number(r.monto ?? 0),
    })),
  }
}
