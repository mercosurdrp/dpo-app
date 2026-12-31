"use server"

import { createClient } from "@/lib/supabase/server"
import { requireAuth } from "@/lib/session"
import {
  bloqueaEgreso,
  getBloqueosCriticos,
  mensajeBloqueo,
} from "@/lib/vehiculos/bloqueo-critico"
import type {
  RegistroVehiculo,
  TipoRegistroVehiculo,
  CatalogoChofer,
  CatalogoVehiculo,
  TmlSemanal,
  TmlMensual,
  TmlMesComparado,
  TmlMatinalKpis,
} from "@/types/database"

import {
  TML_META_MINUTOS,
  calcTml,
  contarTripulacion,
  franjaPorHoraSalida,
} from "@/lib/tml/calculo"
import { calcTmlMatinal, normalizaNombre, horaARDeIso } from "@/lib/tml/matinal"
import { validarLectura } from "@/lib/vehiculos/validar-lectura"
import { fetchLecturas, kmActualPorDominio, addDays } from "@/lib/vehiculos/lecturas"

const MES_LABELS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]

/**
 * El odómetro del egreso entraba SIN NINGÚN CONTROL: es la única de las cuatro
 * fuentes de lectura que no pasaba por `validarLectura`, y es justo por donde
 * entraron los tipeos que después hubo que corregir a mano — 522.371 en el
 * AE591EI (25/08), 171.289 en el AC165AJ (14/09), 145.237 en el AF399KY (18/09).
 * Como el km actual de una unidad es la lectura MÁS ALTA, uno solo de esos
 * números arrastra todo: traba el checklist siguiente, adelanta el service y
 * pinta las cubiertas en rojo.
 */
async function validarOdometroRegistro(
  dominio: string,
  fecha: string,
  odometro: number | null | undefined
): Promise<string | null> {
  if (!odometro) return null
  const dom = dominio.trim().toUpperCase()
  const lecturas = await fetchLecturas({
    dominio: dom,
    fechaDesde: addDays(fecha, -120),
    fechaHasta: fecha,
  })
  const previa = kmActualPorDominio(lecturas).get(dom) ?? null
  // Sólo se frena el número inflado: ver `permitirRetroceso` en validarLectura.
  return validarLectura({ valor: odometro, previa, fecha, permitirRetroceso: true })
}

// ==================== CREAR REGISTRO ====================

interface CreateRegistroInput {
  tipo: TipoRegistroVehiculo
  fecha: string
  dominio: string
  chofer: string
  ayudante1?: string
  ayudante2?: string
  odometro?: number
  hora: string // "HH:MM"
  horaEntrada?: number // 6 o 7 (default 7)
  observaciones?: string
}

export async function createRegistroVehiculo(
  input: CreateRegistroInput
): Promise<{ data: RegistroVehiculo } | { error: string }> {
  try {
    const profile = await requireAuth()
    const supabase = await createClient()

    const errorLectura = await validarOdometroRegistro(
      input.dominio,
      input.fecha,
      input.odometro
    )
    if (errorLectura) return { error: errorLectura }

    // 🚨 Camión con un crítico del checklist sin resolver: no sale.
    if (input.tipo === "egreso") {
      const dom = input.dominio.trim().toUpperCase()
      const bloqueo = (await getBloqueosCriticos(dom)).get(dom)
      const items = bloqueo ? bloqueaEgreso(bloqueo, input.fecha, input.hora) : []
      if (items.length > 0) return { error: mensajeBloqueo(dom, items) }
    }

    const horaEntrada = input.horaEntrada ?? franjaPorHoraSalida(input.hora)
    const tml = input.tipo === "egreso" ? calcTml(input.hora, horaEntrada) : null

    // Calculate week number
    const date = new Date(input.fecha + "T12:00:00")
    const startOfYear = new Date(date.getFullYear(), 0, 1)
    const diff = date.getTime() - startOfYear.getTime()
    const semana = Math.ceil((diff / 86400000 + startOfYear.getDay() + 1) / 7)

    const { data, error } = await supabase
      .from("registros_vehiculos")
      .insert({
        tipo: input.tipo,
        fecha: input.fecha,
        dominio: input.dominio.trim().toUpperCase(),
        chofer: input.chofer.trim().toUpperCase(),
        ayudante1: input.ayudante1?.trim().toUpperCase() || null,
        ayudante2: input.ayudante2?.trim().toUpperCase() || null,
        odometro: input.odometro || null,
        hora: input.hora + ":00",
        semana,
        hora_entrada: horaEntrada,
        tml_minutos: tml,
        observaciones: input.observaciones?.trim() || null,
        created_by: profile.id,
      })
      .select()
      .single()

    if (error) return { error: error.message }
    return { data: data as RegistroVehiculo }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== LISTAR REGISTROS ====================

interface RegistrosFilter {
  tipo?: TipoRegistroVehiculo
  fechaDesde?: string
  fechaHasta?: string
  dominio?: string
  chofer?: string
  semana?: number
  limit?: number
}

export async function getRegistrosVehiculos(
  filters?: RegistrosFilter
): Promise<{ data: RegistroVehiculo[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()

    let query = supabase
      .from("registros_vehiculos")
      .select("*")
      .order("fecha", { ascending: false })
      .order("hora", { ascending: false })

    if (filters?.tipo) query = query.eq("tipo", filters.tipo)
    if (filters?.fechaDesde) query = query.gte("fecha", filters.fechaDesde)
    if (filters?.fechaHasta) query = query.lte("fecha", filters.fechaHasta)
    if (filters?.dominio) query = query.eq("dominio", filters.dominio)
    if (filters?.chofer) query = query.eq("chofer", filters.chofer)
    if (filters?.semana) query = query.eq("semana", filters.semana)
    if (filters?.limit) query = query.limit(filters.limit)

    const { data, error } = await query
    if (error) return { error: error.message }
    return { data: (data || []) as RegistroVehiculo[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== UPDATE REGISTRO ====================

interface UpdateRegistroInput {
  id: string
  hora?: string // "HH:MM"
  dominio?: string
  chofer?: string
  ayudante1?: string | null
  ayudante2?: string | null
  odometro?: number | null
  horaEntrada?: number
  observaciones?: string | null
}

export async function updateRegistroVehiculo(
  input: UpdateRegistroInput
): Promise<{ data: RegistroVehiculo } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()

    // Corregir un egreso pasa por el mismo control. El dominio y la fecha pueden
    // no venir en el patch: salen del registro guardado.
    if (input.odometro) {
      const { data: actual } = await supabase
        .from("registros_vehiculos")
        .select("dominio, fecha, odometro")
        .eq("id", input.id)
        .maybeSingle()
      if (actual && Number(actual.odometro ?? 0) !== input.odometro) {
        const errorLectura = await validarOdometroRegistro(
          input.dominio ?? (actual.dominio as string),
          actual.fecha as string,
          input.odometro
        )
        if (errorLectura) return { error: errorLectura }
      }
    }

    const updates: Record<string, unknown> = {}

    if (input.dominio !== undefined) updates.dominio = input.dominio.trim().toUpperCase()
    if (input.chofer !== undefined) updates.chofer = input.chofer.trim().toUpperCase()
    if (input.ayudante1 !== undefined) updates.ayudante1 = input.ayudante1?.trim().toUpperCase() || null
    if (input.ayudante2 !== undefined) updates.ayudante2 = input.ayudante2?.trim().toUpperCase() || null
    if (input.odometro !== undefined) updates.odometro = input.odometro
    if (input.observaciones !== undefined) updates.observaciones = input.observaciones?.trim() || null

    if (input.hora !== undefined) {
      updates.hora = input.hora + ":00"
      // Sin horaEntrada explícita se deriva de la hora de salida. Antes caía a 7
      // fijo, así que editar la hora de un registro del turno 06:00 lo movía en
      // silencio al turno 07:00 y le sumaba 60 min de TML.
      const horaEntrada = input.horaEntrada ?? franjaPorHoraSalida(input.hora)
      updates.tml_minutos = calcTml(input.hora, horaEntrada)
      updates.hora_entrada = horaEntrada
    } else if (input.horaEntrada !== undefined) {
      // Need to recalc TML with existing hora — fetch current record
      const { data: current } = await supabase
        .from("registros_vehiculos")
        .select("hora")
        .eq("id", input.id)
        .single()
      if (current) {
        updates.hora_entrada = input.horaEntrada
        updates.tml_minutos = calcTml(current.hora.slice(0, 5), input.horaEntrada)
      }
    }

    const { data, error } = await supabase
      .from("registros_vehiculos")
      .update(updates)
      .eq("id", input.id)
      .select()
      .single()

    if (error) return { error: error.message }
    return { data: data as RegistroVehiculo }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== DELETE REGISTRO ====================

export async function deleteRegistroVehiculo(
  id: string
): Promise<{ success: boolean } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { error } = await supabase
      .from("registros_vehiculos")
      .delete()
      .eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== KPIs TML ====================

/**
 * Serie paralela "TML desde matinal" (en evaluación H2): para cada egreso busca
 * el check-in del chofer a la Reunión Pre-Ruta ese día y mide check-in → salida.
 * Cruce chofer (texto libre del egreso) → legajo vía `empleados.nombre` y los
 * alias de `mapeo_empleado_chofer`. Todo en lectura; si algo falla la serie
 * simplemente no se muestra (no puede romper el indicador oficial).
 */
async function calcularTmlMatinalPorEgreso(
  supabase: Awaited<ReturnType<typeof createClient>>,
  registros: RegistroVehiculo[],
): Promise<Map<string, { minutos: number; checkin: string }>> {
  const porEgreso = new Map<string, { minutos: number; checkin: string }>()
  if (registros.length === 0) return porEgreso

  // `registros` viene ordenado por fecha asc
  const fechaMin = registros[0].fecha
  const fechaMax = registros[registros.length - 1].fecha

  const [empRes, mapeoRes] = await Promise.all([
    supabase.from("empleados").select("id,legajo,nombre"),
    supabase.from("mapeo_empleado_chofer").select("empleado_id,nombre_chofer"),
  ])
  if (empRes.error || mapeoRes.error) return porEgreso

  const empleados = (empRes.data || []) as Array<{ id: string; legajo: number; nombre: string }>
  const mapeos = (mapeoRes.data || []) as Array<{ empleado_id: string; nombre_chofer: string }>

  const legajoByEmpleadoId = new Map<string, number>()
  const legajoByNombre = new Map<string, number>()
  for (const e of empleados) {
    legajoByEmpleadoId.set(e.id, e.legajo)
    legajoByNombre.set(normalizaNombre(e.nombre), e.legajo)
  }
  for (const m of mapeos) {
    const legajo = legajoByEmpleadoId.get(m.empleado_id)
    if (legajo != null) legajoByNombre.set(normalizaNombre(m.nombre_chofer), legajo)
  }

  // reunion_preruta paginado: una fila por persona/día, Supabase corta en 1000
  const checkinByLegajoFecha = new Map<string, string>()
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("reunion_preruta")
      .select("legajo,fecha,hora_checkin")
      .gte("fecha", fechaMin)
      .lte("fecha", fechaMax)
      .order("fecha", { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) return porEgreso
    const rows = (data || []) as Array<{ legajo: number; fecha: string; hora_checkin: string }>
    for (const r of rows) {
      if (r.hora_checkin) checkinByLegajoFecha.set(`${r.legajo}|${r.fecha}`, r.hora_checkin)
    }
    if (rows.length < PAGE) break
  }
  if (checkinByLegajoFecha.size === 0) return porEgreso

  for (const r of registros) {
    const legajo = legajoByNombre.get(normalizaNombre(r.chofer))
    if (legajo == null) continue
    const checkin = checkinByLegajoFecha.get(`${legajo}|${r.fecha}`)
    if (!checkin) continue
    const tml = calcTmlMatinal(r.hora, checkin)
    const checkinHHMM = horaARDeIso(checkin)
    if (tml != null && checkinHHMM != null) {
      porEgreso.set(r.id, { minutos: tml, checkin: checkinHHMM })
    }
  }
  return porEgreso
}

/**
 * TML desde matinal para un conjunto puntual de registros (ej. la tabla de
 * últimos egresos). Devuelve { [registroId]: minutos } solo para los apareados.
 */
export async function getTmlMatinalDeRegistros(
  registros: Array<Pick<RegistroVehiculo, "id" | "fecha" | "hora" | "chofer">>,
): Promise<{ data: Record<string, { minutos: number; checkin: string }> } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    // calcularTmlMatinalPorEgreso asume orden por fecha asc para armar el rango
    const orden = [...registros].sort((a, b) => a.fecha.localeCompare(b.fecha))
    const map = await calcularTmlMatinalPorEgreso(supabase, orden as RegistroVehiculo[])
    return { data: Object.fromEntries(map) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function getTmlKpis(filters?: {
  /** Un año entero. Trae también el anterior, sólo para el comparativo. */
  anio?: number
  fechaDesde?: string
  fechaHasta?: string
  dominio?: string
  chofer?: string
}): Promise<{
  data: {
    totalEgresos: number
    promedioTml: number
    promedioFte: number
    dentroMeta: number
    pctDentroMeta: number
    metaMinutos: number
    semanal: TmlSemanal[]
    mensual: TmlMensual[]
    comparadoYoY: TmlMesComparado[]
    /** Serie paralela "desde matinal" (en evaluación H2). null = sin datos apareados. */
    matinal: TmlMatinalKpis | null
  }
} | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()

    // Paginado: Supabase corta en 1000 filas y hay más de 1000 egresos — sin
    // esto, el orden ascendente dejaba afuera los registros MÁS NUEVOS y los
    // gráficos quedaban congelados en el pasado.
    const todos: RegistroVehiculo[] = []
    const anio = filters?.anio
    const PAGE = 1000
    for (let from = 0; ; from += PAGE) {
      let query = supabase
        .from("registros_vehiculos")
        .select("*")
        .eq("tipo", "egreso")
        .not("tml_minutos", "is", null)
        .order("fecha", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1)

      if (anio) query = query.gte("fecha", `${anio - 1}-01-01`).lte("fecha", `${anio}-12-31`)
      if (filters?.fechaDesde) query = query.gte("fecha", filters.fechaDesde)
      if (filters?.fechaHasta) query = query.lte("fecha", filters.fechaHasta)
      if (filters?.dominio) query = query.eq("dominio", filters.dominio)
      if (filters?.chofer) query = query.eq("chofer", filters.chofer)

      const { data, error } = await query
      if (error) return { error: error.message }
      const page = (data || []) as RegistroVehiculo[]
      todos.push(...page)
      if (page.length < PAGE) break
    }
    const registros = anio
      ? todos.filter((r) => r.fecha.startsWith(`${anio}-`))
      : todos

    if (registros.length === 0) {
      return {
        data: {
          totalEgresos: 0,
          promedioTml: 0,
          promedioFte: 0,
          dentroMeta: 0,
          pctDentroMeta: 0,
          metaMinutos: TML_META_MINUTOS,
          semanal: [],
          mensual: [],
          comparadoYoY: [],
          matinal: null,
        },
      }
    }

    // Serie paralela desde matinal: si el cruce falla no rompe el indicador
    let tmlMatinalById = new Map<string, { minutos: number; checkin: string }>()
    try {
      tmlMatinalById = await calcularTmlMatinalPorEgreso(supabase, registros)
    } catch {
      tmlMatinalById = new Map()
    }

    // Global stats
    const tmls = registros.map((r) => r.tml_minutos!)
    const totalEgresos = tmls.length
    const promedioTml = Math.round(tmls.reduce((a, b) => a + b, 0) / totalEgresos)
    const dentroMeta = tmls.filter((t) => t <= TML_META_MINUTOS).length
    const pctDentroMeta = Math.round((dentroMeta / totalEgresos) * 100)

    // FTE Promedio: 1 chofer + ayudantes por viaje, promediado sobre el total de viajes
    const totalFte = registros.reduce((acc, r) => acc + contarTripulacion(r), 0)
    const promedioFte = Math.round((totalFte / totalEgresos) * 100) / 100

    // Group by week
    const semanalMap = new Map<string, { tmls: number[]; tmlsMat: number[]; year: number; semana: number }>()
    for (const r of registros) {
      const year = new Date(r.fecha + "T12:00:00").getFullYear()
      const key = `${year}-${r.semana}`
      if (!semanalMap.has(key)) semanalMap.set(key, { tmls: [], tmlsMat: [], year, semana: r.semana })
      const g = semanalMap.get(key)!
      g.tmls.push(r.tml_minutos!)
      const mat = tmlMatinalById.get(r.id)
      if (mat != null) g.tmlsMat.push(mat.minutos)
    }
    const semanal: TmlSemanal[] = Array.from(semanalMap.values()).map((g) => {
      const dm = g.tmls.filter((t) => t <= TML_META_MINUTOS).length
      return {
        semana: g.semana,
        year: g.year,
        promedio_tml: Math.round(g.tmls.reduce((a, b) => a + b, 0) / g.tmls.length),
        total_egresos: g.tmls.length,
        dentro_meta: dm,
        pct_dentro_meta: Math.round((dm / g.tmls.length) * 100),
        promedio_tml_matinal:
          g.tmlsMat.length > 0
            ? Math.round(g.tmlsMat.reduce((a, b) => a + b, 0) / g.tmlsMat.length)
            : null,
        egresos_con_checkin: g.tmlsMat.length,
      }
    })

    // Group by month
    const mensualMap = new Map<string, { tmls: number[]; tmlsMat: number[]; year: number; mes: number }>()
    for (const r of registros) {
      const d = new Date(r.fecha + "T12:00:00")
      const year = d.getFullYear()
      const mes = d.getMonth() + 1
      const key = `${year}-${mes}`
      if (!mensualMap.has(key)) mensualMap.set(key, { tmls: [], tmlsMat: [], year, mes })
      const g = mensualMap.get(key)!
      g.tmls.push(r.tml_minutos!)
      const mat = tmlMatinalById.get(r.id)
      if (mat != null) g.tmlsMat.push(mat.minutos)
    }
    const mensual: TmlMensual[] = Array.from(mensualMap.values()).map((g) => {
      const dm = g.tmls.filter((t) => t <= TML_META_MINUTOS).length
      return {
        mes: g.mes,
        year: g.year,
        promedio_tml: Math.round(g.tmls.reduce((a, b) => a + b, 0) / g.tmls.length),
        total_egresos: g.tmls.length,
        dentro_meta: dm,
        pct_dentro_meta: Math.round((dm / g.tmls.length) * 100),
        promedio_tml_matinal:
          g.tmlsMat.length > 0
            ? Math.round(g.tmlsMat.reduce((a, b) => a + b, 0) / g.tmlsMat.length)
            : null,
        egresos_con_checkin: g.tmlsMat.length,
      }
    })

    // KPIs de la serie matinal: solo sobre egresos apareados, y el "oficial
    // pareado" son esos mismos egresos para que el delta compare peras con peras
    let matinal: TmlMatinalKpis | null = null
    if (tmlMatinalById.size > 0) {
      const pares = registros
        .filter((r) => tmlMatinalById.has(r.id))
        .map((r) => ({ oficial: r.tml_minutos!, mat: tmlMatinalById.get(r.id)!.minutos }))
      const n = pares.length
      const promMat = Math.round(pares.reduce((a, p) => a + p.mat, 0) / n)
      const promOfi = Math.round(pares.reduce((a, p) => a + p.oficial, 0) / n)
      const dmMat = pares.filter((p) => p.mat <= TML_META_MINUTOS).length
      matinal = {
        egresosConCheckin: n,
        pctCobertura: Math.round((n / totalEgresos) * 100),
        promedioTmlMatinal: promMat,
        dentroMeta: dmMat,
        pctDentroMeta: Math.round((dmMat / n) * 100),
        promedioTmlOficialPareado: promOfi,
        deltaMinutos: promMat - promOfi,
        deltaPct: promOfi > 0 ? Math.round(((promMat - promOfi) / promOfi) * 100) : 0,
      }
    }

    // YoY: últimos 12 meses calendario vs mismo mes año anterior
    // (con un año elegido, los 12 meses de ese año).
    const today = new Date()
    const ventana: Array<{ year: number; mes: number }> = []
    for (let i = 11; i >= 0; i--) {
      const d = anio
        ? new Date(anio, 11 - i, 1)
        : new Date(today.getFullYear(), today.getMonth() - i, 1)
      ventana.push({ year: d.getFullYear(), mes: d.getMonth() + 1 })
    }
    const mensualByKey = new Map<string, Pick<TmlMensual, "promedio_tml" | "pct_dentro_meta">>()
    const tmlsPorMes = new Map<string, number[]>()
    for (const r of todos) {
      const k = `${Number(r.fecha.slice(0, 4))}-${Number(r.fecha.slice(5, 7))}`
      const lista = tmlsPorMes.get(k) ?? []
      lista.push(r.tml_minutos!)
      tmlsPorMes.set(k, lista)
    }
    for (const [k, l] of tmlsPorMes) {
      mensualByKey.set(k, {
        promedio_tml: Math.round(l.reduce((a, b) => a + b, 0) / l.length),
        pct_dentro_meta: Math.round((l.filter((t) => t <= TML_META_MINUTOS).length / l.length) * 100),
      })
    }
    const comparadoYoY: TmlMesComparado[] = ventana.map(({ year, mes }) => {
      const cur = mensualByKey.get(`${year}-${mes}`)
      const prev = mensualByKey.get(`${year - 1}-${mes}`)
      const curTml = cur ? cur.promedio_tml : null
      const prevTml = prev ? prev.promedio_tml : null
      return {
        mes,
        mes_label: MES_LABELS[mes - 1],
        promedio_tml_actual: curTml,
        promedio_tml_anterior: prevTml,
        pct_dentro_meta_actual: cur ? cur.pct_dentro_meta : null,
        pct_dentro_meta_anterior: prev ? prev.pct_dentro_meta : null,
        delta_tml: curTml != null && prevTml != null ? curTml - prevTml : null,
      }
    })

    return {
      data: {
        totalEgresos,
        promedioTml,
        promedioFte,
        dentroMeta,
        pctDentroMeta,
        metaMinutos: TML_META_MINUTOS,
        semanal,
        mensual,
        comparadoYoY,
        matinal,
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== CATÁLOGOS ====================

export async function getChoferes(): Promise<{ data: CatalogoChofer[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("catalogo_choferes")
      .select("*")
      .eq("active", true)
      .order("nombre")
    if (error) return { error: error.message }
    return { data: (data || []) as CatalogoChofer[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function getVehiculos(): Promise<{ data: CatalogoVehiculo[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("catalogo_vehiculos")
      .select("*")
      .eq("active", true)
      .order("dominio")
    if (error) return { error: error.message }
    return { data: (data || []) as CatalogoVehiculo[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}
