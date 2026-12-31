"use server"

// Tablero de Indicadores de Flota: metas configurables por KPI y planes de
// acción por KPI + mes. Planes: clon del patrón TML/TI (tml-plan-accion.ts)
// con discriminador `kpi`.

import { anioEnCurso, hoyArgentina, mesesDelTablero } from "@/lib/anio"
import { createClient } from "@/lib/supabase/server"
import { requireAuth, requireRole } from "@/lib/session"
import {
  cubiertaConforme,
  medicionCompleta,
  TIPOS_NEUMATICOS_OBLIGATORIOS,
} from "@/lib/flota/neumaticos-control"
import { horasEntre } from "@/lib/vehiculos/tiempo-resolucion"
import { tasaFlota } from "@/lib/vehiculos/desgaste-neumaticos"
import {
  armarLineasGasto,
  gastoAcumuladoAlMes,
  gastoPor1000Km,
  type NeumaticoGasto,
  type RecapadoGasto,
} from "@/lib/vehiculos/gasto-neumaticos"
import { getDesgasteNeumaticos } from "@/actions/neumaticos"
import { TIPO_CARGA_GASOIL } from "@/lib/vehiculos/tipos-carga"
import { CAUSA_DIFERENCIA_LABEL, esAjusteConteo, type CausaDiferencia } from "@/lib/flota/inventario-politica"
import { MOTIVO_RECHAZO_ROTURA } from "@/lib/vehiculos/correctivo-kpis"
import {
  controlesAceite,
  dominiosReincidentes,
  esItemAceiteChecklist,
  eventosFuga,
  type FilaCilAceite,
} from "@/lib/flota/kpi-aceite"
import { resumenAceite } from "@/lib/flota/cil-aceite"
import {
  esCargaSinRegistrar,
  medianasPorDominio,
} from "@/lib/vehiculos/combustible-limpio"
import {
  archivosDeFila,
  archivosDelForm,
  columnasArchivos,
  subirArchivosAvance,
  type ArchivoAvance,
} from "@/lib/adjuntos-avance"

// Las fotos de los avances van al bucket que ya usan las facturas y los
// residuos de mantenimiento: no hace falta uno nuevo. (Local: "use server" no
// puede exportar constantes.)
const BUCKET_EVIDENCIAS_FLOTA = "mantenimiento-evidencias"

export type FlotaKpi =
  | "disponibilidad"
  | "utilizacion"
  | "costo_total"
  | "pct_preventivo"
  | "cumplimiento_plan"
  | "services_vencidos"
  | "checklist_adherencia"
  | "checklist_deteccion"
  | "checklist_resolucion"
  | "docs_conformidad"
  | "estandares_conformidad"
  | "estandares_mandatorios"
  | "estandares_excelencia"
  | "inventario_exactitud"
  | "repuestos_stock_minimo"
  | "repuestos_trazabilidad"
  | "repuestos_demora_pieza"
  | "valor_stock_panol"
  | "combustible_kml"
  | "combustible_sin_registrar_l"
  | "combustible_camiones_sin_carga_7d"
  | "co2_flota"
  | "cil_tareas"
  | "cil_defectos_anticipables"
  | "cil_fugas_detectadas"
  | "fugas_aceite_ruta"
  | "correctivo_dias_parado"
  | "roturas_flota"
  | "correctivo_tiempo_servicio"
  | "rechazos_rotura_flota"
  | "neumaticos_conformidad"
  | "neumaticos_medicion"
  | "neumaticos_desgaste"
  | "neumaticos_gasto_km"
  | "presupuesto_desvio"

export type PlanFlotaEstado = "abierto" | "en_progreso" | "cerrado"
export type PlanFlotaItemEstado = "pendiente" | "en_progreso" | "completado"

export interface FlotaMeta {
  kpi: FlotaKpi
  meta: number | null
  comparador: ">=" | "<="
  unidad: string
  justificacion: string | null
}

export interface FlotaPlanAccion {
  id: string
  kpi: FlotaKpi
  mes: number
  year: number
  valor_mes: number | null
  meta_mes: number | null
  causa_raiz: string
  estado: PlanFlotaEstado
  fecha_cierre: string | null
  resultado_cierre: string | null
  evidencia_cierre_url: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface FlotaPlanAccionItem {
  id: string
  plan_id: string
  accion: string
  responsable: string
  fecha_compromiso: string
  estado: PlanFlotaItemEstado
  fecha_completado: string | null
  observaciones: string | null
  orden: number
  created_at: string
}

export interface FlotaPlanConItems extends FlotaPlanAccion {
  items: FlotaPlanAccionItem[]
}

// ==================== METAS ====================

export async function getFlotaMetas(): Promise<
  { data: FlotaMeta[] } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("flota_metas")
      .select("kpi, meta, comparador, unidad, justificacion")
    if (error) return { error: error.message }
    return { data: (data || []) as FlotaMeta[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function updateFlotaMeta(input: {
  kpi: FlotaKpi
  meta: number | null
  justificacion?: string | null
}): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const update: Record<string, unknown> = { meta: input.meta, updated_by: profile.id }
    if (input.justificacion !== undefined) {
      update.justificacion = input.justificacion?.trim() || null
    }
    const { error } = await supabase.from("flota_metas").update(update).eq("kpi", input.kpi)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== SERIES EXTRA (PIs calculados) ====================

export interface PuntoSerieKpi {
  ym: string // "YYYY-MM"
  valor: number | null
  /**
   * Tamaño de la muestra detrás del porcentaje (el denominador).
   *
   * 🚨 Sin esto, un PI con 1 solo caso en el mes sólo puede valer 0 % o 100 % y
   * se lee como si fuera una medición estable. En agosto de 2026 la detección
   * por checklist mostraba 0 % sobre **una única OT correctiva**: el número era
   * correcto y a la vez no significaba nada. El `n` va SIEMPRE al lado del
   * porcentaje, igual que en NPS.
   */
  n?: number | null
  /**
   * Universo del que salió `n`, cuando el PI mide una rutina que debería
   * cubrirlo entero: "7 cubiertas medidas DE 85".
   *
   * 🚨 Sin esto, un PI de cobertura y uno de conformidad se leen igual. La
   * conformidad de neumáticos de julio de 2026 daba 62 % con `n=53`, y esos 53
   * estaban TODOS conformes: el 38 % que faltaba eran cubiertas sin medir.
   */
  nTotal?: number | null
  /**
   * Casos que el PI dejó afuera del promedio por ser dato inválido, no por
   * quedar fuera del período. Se muestra al lado del `n` para que nadie tenga
   * que preguntarse por qué el denominador es más chico de lo que espera.
   */
  excluidos?: number | null
}

/**
 * Piso del PI de trazabilidad de egresos: antes de esta fecha el vínculo
 * repuesto de OT → ítem del pañol no existía en la app, así que los meses
 * anteriores dan `null` (sin dato) y no 0 %.
 */
const INICIO_TRAZABILIDAD = "2026-08-25"

/**
 * Rubros del presupuesto que responden al Gestor de Flota (DPO 3.2).
 *
 * El presupuesto del CD trae 46 rubros y el nombre es texto libre, escrito
 * distinto según quién cargó el mes: "REPARACIÓN: RODADO" y "Reparación y
 * Mtto: Neumáticos Rodados" conviven. Por eso se identifican por patrón y no
 * por una lista cerrada de nombres.
 *
 * 🚨 `presupuestos_tareas` NO es el presupuesto completo: son los rubros que
 * el control mensual marcó con desvío, cada uno con su causa y su responsable
 * (69 filas para 46 rubros en 8 meses). El presupuesto entero vive en el Excel
 * anual, fuera de la base. Entonces el denominador de este indicador es el
 * presupuesto DE LOS RUBROS OBSERVADOS, no el de toda la flota: dice cuánto se
 * pasó lo que ya se sabía que se estaba yendo, no qué porcentaje del
 * presupuesto total se excedió. Es lo que el dato permite afirmar.
 *
 * 🚨 Queda AFUERA "SUBCONTRATACIÓN: FLOTA", que es acarreo de terceros: son
 * ~$47 M contra los ~$8 M de reparación de rodados, así que adentro el
 * indicador dejaría de medir la gestión de la flota propia para medir cuánto
 * acarreo se contrató ese mes —una decisión que no toma mantenimiento—. Si se
 * quiere seguir, va como indicador aparte.
 */
function esRubroDeFlota(rubro: string | null | undefined): boolean {
  if (!rubro) return false
  if (/subcontrataci/i.test(rubro)) return false
  return /rodado|neum[áa]tic|autoelevador|combustible|gasoil/i.test(rubro)
}

/** Ventana de matcheo defecto de checklist → OT correctiva (días). */
const DETECCION_VENTANA_DIAS = 15

/**
 * OTs que un plan de acción de checklist declara como SUYAS.
 *
 * La ventana de 15 días + categoría es una heurística: adivina que la OT salió
 * del checklist porque hubo un defecto parecido poco antes. Desde el 07/10/2026
 * el plan de acción apunta a su OT (`checklist_planes_accion.ot_id`), así que
 * para esas la relación ya no se adivina: está declarada. Cuentan como
 * anticipadas aunque caigan fuera de la ventana —el vínculo es el dato, no una
 * inferencia— y la heurística queda para las OT viejas, que no lo tienen.
 *
 * Devuelve vacío si la columna todavía no existe (42703): el KPI vuelve a ser
 * el de antes en vez de romperse.
 */
async function otsDeclaradasPorPlan(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("checklist_planes_accion")
    .select("ot_id")
    .not("ot_id", "is", null)
  if (error) {
    if (error.code !== "42703") throw new Error(error.message)
    return new Set()
  }
  return new Set(
    ((data || []) as unknown as { ot_id: string | null }[])
      .map((p) => p.ot_id)
      .filter((id): id is string => !!id),
  )
}

/**
 * Qué categorías de checklist pueden considerarse anticipación de una OT, según
 * el rubro de la OT. `null` = no se puede exigir correspondencia.
 *
 * 🚨 Antes valía CUALQUIER defecto de la unidad en los 15 días previos, y eso
 * daba falsos positivos: el único caso "anticipado" de junio a agosto de 2026
 * era la OT 1714 del HELI1 —**una reparación de neumático**— emparejada con un
 * defecto de **MOTOR** («Pérdida de fluidos», marcado `regular`, que era la
 * gotita de la tapa ya reparada). Un defecto de motor no anticipa una rotura de
 * cubierta: contarlo infla el PI y es de lo primero que un auditor desarma.
 *
 * 🚨 `general` queda en `null` a propósito: hoy `mantenimiento_realizados.rubro`
 * sólo tiene dos valores (`general` 189 · `neumaticos` 34), así que en el 85 % de
 * las OT el sistema no informa QUÉ falló y exigir correspondencia sería inventar
 * un criterio. Cuando el rubro se abra por sistema (motor, frenos, eléctrico…),
 * se agregan acá y el PI se vuelve más exigente solo.
 */
const CATEGORIAS_POR_RUBRO: Record<string, readonly string[] | null> = {
  neumaticos: ["NEUMÁTICOS"],
  general: null,
}

/**
 * DPO Flota 4.1 (ATO/CIL) — las tres familias de defecto que el CIL anticipa.
 *
 * `cil_tareas` cuenta ACTIVIDAD (cuántas limpiezas/lubricaciones se hicieron);
 * este KPI cuenta el RESULTADO, que es lo que el requisito pide: si el CIL
 * funciona, estos defectos tienen que bajar mes a mes.
 *
 * Se eligieron por lo que muestra el histórico de checklists (48 defectos):
 *  - fluidos: 23, casi la mitad de todo — es el ejemplo textual del requisito;
 *  - luces: 7, focos y destelladores que una inspección de rutina detecta;
 *  - soldaduras: 0 hasta hoy. Va igual porque es la que el CIL previene antes
 *    de que aparezca; si empieza a marcar, el KPI lo muestra.
 *
 * 🚨 Se identifican por el ítem del checklist, no por texto libre: los nombres
 * están en `checklist_items` y cambiarlos acá es todo lo que hace falta si
 * mañana se suma un ítem a alguna familia.
 */
const FAMILIAS_DEFECTO_CIL = {
  /**
   * MOTOR :: "Pérdida de fluidos y/o alarmas" (camión y autoelevador) y, desde
   * el 06/11/2026, "Nivel de aceite motor": el control de aceite del CIL
   * existe para anticipar justamente ese ítem.
   */
  fluidos: (it: ItemChecklist) =>
    /p[ée]rdida de fluidos/i.test(it.nombre) || /nivel de aceite/i.test(it.nombre),
  /** Toda la categoría LUCES: focos, destelladores, balizas y giros. */
  luces: (it: ItemChecklist) => it.categoria === "LUCES",
  /** CARROCERÍA :: "Estado de manijas, barandas, estribos y soldaduras". */
  soldaduras: (it: ItemChecklist) => /soldadura/i.test(it.nombre),
} as const

interface ItemChecklist {
  id: string
  nombre: string
  categoria: string | null
}

/** true si el ítem pertenece a alguna de las tres familias del CIL. */
function esDefectoAnticipableCil(it: ItemChecklist): boolean {
  return Object.values(FAMILIAS_DEFECTO_CIL).some((test) => test(it))
}

/**
 * Primer mes con checklists y con cargas de combustible en la app. Antes no hay
 * con qué medir: esos meses van sin dato, no en cero.
 */
const INICIO_CHECKLIST = "2026-04"
const INICIO_COMBUSTIBLE = "2026-04"

/** Factor de emisión gasoil (kg CO2 por litro), estándar ABI/GOP. */
const CO2_KG_POR_LITRO = 2.68

const pad2 = (n: number) => String(n).padStart(2, "0")

/** "$1.234.567" — para los motivos del detalle del desvío presupuestario. */
const fmtPesos = (n: number) =>
  `$${Math.round(n).toLocaleString("es-AR", { maximumFractionDigits: 0 })}`

/**
 * PIs del pilar Flota 1.3 calculados por mes, para el año pedido:
 *  - checklist_deteccion: % de OTs correctivas del mes con defecto detectado
 *    en el checklist del mismo dominio dentro de los 15 días previos.
 *  - checklist_resolucion: días promedio entre el defecto y su plan resuelto
 *    (por mes de resolución; usa updated_at del plan al pasar a resuelto).
 *  - cil_defectos_anticipables (4.1): defectos de las familias que el CIL
 *    previene (fluidos, luces, soldaduras), por mes.
 *
 * Todas se recalculan desde el dato crudo en cada request, así que los
 * meses vienen siempre completos — a diferencia de los KPI "foto" de
 * `flota_kpi_snapshots`, que sólo tienen historia desde que el cron empezó.
 */
export async function getFlotaKpiSeriesExtra(anio: number = anioEnCurso()): Promise<
  { data: Partial<Record<FlotaKpi, PuntoSerieKpi[]>> } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()

    const meses = mesesDelTablero(anio)
    const inicioVentana = `${meses[0]}-01`
    const finVentana = `${anio}-12-31`
    // Los PI que son una foto de hoy sólo tienen valor en el mes en curso.
    const mesActual = hoyArgentina().slice(0, 7)
    // Los defectos previos a una correctiva de principios del 1er mes pueden
    // caer hasta 15 días antes de la ventana.
    const d0 = new Date(`${inicioVentana}T00:00:00`)
    d0.setDate(d0.getDate() - DETECCION_VENTANA_DIAS)
    const inicioDefectos = `${d0.getFullYear()}-${pad2(d0.getMonth() + 1)}-${pad2(d0.getDate())}`

    // Defectos de checklist (paginado: PostgREST topea en 1000 filas).
    // Trae también el ítem, que es lo que clasifica el defecto por familia CIL.
    const PAGE = 1000
    const defectos: Array<{ fecha: string; dominio: string; itemId: string | null }> = []
    for (let desde = 0; ; desde += PAGE) {
      const { data, error } = await supabase
        .from("checklist_respuestas")
        .select("id, item_id, cv:checklist_vehiculos!inner(fecha, dominio)")
        .not("valor", "in", '("ok","bueno")')
        .gte("cv.fecha", inicioDefectos)
        .lte("cv.fecha", finVentana)
        .order("id", { ascending: true })
        .range(desde, desde + PAGE - 1)
      if (error) return { error: error.message }
      const rows = (data || []) as unknown as Array<{
        item_id: string | null
        cv: { fecha: string; dominio: string } | null
      }>
      for (const r of rows) {
        if (r.cv) defectos.push({ fecha: r.cv.fecha, dominio: r.cv.dominio, itemId: r.item_id })
      }
      if (rows.length < PAGE) break
    }

    // Catálogo de ítems, para saber a qué familia del CIL pertenece cada defecto.
    const itemsRes = await supabase
      .from("checklist_items")
      .select("id, nombre, categoria")
    if (itemsRes.error) return { error: itemsRes.error.message }
    const itemsCil = new Set(
      ((itemsRes.data || []) as ItemChecklist[])
        .filter(esDefectoAnticipableCil)
        .map((it) => it.id),
    )

    // Gasto de neumáticos (DPO 3.4 / R3.4.4): el PI se mira ACUMULADO DEL AÑO,
    // así que la plata y los km no alcanzan con la ventana del tablero — van
    // desde el 1 de enero del año más viejo que la ventana toca.
    const inicioAnio = `${meses[0].slice(0, 4)}-01-01`

    const [otRes, otParadaRes, medicionesRes, instaladasRes, planesRes, conteosRes, cargasRes, cilRes, vehRes, repOtRes, presupRes, neumGastoRes, recapGastoRes, cargasAnioRes] = await Promise.all([
      supabase
        .from("mantenimiento_realizados")
        .select("id, dominio, fecha, rubro")
        .eq("tipo", "correctivo")
        .neq("estado", "cancelado")
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
      // Días parado por correctivo (DPO 2.4): rangos fuera de servicio de OT
      // correctivas que tocan la ventana (pueden arrancar antes del 1er mes).
      supabase
        .from("mantenimiento_realizados")
        .select("dominio, fuera_servicio_desde, fuera_servicio_hasta")
        .eq("tipo", "correctivo")
        .neq("estado", "cancelado")
        .not("fuera_servicio_desde", "is", null)
        .or(`fuera_servicio_hasta.gte.${inicioVentana},fuera_servicio_hasta.is.null`),
      // Neumáticos (DPO 3.4): mediciones del período y padrón de cubiertas
      // instaladas. El dominio viaja con la cubierta porque el control mensual
      // sólo alcanza a camiones (ver `alcanceNeumaticos`).
      supabase
        .from("mantenimiento_neumatico_mediciones")
        .select(
          "neumatico_id, fecha, profundidad_mm, presion_psi, created_at, neumatico:mantenimiento_neumaticos!inner(estado, dominio)"
        )
        .eq("neumatico.estado", "instalado")
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
      supabase
        .from("mantenimiento_neumaticos")
        .select("id, dominio")
        .eq("estado", "instalado"),
      // Resolución de defectos (DPO 1.3). El reloj arranca en la carga del
      // checklist, así que hace falta la respuesta que originó el plan.
      supabase
        .from("checklist_planes_accion")
        .select("respuesta_id, created_at, updated_at, resuelto_at")
        .eq("estado", "resuelto")
        .gte("updated_at", `${inicioVentana}T00:00:00`),
      supabase
        .from("mantenimiento_conteos")
        .select(
          "id, fecha, items:mantenimiento_conteo_items(stock_sistema, stock_contado, repuesto:mantenimiento_repuestos(stock_min))"
        )
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana)
        .order("fecha", { ascending: true }),
      supabase
        .from("registro_combustible")
        .select("dominio, fecha, litros, km_recorridos")
        .eq("tipo_combustible", TIPO_CARGA_GASOIL)
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
      supabase.from("mantenimiento_cil").select("fecha").gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
      // Catálogo: hace falta para saber QUÉ unidad es cada dominio. Sin esto,
      // los días parado contaban equipos de depósito y unidades dadas de baja.
      supabase.from("catalogo_vehiculos").select("dominio, tipo, sector, active"),
      // Trazabilidad de egresos (DPO 2.3, fórmula del 04/11/2026): los egresos
      // del pañol del período; cuáles nacieron de una OT o de un plan del
      // checklist se resuelve abajo con los `movimiento_id` de esas tablas.
      supabase
        .from("mantenimiento_repuestos_movimientos")
        .select("id, fecha, motivo")
        .eq("tipo", "egreso")
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
      // Presupuesto vs. real por rubro y mes (DPO 3.2 / R3.2.3).
      supabase
        .from("presupuestos_tareas")
        .select("anio, mes, rubro, monto_presupuestado, monto_real")
        .gte("anio", Number(meses[0].slice(0, 4)))
        .lte("anio", anio),
      // Gasto de neumáticos: las dos fuentes de plata de goma (compra de
      // cubiertas y servicio de recapado), las mismas que el panel "Costo de
      // neumáticos por unidad". El agregado está en `gasto-neumaticos.ts` para
      // que el KPI y el panel no abran dos totales distintos.
      supabase
        .from("mantenimiento_neumaticos")
        .select("id, numero, tipo, marca, medida, dominio, proveedor, costo_unitario, fecha_compra")
        .not("costo_unitario", "is", null)
        .gte("fecha_compra", inicioAnio)
        .lte("fecha_compra", finVentana),
      supabase
        .from("mantenimiento_recapados")
        .select(
          "numero_remito, proveedor, fecha_envio, fecha_retorno, items:mantenimiento_recapado_items(id, numero_envio, numero_retorno, dominio_origen, costo)"
        )
        .or(`fecha_retorno.gte.${inicioAnio},and(fecha_retorno.is.null,fecha_envio.gte.${inicioAnio})`),
      // Km del año para el denominador del gasto por 1.000 km.
      supabase
        .from("registro_combustible")
        .select("dominio, fecha, km_recorridos")
        .eq("tipo_combustible", TIPO_CARGA_GASOIL)
        .gte("fecha", inicioAnio)
        .lte("fecha", finVentana),
    ])
    if (otRes.error) return { error: otRes.error.message }
    if (otParadaRes.error) return { error: otParadaRes.error.message }
    if (medicionesRes.error) return { error: medicionesRes.error.message }
    if (instaladasRes.error) return { error: instaladasRes.error.message }
    if (planesRes.error) return { error: planesRes.error.message }
    if (conteosRes.error) return { error: conteosRes.error.message }
    if (cargasRes.error) return { error: cargasRes.error.message }
    if (cilRes.error) return { error: cilRes.error.message }
    if (vehRes.error) return { error: vehRes.error.message }
    if (repOtRes.error) return { error: repOtRes.error.message }
    if (neumGastoRes.error) return { error: neumGastoRes.error.message }
    if (recapGastoRes.error) return { error: recapGastoRes.error.message }
    if (cargasAnioRes.error) return { error: cargasAnioRes.error.message }

    /**
     * Trazabilidad de egresos de pañol (DPO 2.3, R2.3.2): de los repuestos que
     * se cargan en una OT, cuántos apuntan al ítem del pañol y por lo tanto
     * descuentan stock solos.
     *
     * 🚨 El denominador son TODAS las filas de repuesto de la OT, incluidas las
     * compradas contra la OT que nunca entraron al pañol y que por diseño no
     * deben vincular. Por eso la meta NO es 100 %: el número que se pone es la
     * proporción de piezas que la operación espera sacar del pañol. La
     * alternativa —preguntar en cada fila si salió del pañol— es autodeclarada
     * y no sirve como control.
     *
     * Piso de fecha: antes del 25/08/2026 el vínculo no existía en la app, así
     * que los meses anteriores dan `null` (sin dato) y no 0 %.
     */
    // Fórmula vigente (04/11/2026): egresos del pañol que nacieron de una OT o
    // de un plan de acción del checklist ÷ egresos del pañol del mes, sin los
    // ajustes por conteo. Mide la disciplina de registro —todo lo que sale del
    // pañol sale contra un trabajo (SOP 4.2)— y no el mix de compras del taller.
    // La fórmula anterior (filas de repuesto de OT vinculadas ÷ todas las filas
    // de repuesto de OT) tenía meta 25 % y se movía con cuántas piezas compraba
    // el taller contra la OT; quedó documentada en la justificación de la meta.
    const [vincOtRes, vincPlanRes, pedidosRes, repValorRes] = await Promise.all([
      supabase.from("mantenimiento_realizado_repuestos").select("movimiento_id").not("movimiento_id", "is", null),
      supabase.from("checklist_planes_accion").select("movimiento_id").not("movimiento_id", "is", null),
      // Pedidos demorados por piezas (R2.3.3): de la detección al retiro.
      supabase
        .from("mantenimiento_pedidos")
        .select("fecha, fecha_retiro, estado")
        .neq("estado", "anulado")
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
      // Capital inmovilizado hoy: stock × precio (columna de la migración 20261105120000).
      supabase.from("mantenimiento_repuestos").select("stock_actual, precio_unitario, en_panol"),
    ])
    const vinculados = new Set<string>()
    for (const r of (vincOtRes.data || []) as Array<{ movimiento_id: string | null }>)
      if (r.movimiento_id) vinculados.add(r.movimiento_id)
    for (const r of (vincPlanRes.data || []) as Array<{ movimiento_id: string | null }>)
      if (r.movimiento_id) vinculados.add(r.movimiento_id)
    const trazaMes = new Map<string, { total: number; vinculados: number }>()
    for (const m of (repOtRes.data || []) as unknown as Array<{
      id: string
      fecha: string
      motivo: string | null
    }>) {
      if (!m.fecha || m.fecha < INICIO_TRAZABILIDAD) continue
      if (esAjusteConteo(m.motivo)) continue
      const ym = m.fecha.slice(0, 7)
      const acc = trazaMes.get(ym) ?? { total: 0, vinculados: 0 }
      acc.total++
      if (vinculados.has(m.id)) acc.vinculados++
      trazaMes.set(ym, acc)
    }

    // Demora por pieza: días promedio de espera de los pedidos del mes (por
    // fecha de detección); los abiertos cuentan hasta hoy.
    const hoyISO = new Date().toISOString().slice(0, 10)
    const demoraMes = new Map<string, { dias: number; n: number }>()
    for (const p of (pedidosRes.data || []) as Array<{ fecha: string; fecha_retiro: string | null }>) {
      const ym = p.fecha.slice(0, 7)
      const hasta = p.fecha_retiro ?? hoyISO
      const dias = Math.max(0, Math.round((Date.parse(hasta) - Date.parse(p.fecha)) / 86_400_000))
      const acc = demoraMes.get(ym) ?? { dias: 0, n: 0 }
      acc.dias += dias
      acc.n++
      demoraMes.set(ym, acc)
    }

    // Valor del pañol hoy. Si la columna no existe, `repValorRes.error` y queda null.
    let valorPanol: number | null = null
    let itemsConPrecio = 0
    if (!repValorRes.error) {
      valorPanol = 0
      for (const r of (repValorRes.data || []) as Array<{
        stock_actual: number
        precio_unitario: number | null
        en_panol: boolean | null
      }>) {
        if (r.en_panol === false || r.precio_unitario == null) continue
        valorPanol += Number(r.stock_actual) * Number(r.precio_unitario)
        itemsConPrecio++
      }
      if (itemsConPrecio === 0) valorPanol = null
    }

    /**
     * Desvío presupuestario de flota (DPO 3.2 / R3.2.3).
     *
     * (real − presupuestado) ÷ presupuestado, en %, sobre los rubros de flota
     * del mes. Positivo = se gastó de más, que es el caso que importa.
     *
     * 🚨 Se suma primero y se divide después, no es el promedio de los desvíos
     * de cada rubro: un rubro chico con 300 % de desvío —los $1,5 M de
     * autoelevador de marzo contra un presupuesto de $1,6 M— pesaría igual que
     * el combustible, que mueve diez veces más plata. El desvío que impacta en
     * el resultado del CD es el de la plata, no el del porcentaje.
     *
     * Un rubro presupuestado en 0 con gasto real entra igual al numerador: es
     * gasto no previsto, y es justamente lo que hay que ver.
     */
    const presupMes = new Map<string, { presupuestado: number; real: number }>()
    for (const t of (presupRes.data || []) as unknown as Array<{
      anio: number
      mes: number
      rubro: string | null
      monto_presupuestado: number | null
      monto_real: number | null
    }>) {
      if (!esRubroDeFlota(t.rubro)) continue
      const ym = `${t.anio}-${pad2(t.mes)}`
      const acc = presupMes.get(ym) ?? { presupuestado: 0, real: 0 }
      acc.presupuestado += Number(t.monto_presupuestado ?? 0)
      acc.real += Number(t.monto_real ?? 0)
      presupMes.set(ym, acc)
    }

    /**
     * Desgaste real de cubiertas (DPO 3.4). Se reusa el mismo cálculo que el
     * tablero de Neumáticos —una sola recta por toda la flota— en vez de
     * recalcularlo acá: si mañana cambia el criterio, cambia en un solo lugar.
     */
    const desgaste = await getDesgasteNeumaticos()
    const tasa = tasaFlota(desgaste.data.periodos.todo)

    /**
     * Unidades que cuentan para los PI de flota: camiones activos de
     * distribución. Mismo criterio que `flotaDeRuta()` de disponibilidad.
     *
     * 🚨 Los días parado NO filtraban nada: contaban el `TOYOTA3`, que es un
     * autoelevador de depósito DADO DE BAJA, y le sumaban ~30 días por mes al
     * indicador de la flota de reparto.
     */
    const esFlotaDeRuta = new Set(
      ((vehRes.data || []) as Array<{
        dominio: string
        tipo: string | null
        sector: string | null
        active: boolean | null
      }>)
        .filter(
          (v) =>
            v.active !== false &&
            v.sector !== "deposito" &&
            v.tipo !== "autoelevador" &&
            v.tipo !== "acoplado" &&
            v.tipo !== "camioneta",
        )
        .map((v) => v.dominio),
    )

    // Fechas de defecto por dominio, ordenadas, para el matcheo por ventana.
    // El defecto viaja con su CATEGORÍA: sin eso no se puede saber si tiene algo
    // que ver con la falla que después mandó la unidad al taller.
    const catPorItem = new Map(
      ((itemsRes.data || []) as ItemChecklist[]).map((i) => [i.id, i.categoria]),
    )
    const defectosPorDominio = new Map<
      string,
      Array<{ fecha: string; categoria: string | null }>
    >()
    for (const d of defectos) {
      if (!defectosPorDominio.has(d.dominio)) defectosPorDominio.set(d.dominio, [])
      defectosPorDominio.get(d.dominio)!.push({
        fecha: d.fecha,
        categoria: d.itemId ? (catPorItem.get(d.itemId) ?? null) : null,
      })
    }
    for (const arr of defectosPorDominio.values())
      arr.sort((a, b) => a.fecha.localeCompare(b.fecha))

    const MS_DIA = 86_400_000
    const declaradas = await otsDeclaradasPorPlan(supabase)
    const anticipadas = new Map<string, { conDefecto: number; total: number }>()
    for (const ot of (otRes.data || []) as Array<{
      id: string
      dominio: string
      fecha: string
      rubro: string | null
    }>) {
      const ym = ot.fecha.slice(0, 7)
      if (!meses.includes(ym)) continue
      const acc = anticipadas.get(ym) ?? { conDefecto: 0, total: 0 }
      acc.total++
      const tOt = new Date(`${ot.fecha}T00:00:00`).getTime()
      // Categorías admitidas para esta OT; `null` = cualquiera (ver el comentario
      // de CATEGORIAS_POR_RUBRO).
      const admitidas = CATEGORIAS_POR_RUBRO[ot.rubro ?? "general"] ?? null
      const hubo =
        // Declarada por el plan de acción: no hace falta adivinar nada.
        declaradas.has(ot.id) ||
        (defectosPorDominio.get(ot.dominio) ?? []).some((d) => {
          const t = new Date(`${d.fecha}T00:00:00`).getTime()
          const enVentana = t <= tOt && tOt - t <= DETECCION_VENTANA_DIAS * MS_DIA
          if (!enVentana) return false
          return admitidas === null || admitidas.includes(d.categoria ?? "")
        })
      if (hubo) acc.conDefecto++
      anticipadas.set(ym, acc)
    }

    /**
     * Resolución de defectos (DPO 1.3): días entre que el chofer OBSERVA el
     * defecto y que mantenimiento cierra el plan.
     *
     * 🚨 Antes se medía `updated_at − created_at`, o sea el tiempo que el PLAN
     * estuvo abierto, y eso no es el tiempo de respuesta: mide desde que
     * alguien se sentó a cargarlo. En agosto de 2026, 21 de 22 planes se
     * cargaron ya resueltos en la misma sesión (11/08 15:10) y aportaban 0 días
     * cada uno, dejando el PI en 1,0 d contra una meta de ≤7 mientras el único
     * defecto con seguimiento real llevaba semanas abierto.
     *
     * Ahora el reloj es el mismo que usa la pantalla de focos: T0 = hora del
     * checklist, T1 = `resuelto_at` (lo sella un trigger, la app no lo puede
     * escribir). Una carga retroactiva ya no vale 0 días: vale lo que
     * efectivamente tardó desde que el defecto se vio. Con eso los tres meses
     * pasaron de "0,0 · — · 1,0 d" a "31,0 · 1,0 · 13,4 d".
     */
    const planes = (planesRes.data || []) as Array<{
      respuesta_id: string | null
      created_at: string
      updated_at: string
      resuelto_at: string | null
    }>
    // Hora del checklist que originó cada plan (T0 del tiempo de respuesta).
    const horaPorRespuesta = new Map<string, string | null>()
    const respuestaIds = [...new Set(planes.map((p) => p.respuesta_id).filter(Boolean))] as string[]
    for (let i = 0; i < respuestaIds.length; i += 200) {
      const { data, error } = await supabase
        .from("checklist_respuestas")
        .select("id, cv:checklist_vehiculos!inner(fecha, hora)")
        .in("id", respuestaIds.slice(i, i + 200))
      if (error) return { error: error.message }
      for (const r of (data || []) as unknown as Array<{
        id: string
        cv: { fecha: string; hora: string | null } | null
      }>) {
        if (r.cv) horaPorRespuesta.set(r.id, r.cv.hora)
      }
    }

    const resolucion = new Map<string, { dias: number; n: number; excluidos: number }>()
    for (const p of planes) {
      // El mes es el del CIERRE real, no el de la última edición del plan.
      const fin = p.resuelto_at ?? p.updated_at
      const ym = fin.slice(0, 7)
      if (!meses.includes(ym)) continue
      const acc = resolucion.get(ym) ?? { dias: 0, n: 0, excluidos: 0 }
      // Sin la hora del checklist no hay T0 medible: se cuenta como excluido en
      // vez de caer al viejo `created_at`, que es justo lo que se está sacando.
      const horas = horasEntre(
        p.respuesta_id ? horaPorRespuesta.get(p.respuesta_id) : null,
        fin,
      )
      if (horas == null) acc.excluidos++
      else {
        acc.dias += horas / 24
        acc.n++
      }
      resolucion.set(ym, acc)
    }

    // Exactitud de inventario: el ÚLTIMO conteo de cada mes (viene ordenado asc,
    // así que el último visto por mes pisa a los anteriores).
    const exactitud = new Map<string, number | null>()
    // Cuántos ítems tuvo el conteo del mes: un 100 % sobre 2 repuestos de 19 no
    // es lo mismo que un 100 % sobre los 19, y sin el n se leen igual.
    const exactitudN = new Map<string, number>()
    // Cumplimiento del stock mínimo (SOP de repuestos, DPO 2.3): de los ítems
    // contados que TIENEN un mínimo definido, cuántos estaban en o por encima.
    //
    // 🚨 Los ítems con mínimo 0 o sin cargar quedan afuera del denominador. Son
    // los que no tienen regla que cumplir, y contarlos como cumplidos infla el
    // indicador hasta el 100 % sin que nadie haya hecho nada: al 25/08/2026 la
    // mayoría del pañol está en `stock_min = 0`. Mes sin ningún ítem con
    // mínimo definido = null (sin dato), no 100 %.
    const stockMinimo = new Map<string, number | null>()
    const stockMinimoN = new Map<string, number>()
    for (const c of (conteosRes.data || []) as unknown as Array<{
      fecha: string
      items: Array<{
        stock_sistema: number
        stock_contado: number
        repuesto: { stock_min: number | null } | null
      }>
    }>) {
      const ym = c.fecha.slice(0, 7)
      if (!meses.includes(ym) || c.items.length === 0) continue
      const sinDif = c.items.filter(
        (i) => Number(i.stock_sistema) === Number(i.stock_contado)
      ).length
      exactitud.set(ym, (sinDif / c.items.length) * 100)
      exactitudN.set(ym, c.items.length)

      const conMinimo = c.items.filter((i) => Number(i.repuesto?.stock_min ?? 0) > 0)
      if (conMinimo.length === 0) {
        stockMinimo.set(ym, null)
        stockMinimoN.set(ym, 0)
        continue
      }
      const cumplen = conMinimo.filter(
        (i) => Number(i.stock_contado) >= Number(i.repuesto!.stock_min)
      ).length
      stockMinimo.set(ym, (cumplen / conMinimo.length) * 100)
      stockMinimoN.set(ym, conMinimo.length)
    }

    // Combustible: km/l ponderado del mes (Σ km ÷ Σ litros de cargas con
    // medición, mismo criterio que el módulo Combustible) + CO2 estimado
    // sobre TODOS los litros cargados.
    const combustible = new Map<
      string,
      { km: number; litrosConKm: number; litros: number }
    >()
    // 🚨 Sólo flota de reparto. Entraban las cargas de los autoelevadores y de
    // una camioneta: para el CO2 sumaban litros ajenos, y para el km/l era peor
    // todavía porque un autoelevador mide HORAS, no kilómetros.
    const cargasRuta = ((cargasRes.data || []) as Array<{
      dominio: string
      fecha: string
      litros: number | null
      km_recorridos: number | null
    }>).filter((c) => esFlotaDeRuta.has(c.dominio))
    // 🚨 Cargas sin registrar (rendimiento > 1,4× la mediana del camión sobre
    // toda la ventana): sus litros son reales y cuentan para el CO2, pero el
    // tramo no entra al km/l porque infla el indicador (ver combustible-limpio).
    const medianasComb = medianasPorDominio(cargasRuta)
    // PI de pérdida (DPO 3.3): litros del mes que entraron sin registrar. El
    // tramo sospechoso no dice cuántos litros faltaron; se cuentan los litros
    // de la carga que lo cerró como orden de magnitud de lo que no pasó por
    // la app. Meta 0.
    const sinRegistrarLitros = new Map<string, number>()
    for (const c of cargasRuta) {
      const ym = String(c.fecha).slice(0, 7)
      if (!meses.includes(ym)) continue
      const acc = combustible.get(ym) ?? { km: 0, litrosConKm: 0, litros: 0 }
      const litros = Number(c.litros ?? 0)
      const km = Number(c.km_recorridos ?? 0)
      acc.litros += litros
      const sinRegistrar = km > 0 && esCargaSinRegistrar(c, medianasComb)
      if (km > 0 && !sinRegistrar) {
        acc.km += km
        acc.litrosConKm += litros
      }
      if (sinRegistrar) sinRegistrarLitros.set(ym, (sinRegistrarLitros.get(ym) ?? 0) + litros)
      combustible.set(ym, acc)
    }


    // PI de frecuencia (DPO 3.3): camiones de reparto con un hueco de más de 7
    // días entre cargas dentro del mes (condición de la meta 3,75 del
    // 31/08/2026). Se mira cada camión activo: de la última carga previa al
    // mes a la primera del mes, entre cargas, y de la última carga al cierre
    // del mes (o a hoy, si el mes está en curso). En el primer mes de la
    // ventana no hay carga previa: ese hueco inicial no se cuenta.
    const DIAS_MAX_SIN_CARGA = 7
    const hoyCombISO = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
    }).format(new Date())
    const fechasPorDominio = new Map<string, string[]>()
    for (const c of cargasRuta) {
      const arr = fechasPorDominio.get(c.dominio) ?? []
      arr.push(String(c.fecha).slice(0, 10))
      fechasPorDominio.set(c.dominio, arr)
    }
    const diasEntre = (a: string, b: string) =>
      Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
    const finDeMes = (ym: string) => {
      const [y, m] = ym.split("-").map(Number)
      return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
    }
    const camionesSinCarga7d = new Map<string, number>()
    for (const ym of meses) {
      const desde = `${ym}-01`
      const hasta = finDeMes(ym) < hoyCombISO ? finDeMes(ym) : hoyCombISO
      let n = 0
      for (const dominio of esFlotaDeRuta) {
        const fechas = [...new Set(fechasPorDominio.get(dominio) ?? [])].sort()
        const previa = fechas.filter((f) => f < desde).at(-1) ?? null
        const delMes = fechas.filter((f) => f >= desde && f <= hasta)
        const hitos = [...(previa ? [previa] : []), ...delMes]
        let hueco = false
        for (let i = 1; i < hitos.length; i++) {
          if (diasEntre(hitos[i - 1], hitos[i]) > DIAS_MAX_SIN_CARGA) hueco = true
        }
        // Del último hito al cierre: un camión sin ninguna carga en el mes
        // también cuenta, siempre que haya una previa que marque desde cuándo.
        const ultimo = hitos.at(-1)
        if (ultimo && diasEntre(ultimo, hasta) > DIAS_MAX_SIN_CARGA) hueco = true
        if (hueco) n++
      }
      camionesSinCarga7d.set(ym, n)
    }

    /**
     * Gasto de neumáticos por 1.000 km (DPO 3.4 / R3.4.4), acumulado del año.
     *
     * El auditor del H1 2026 lo pidió con estas palabras: "Comenzar a seguir
     * KPI de consumo de neumaticos". El requisito nombra "Gasto de Neumáticos"
     * como uno de los PI válidos del punto, y es el único de los cuatro que
     * faltaba: presión y medición ya se siguen.
     *
     * 🚨 Acumulado y no mes a mes: las cubiertas se compran por juego, así que
     * el mensual puro da $0 los meses sin compra y un pico el mes que se
     * compra. La guía del punto pide tendencia contra la línea de base de los
     * últimos 3 meses, y una serie que alterna 0 y 120.000 no es una tendencia.
     *
     * 🚨 El denominador son TODOS los km de `km_recorridos` de la flota de
     * ruta, sin el filtro de "carga sin registrar" que sí usa el km/l. Ahí el
     * filtro existe porque los litros faltantes inflan el rendimiento; acá los
     * km del tramo son reales y descartarlos sólo encarecería el peso de la
     * goma. Los autoelevadores quedan afuera porque miden horas, no km: su
     * gasto de goma se ve en el panel de costos, no en este PI.
     */
    const lineasGasto = armarLineasGasto(
      (neumGastoRes.data || []) as NeumaticoGasto[],
      (recapGastoRes.data || []) as unknown as RecapadoGasto[],
    )
    const kmAnioAlMes = new Map<string, number>()
    for (const ym of meses) {
      const anio = ym.slice(0, 4)
      let km = 0
      for (const c of (cargasAnioRes.data || []) as Array<{
        dominio: string
        fecha: string
        km_recorridos: number | null
      }>) {
        if (!esFlotaDeRuta.has(c.dominio)) continue
        const f = String(c.fecha)
        if (f.slice(0, 4) !== anio || f.slice(0, 7) > ym) continue
        km += Number(c.km_recorridos ?? 0)
      }
      kmAnioAlMes.set(ym, km)
    }

    // Tareas CIL completadas por mes.
    const cilPorMes = new Map<string, number>()
    for (const t of (cilRes.data || []) as Array<{ fecha: string }>) {
      const ym = String(t.fecha).slice(0, 7)
      if (meses.includes(ym)) cilPorMes.set(ym, (cilPorMes.get(ym) ?? 0) + 1)
    }

    // Defectos anticipables por el CIL, por mes (DPO 4.1). Se cuenta sobre los
    // mismos defectos de checklist ya traídos, quedándose con los ítems de las
    // tres familias. El mes sin defectos vale 0 y no null: un cero es el mejor
    // resultado posible de este KPI, no un mes sin dato.
    //
    // 🚨 Sólo flota de reparto, igual que combustible y días parado. Sin el
    // filtro el KPI contaba los autoelevadores del depósito y julio de 2026
    // marcaba 20 defectos, de los cuales 16 eran la MISMA pérdida de fluidos
    // del HELI1 re-marcada día a día hasta que se cambió la tapa: el indicador
    // de la flota de reparto lo fijaba un equipo que ni siquiera sale a la
    // calle. Con el filtro julio son 4.
    const defectosCilPorMes = new Map<string, number>()
    for (const ym of meses) defectosCilPorMes.set(ym, 0)
    for (const d of defectos) {
      const ym = d.fecha.slice(0, 7)
      if (!defectosCilPorMes.has(ym)) continue
      if (!esFlotaDeRuta.has(d.dominio)) continue
      if (d.itemId && itemsCil.has(d.itemId)) {
        defectosCilPorMes.set(ym, (defectosCilPorMes.get(ym) ?? 0) + 1)
      }
    }

    // Aceite (DPO 4.1, R4.1.4) — ver `lib/flota/kpi-aceite.ts`.
    //
    // `fugas_aceite_ruta`: eventos de pérdida que llegaron al checklist. A
    // diferencia de `cil_defectos_anticipables`, entran los autoelevadores: la
    // fuga hidráulica del HELI1 es el ejemplo textual del requisito, y agrupar
    // por evento ya evita que una sola fuga infle el mes.
    const nombreItem = new Map(
      ((itemsRes.data || []) as ItemChecklist[]).map((it) => [it.id, it.nombre]),
    )
    const fugasRutaPorMes = new Map<string, number>(meses.map((ym) => [ym, 0]))
    for (const ev of eventosFuga(
      defectos
        .filter((d) => d.itemId && esItemAceiteChecklist(nombreItem.get(d.itemId) ?? ""))
        .map((d) => ({
          fecha: d.fecha,
          dominio: d.dominio,
          item: nombreItem.get(d.itemId as string) ?? "",
          valor: "",
          comentario: null,
        })),
    )) {
      const ym = ev.desde.slice(0, 7)
      if (fugasRutaPorMes.has(ym)) fugasRutaPorMes.set(ym, (fugasRutaPorMes.get(ym) ?? 0) + 1)
    }

    // `cil_fugas_detectadas`: hallazgos del control de aceite del CIL. Consulta
    // aparte y tolerante: si la migración del 06/11 todavía no corrió (42703),
    // la serie queda sin dato en vez de romper la pantalla entera.
    const fugasCilPorMes = new Map<string, number | null>(meses.map((ym) => [ym, null]))
    const cilAceiteRes = await supabase
      .from("mantenimiento_cil")
      .select("fecha, dominio, aceite_nivel, aceite_litros, perdida_detectada")
      .gte("fecha", inicioVentana)
        .lte("fecha", finVentana)
    if (cilAceiteRes.error) {
      if (cilAceiteRes.error.code !== "42703") return { error: cilAceiteRes.error.message }
    } else {
      const { controles, hallazgos } = controlesAceite(
        (cilAceiteRes.data || []) as unknown as FilaCilAceite[],
      )
      for (const ym of meses) {
        // Mes sin ningún control cargado = sin dato, no "cero hallazgos".
        if (!controles.some((c) => String(c.fecha).startsWith(ym))) continue
        fugasCilPorMes.set(ym, hallazgos.filter((h) => String(h.fecha).startsWith(ym)).length)
      }
    }

    // Días parado por correctivo: por cada mes, suma del solapamiento de los
    // rangos fuera de servicio con el mes (una OT que cruza meses reparte sus
    // días). Rango abierto (sin fecha de alta) = sigue parado hasta hoy.
    const hoyArg = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
    }).format(new Date())
    /**
     * 🚨 Se cuentan DÍAS-UNIDAD ÚNICOS, no la suma de los rangos de cada OT.
     *
     * Un camión con dos OT abiertas a la vez estuvo parado UNA vez. Sumando
     * rangos, el `OJA403` tenía las OT 1723 y 1724 con el mismo período exacto
     * (04/06 → 21/07) más otras dos adentro: el indicador le contaba **60 días
     * de parada en un mes de 31**. Junio daba 87 días cuando eran 29, y julio
     * 125 cuando eran 55.
     *
     * El set `(dominio|fecha)` hace que el mismo día de la misma unidad valga
     * una sola vez, sin importar cuántas OT lo cubran.
     */
    const paradoPorMes = new Map<string, Set<string>>()
    for (const ym of meses) paradoPorMes.set(ym, new Set())
    for (const ot of (otParadaRes.data || []) as Array<{
      dominio: string
      fuera_servicio_desde: string
      fuera_servicio_hasta: string | null
    }>) {
      // Sólo flota de reparto activa: ver `esFlotaDeRuta`.
      if (!esFlotaDeRuta.has(ot.dominio)) continue
      const desde = ot.fuera_servicio_desde.slice(0, 10)
      const hasta = (ot.fuera_servicio_hasta ?? hoyArg).slice(0, 10)
      if (hasta < desde) continue
      for (const ym of meses) {
        const finMes = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)
        const mesIni = `${ym}-01`
        const mesFin = `${ym}-${pad2(finMes.getDate())}`
        const ini = desde > mesIni ? desde : mesIni
        const fin = hasta < mesFin ? hasta : mesFin
        if (fin < ini) continue
        const set = paradoPorMes.get(ym)!
        for (
          let t = new Date(`${ini}T00:00:00`).getTime();
          t <= new Date(`${fin}T00:00:00`).getTime();
          t += MS_DIA
        ) {
          set.add(`${ot.dominio}|${new Date(t).toISOString().slice(0, 10)}`)
        }
      }
    }
    const diasParado = new Map<string, number>()
    for (const [ym, set] of paradoPorMes) diasParado.set(ym, set.size)

    // Correctivo (DPO 2.4 / R2.4.3), los otros tres PI que nombra el requisito:
    //  · roturas_flota: OT correctivas del mes con unidad parada ≥ 1 día o auxilio en ruta
    //  · correctivo_tiempo_servicio: horas promedio entrada→salida del taller
    //  · rechazos_rotura_flota: rechazos de entrega con motivo "ROTURA DE CAMION - SINIESTRO"
    const [otCorrRes, rechRoturaRes] = await Promise.all([
      supabase
        .from("mantenimiento_realizados")
        .select("fecha, fuera_servicio_desde, fuera_servicio_hasta, auxilio_ruta, entrada_taller, salida_taller")
        .eq("tipo", "correctivo")
        .neq("estado", "cancelado")
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
      supabase
        .from("rechazos")
        .select("fecha, bultos_rechazados")
        .eq("ds_rechazo", MOTIVO_RECHAZO_ROTURA)
        .gte("fecha", inicioVentana)
        .lte("fecha", finVentana),
    ])
    const roturasMes = new Map<string, { n: number; roturas: number }>()
    const tiempoServicioMes = new Map<string, { horas: number; n: number }>()
    for (const o of (otCorrRes.data || []) as Array<{
      fecha: string
      fuera_servicio_desde: string | null
      fuera_servicio_hasta: string | null
      auxilio_ruta: boolean | null
      entrada_taller: string | null
      salida_taller: string | null
    }>) {
      const ym = o.fecha.slice(0, 7)
      const parado =
        o.fuera_servicio_desde &&
        (o.fuera_servicio_hasta == null ||
          Date.parse(o.fuera_servicio_hasta.slice(0, 10)) - Date.parse(o.fuera_servicio_desde.slice(0, 10)) >= MS_DIA)
      const r = roturasMes.get(ym) ?? { n: 0, roturas: 0 }
      r.n++
      if (parado || o.auxilio_ruta) r.roturas++
      roturasMes.set(ym, r)
      if (o.entrada_taller && o.salida_taller) {
        const t = tiempoServicioMes.get(ym) ?? { horas: 0, n: 0 }
        t.horas += Math.max(0, (Date.parse(o.salida_taller) - Date.parse(o.entrada_taller)) / 3_600_000)
        t.n++
        tiempoServicioMes.set(ym, t)
      }
    }
    const rechazosRoturaMes = new Map<string, { eventos: number; bultos: number }>()
    for (const r of (rechRoturaRes.data || []) as Array<{ fecha: string; bultos_rechazados: number | null }>) {
      const ym = r.fecha.slice(0, 7)
      const acc = rechazosRoturaMes.get(ym) ?? { eventos: 0, bultos: 0 }
      acc.eventos++
      acc.bultos += Number(r.bultos_rechazados ?? 0)
      rechazosRoturaMes.set(ym, acc)
    }

    /**
     * Neumáticos (DPO 3.4), en DOS indicadores que antes eran uno solo.
     *
     * 🚨 "Conformidad" dividía las cubiertas conformes por las 108 INSTALADAS,
     * así que una cubierta sin medir pesaba igual que una gastada. En agosto de
     * 2026 el tablero mostraba 6 % en rojo —parecía una flota con las cubiertas
     * destruidas— cuando las 98 mediciones de los tres meses habían dado TODAS
     * dentro de estándar: lo que faltaba era la medición, no la cubierta.
     *
     * Partido en dos, cada número dice una cosa sola y accionable:
     *  - `neumaticos_medicion`: cuántas cubiertas se midieron (¿se hace la
     *    rutina?) — le corresponde al que mide.
     *  - `neumaticos_conformidad`: de las medidas, cuántas están dentro de
     *    estándar (¿cómo está la flota?) — le corresponde a mantenimiento.
     *
     * 🚨 El universo es el del control mensual (`TIPOS_NEUMATICOS_OBLIGATORIOS`:
     * camiones y autoelevadores activos), no todas las cubiertas cargadas: el
     * acoplado y las camionetas se ven en el módulo de Neumáticos pero la
     * rutina mensual no las exige, y meterlas en el denominador es el mismo
     * error que se está corrigiendo. Son 93 cubiertas (85 de camiones + 8 de
     * los dos autoelevadores, que volvieron al alcance el 28/10/2026), no 108.
     */
    const dominiosNeumaticos = new Set(
      ((vehRes.data || []) as Array<{
        dominio: string
        tipo: string | null
        active: boolean | null
      }>)
        .filter(
          (v) =>
            v.active !== false &&
            (TIPOS_NEUMATICOS_OBLIGATORIOS as readonly string[]).includes(v.tipo ?? "camion"),
        )
        .map((v) => v.dominio),
    )
    const enAlcance = new Set(
      ((instaladasRes.data || []) as Array<{ id: string; dominio: string }>)
        .filter((n) => dominiosNeumaticos.has(n.dominio))
        .map((n) => n.id),
    )
    const instaladas = enAlcance.size
    const medPorMes = new Map<
      string,
      Map<string, { prof: number | null; psi: number | null; fecha: string; createdAt: string | null }>
    >()
    for (const m of (medicionesRes.data || []) as unknown as Array<{
      neumatico_id: string
      fecha: string
      profundidad_mm: number | null
      presion_psi: number | null
      created_at: string | null
    }>) {
      const ym = String(m.fecha).slice(0, 7)
      if (!meses.includes(ym)) continue
      if (!enAlcance.has(m.neumatico_id)) continue
      if (!medPorMes.has(ym)) medPorMes.set(ym, new Map())
      const porNeu = medPorMes.get(ym)!
      const prev = porNeu.get(m.neumatico_id)
      // 🚨 Con la misma FECHA hay que desempatar por `created_at`, porque una
      // cubierta se mide y se vuelve a cargar el mismo día. El 13/08/2026 la
      // posición 2DE del AE908DH quedó con dos valores distintos —5,7 y 9,4 mm—
      // cargados con 16 minutos de diferencia: sin desempate el KPI se quedaba
      // con el que devolviera la base primero, que es orden arbitrario. Vale la
      // ÚLTIMA carga, que es la corrección.
      const masNueva =
        !prev ||
        m.fecha > prev.fecha ||
        (m.fecha === prev.fecha && (m.created_at ?? "") > (prev.createdAt ?? ""))
      if (masNueva) {
        porNeu.set(m.neumatico_id, {
          prof: m.profundidad_mm != null ? Number(m.profundidad_mm) : null,
          psi: m.presion_psi != null ? Number(m.presion_psi) : null,
          fecha: m.fecha,
          createdAt: m.created_at,
        })
      }
    }
    // Por mes: cuántas cubiertas del alcance se midieron y cuántas de ésas están
    // dentro de norma. Los umbrales salen de `neumaticos-control`, el mismo
    // módulo que usa la pantalla del chofer.
    const neumaticosMes = new Map<string, { medidas: number; conformes: number }>()
    for (const ym of meses) {
      let medidas = 0
      let conformes = 0
      for (const v of medPorMes.get(ym)?.values() ?? []) {
        if (!medicionCompleta(v.prof, v.psi)) continue
        medidas++
        if (cubiertaConforme(v.prof, v.psi)) conformes++
      }
      neumaticosMes.set(ym, { medidas, conformes })
    }

    return {
      data: {
        cil_tareas: meses.map((ym) => ({ ym, valor: cilPorMes.get(ym) ?? null })),
        cil_defectos_anticipables: meses.map((ym) => ({
          ym,
          valor: ym < INICIO_CHECKLIST ? null : (defectosCilPorMes.get(ym) ?? null),
        })),
        cil_fugas_detectadas: meses.map((ym) => ({ ym, valor: fugasCilPorMes.get(ym) ?? null })),
        fugas_aceite_ruta: meses.map((ym) => ({
          ym,
          valor: ym < INICIO_CHECKLIST ? null : (fugasRutaPorMes.get(ym) ?? 0),
        })),
        combustible_kml: meses.map((ym) => {
          const c = combustible.get(ym)
          return { ym, valor: c && c.litrosConKm > 0 ? c.km / c.litrosConKm : null }
        }),
        co2_flota: meses.map((ym) => {
          const c = combustible.get(ym)
          return { ym, valor: c && c.litros > 0 ? c.litros * CO2_KG_POR_LITRO : null }
        }),
        // Un mes con cargas y sin sospechas vale 0 (es el mejor resultado); sin
        // cargas no hay dato.
        combustible_sin_registrar_l: meses.map((ym) => {
          const c = combustible.get(ym)
          return { ym, valor: c && c.litros > 0 ? sinRegistrarLitros.get(ym) ?? 0 : null }
        }),
        combustible_camiones_sin_carga_7d: meses.map((ym) => ({
          ym,
          valor: ym < INICIO_COMBUSTIBLE ? null : (camionesSinCarga7d.get(ym) ?? null),
          n: ym < INICIO_COMBUSTIBLE ? null : (camionesSinCarga7d.get(ym) ?? null),
          nTotal: esFlotaDeRuta.size,
        })),
        checklist_deteccion: meses.map((ym) => {
          const a = anticipadas.get(ym)
          return {
            ym,
            valor: a && a.total > 0 && ym >= INICIO_CHECKLIST ? (a.conDefecto / a.total) * 100 : null,
            // El denominador viaja con el valor: son las OT correctivas del mes.
            n: a?.total ?? 0,
          }
        }),
        checklist_resolucion: meses.map((ym) => {
          const r = resolucion.get(ym)
          return {
            ym,
            valor: r && r.n > 0 ? r.dias / r.n : null,
            n: r?.n ?? 0,
            excluidos: r?.excluidos ?? 0,
          }
        }),
        inventario_exactitud: meses.map((ym) => ({
          ym,
          valor: exactitud.get(ym) ?? null,
          n: exactitudN.get(ym) ?? null,
        })),
        repuestos_stock_minimo: meses.map((ym) => ({
          ym,
          valor: stockMinimo.get(ym) ?? null,
          n: stockMinimoN.get(ym) ?? null,
        })),
        correctivo_dias_parado: meses.map((ym) => ({
          ym,
          valor: diasParado.get(ym) ?? 0,
        })),
        // Roturas de flota (DPO 2.4): OT correctivas que pararon la unidad o
        // fueron auxilio en ruta. Mes sin correctivas = 0, no null: no romper
        // nada es el resultado buscado.
        roturas_flota: meses.map((ym) => ({
          ym,
          valor: roturasMes.get(ym)?.roturas ?? 0,
          n: roturasMes.get(ym)?.n ?? 0,
        })),
        // Tiempo de servicio en taller: sólo las OT con entrada Y salida cargadas.
        correctivo_tiempo_servicio: meses.map((ym) => {
          const t = tiempoServicioMes.get(ym)
          return { ym, valor: t && t.n > 0 ? t.horas / t.n : null, n: t?.n ?? 0 }
        }),
        // Rechazos por rotura de flota: eventos del mes (n = bultos rechazados).
        rechazos_rotura_flota: meses.map((ym) => ({
          ym,
          valor: rechazosRoturaMes.get(ym)?.eventos ?? 0,
          n: Math.round(rechazosRoturaMes.get(ym)?.bultos ?? 0),
        })),
        // Mes sin presupuesto cargado = null (sin dato), no 0 %: no haber
        // cargado el mes no es lo mismo que haber gastado lo previsto.
        presupuesto_desvio: meses.map((ym) => {
          const p = presupMes.get(ym)
          return {
            ym,
            valor:
              p && p.presupuestado > 0
                ? ((p.real - p.presupuestado) / p.presupuestado) * 100
                : null,
          }
        }),
        // Cuántas de las cubiertas medidas están dentro de norma. Mes sin
        // ninguna medición = null (sin dato), no 0 %: no medir no es lo mismo
        // que estar fuera de norma — eso lo dice `neumaticos_medicion`.
        neumaticos_conformidad: meses.map((ym) => {
          const c = neumaticosMes.get(ym)
          return {
            ym,
            valor: c && c.medidas > 0 ? (c.conformes / c.medidas) * 100 : null,
            n: c?.medidas ?? 0,
          }
        }),
        // Trazabilidad de egresos de pañol (DPO 2.3). Mes anterior al vínculo
        // = null: no se puede exigir lo que la app no permitía hacer.
        repuestos_trazabilidad: meses.map((ym) => {
          const t = trazaMes.get(ym)
          return {
            ym,
            valor: t && t.total > 0 ? (t.vinculados / t.total) * 100 : null,
            n: t?.vinculados ?? 0,
            nTotal: t?.total ?? 0,
          }
        }),
        // Pedidos demorados por piezas (DPO 2.3 / R2.3.3): días promedio que
        // esperó la pieza cada pedido del mes. Mes sin pedidos = null.
        repuestos_demora_pieza: meses.map((ym) => {
          const d = demoraMes.get(ym)
          return {
            ym,
            valor: d && d.n > 0 ? d.dias / d.n : null,
            n: d?.n ?? 0,
          }
        }),
        // Capital inmovilizado en el pañol (DPO 2.3 / R2.3.3): es una foto de
        // hoy, por eso va sólo en el mes en curso; los meses cerrados salen de
        // los snapshots del cron. Sin precios cargados = null.
        valor_stock_panol: meses.map((ym) => ({
          ym,
          valor: ym === mesActual ? valorPanol : null,
          n: ym === mesActual ? itemsConPrecio : null,
        })),
        /**
         * Desgaste de cubiertas en mm por cada 1.000 km (DPO 3.4).
         *
         * 🚨 NO es un número mensual y por eso va sólo en el mes en curso: sale
         * de una recta ajustada sobre TODAS las rondas del programa. Con dos o
         * tres rondas la pendiente todavía se mueve con el ruido del calibre,
         * así que la serie mes a mes mostraría un zigzag que no es desgaste.
         * `promedioPonderado` devuelve null hasta juntar `MIN_KM_TRAMO`, que es
         * la forma honesta de decir "todavía no hay número".
         */
        neumaticos_desgaste: meses.map((ym) => ({
          ym,
          valor: ym === mesActual ? (tasa?.mmPorMilKm ?? null) : null,
          n: ym === mesActual ? (tasa?.cubiertas ?? 0) : null,
          // 🚨 Sin nTotal: `n` son cubiertas y el universo NO son los km del
          // ajuste. Cuando iba `kmMedidos` acá, la tarjeta imprimía
          // "(n=32 de 235.196 cubiertas en el ajuste)".
          nTotal: null,
        })),
        // Cuánto de la rutina mensual se cumplió.
        neumaticos_medicion: meses.map((ym) => {
          const c = neumaticosMes.get(ym)
          return {
            ym,
            valor: instaladas > 0 ? ((c?.medidas ?? 0) / instaladas) * 100 : null,
            n: c?.medidas ?? 0,
            nTotal: instaladas,
          }
        }),
        /**
         * Lo que pidió el auditor: el gasto de goma normalizado por kilómetro.
         *
         * `n` y `nTotal` viajan con el valor para que la tarjeta pueda mostrar
         * de dónde sale el número: pesos acumulados del año y km acumulados del
         * mismo tramo. Sin eso, un $/1.000 km es un número sin auditoría.
         */
        neumaticos_gasto_km: meses.map((ym) => ({
          ym,
          valor: gastoPor1000Km(lineasGasto, ym, kmAnioAlMes.get(ym) ?? 0),
          n: Math.round(gastoAcumuladoAlMes(lineasGasto, ym)),
          nTotal: Math.round(kmAnioAlMes.get(ym) ?? 0),
        })),
      },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== DETALLE DE UN PI ====================

/**
 * PIs cuyo número no se puede auditar desde ninguna otra solapa: no hay una
 * pantalla que liste las OT correctivas con su defecto previo, ni los planes
 * con el tiempo que tardó cada uno, ni las filas de repuesto que vincularon.
 * Para el resto la tarjeta navega a la solapa donde el dato ya está.
 */
export type FlotaKpiConDetalle =
  | "checklist_deteccion"
  | "checklist_resolucion"
  | "repuestos_trazabilidad"
  | "inventario_exactitud"
  | "repuestos_stock_minimo"
  | "presupuesto_desvio"
  | "cil_fugas_detectadas"
  | "fugas_aceite_ruta"

export interface FilaDetalleKpi {
  /** Qué es la fila: "OT 1768", "AF028YB", … */
  titulo: string
  /** Contexto de la fila (unidad, defecto, descripción del repuesto). */
  subtitulo: string | null
  fecha: string | null
  /**
   * `true` = la fila suma al numerador; `false` = está en el denominador y no
   * suma; `null` = quedó fuera de los dos (dato inválido).
   */
  cuenta: boolean | null
  /** Por qué cuenta o por qué no, en una línea. */
  motivo: string
  /** Valor propio de la fila cuando el PI promedia (días de resolución). */
  valor: number | null
}

export interface DetalleKpi {
  kpi: FlotaKpiConDetalle
  ym: string
  numerador: number
  denominador: number
  excluidos: number
  filas: FilaDetalleKpi[]
}

const MES_MS_DIA = 86_400_000

/** Primer día del mes siguiente, para acotar los rangos por fecha. */
function finDeMes(ym: string): string {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  const d = new Date(y, m, 1)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`
}

/**
 * Las filas detrás del número de un PI, para el mes pedido.
 *
 * 🚨 Rehace el mismo cálculo que `getFlotaKpiSeriesExtra` en vez de guardarlo:
 * si los dos caminos divergen, el detalle deja de explicar la tarjeta y pasa a
 * ser una segunda versión de la verdad. Por eso comparten los criterios
 * (`DETECCION_VENTANA_DIAS`, `CATEGORIAS_POR_RUBRO`, `INICIO_TRAZABILIDAD`) y
 * el numerador/denominador que devuelve tienen que dar el mismo porcentaje.
 *
 * Se llama on-demand al abrir la tarjeta, no en el `Promise.all` de la página:
 * son tres consultas más y la pantalla ya carga 30 acciones.
 */
export async function getFlotaKpiDetalle(
  kpi: FlotaKpiConDetalle,
  ym: string,
): Promise<{ data: DetalleKpi } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    if (!/^\d{4}-\d{2}$/.test(ym)) return { error: "Mes inválido" }
    const desde = `${ym}-01`
    const hasta = finDeMes(ym)

    if (kpi === "checklist_deteccion") {
      // Defectos desde 15 días antes del mes: una correctiva del día 3 puede
      // estar anticipada por un defecto del mes anterior.
      const d0 = new Date(`${desde}T00:00:00`)
      d0.setDate(d0.getDate() - DETECCION_VENTANA_DIAS)
      const inicioDefectos = `${d0.getFullYear()}-${pad2(d0.getMonth() + 1)}-${pad2(d0.getDate())}`

      const [otRes, defRes, itemsRes] = await Promise.all([
        supabase
          .from("mantenimiento_realizados")
          .select("id, numero_ot, dominio, fecha, rubro, observaciones")
          .eq("tipo", "correctivo")
          .neq("estado", "cancelado")
          .gte("fecha", desde)
          .lt("fecha", hasta)
          .order("fecha", { ascending: true }),
        supabase
          .from("checklist_respuestas")
          .select("item_id, cv:checklist_vehiculos!inner(fecha, dominio)")
          .not("valor", "in", '("ok","bueno")')
          .gte("cv.fecha", inicioDefectos)
          .lt("cv.fecha", hasta),
        supabase.from("checklist_items").select("id, nombre, categoria"),
      ])
      if (otRes.error) return { error: otRes.error.message }
      if (defRes.error) return { error: defRes.error.message }
      if (itemsRes.error) return { error: itemsRes.error.message }

      const items = new Map(
        ((itemsRes.data || []) as ItemChecklist[]).map((i) => [i.id, i]),
      )
      const porDominio = new Map<
        string,
        Array<{ fecha: string; nombre: string; categoria: string | null }>
      >()
      for (const r of (defRes.data || []) as unknown as Array<{
        item_id: string | null
        cv: { fecha: string; dominio: string } | null
      }>) {
        if (!r.cv) continue
        const it = r.item_id ? items.get(r.item_id) : undefined
        const arr = porDominio.get(r.cv.dominio) ?? []
        arr.push({
          fecha: r.cv.fecha,
          nombre: it?.nombre ?? "defecto sin ítem",
          categoria: it?.categoria ?? null,
        })
        porDominio.set(r.cv.dominio, arr)
      }
      for (const arr of porDominio.values()) arr.sort((a, b) => b.fecha.localeCompare(a.fecha))

      const declaradas = await otsDeclaradasPorPlan(supabase)
      const filas: FilaDetalleKpi[] = []
      let numerador = 0
      for (const ot of (otRes.data || []) as Array<{
        id: string
        numero_ot: number | null
        dominio: string
        fecha: string
        rubro: string | null
        observaciones: string | null
      }>) {
        const tOt = new Date(`${ot.fecha}T00:00:00`).getTime()
        const admitidas = CATEGORIAS_POR_RUBRO[ot.rubro ?? "general"] ?? null
        const declarada = declaradas.has(ot.id)
        const match = (porDominio.get(ot.dominio) ?? []).find((d) => {
          const t = new Date(`${d.fecha}T00:00:00`).getTime()
          if (!(t <= tOt && tOt - t <= DETECCION_VENTANA_DIAS * MES_MS_DIA)) return false
          return admitidas === null || admitidas.includes(d.categoria ?? "")
        })
        if (declarada || match) numerador++
        filas.push({
          titulo: ot.numero_ot ? `OT ${ot.numero_ot}` : "OT sin número",
          subtitulo: `${ot.dominio}${ot.observaciones ? ` — ${ot.observaciones}` : ""}`,
          fecha: ot.fecha,
          cuenta: declarada || Boolean(match),
          motivo: declarada
            ? "Vinculada desde el plan de acción del checklist"
            : match
              ? `Anticipada: "${match.nombre}" el ${match.fecha}`
              : admitidas
                ? `Sin defecto de ${admitidas.join("/")} en los ${DETECCION_VENTANA_DIAS} días previos`
                : `Sin defecto de checklist en los ${DETECCION_VENTANA_DIAS} días previos`,
          valor: null,
        })
      }
      return {
        data: { kpi, ym, numerador, denominador: filas.length, excluidos: 0, filas },
      }
    }

    if (kpi === "checklist_resolucion") {
      const { data: planes, error } = await supabase
        .from("checklist_planes_accion")
        .select("respuesta_id, descripcion, created_at, updated_at, resuelto_at")
        .eq("estado", "resuelto")
        .gte("updated_at", `${desde}T00:00:00`)
      if (error) return { error: error.message }

      // Mismo filtro de mes que la serie: cuenta el mes del CIERRE real.
      const delMes = (planes || []).filter(
        (p) => (p.resuelto_at ?? p.updated_at).slice(0, 7) === ym,
      )
      const ids = [...new Set(delMes.map((p) => p.respuesta_id).filter(Boolean))] as string[]
      const ctx = new Map<
        string,
        { hora: string | null; fecha: string; dominio: string; item: string }
      >()
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error: e2 } = await supabase
          .from("checklist_respuestas")
          .select(
            "id, item:checklist_items(nombre), cv:checklist_vehiculos!inner(fecha, hora, dominio)",
          )
          .in("id", ids.slice(i, i + 200))
        if (e2) return { error: e2.message }
        for (const r of (data || []) as unknown as Array<{
          id: string
          item: { nombre: string } | null
          cv: { fecha: string; hora: string | null; dominio: string } | null
        }>) {
          if (r.cv) {
            ctx.set(r.id, {
              hora: r.cv.hora,
              fecha: r.cv.fecha,
              dominio: r.cv.dominio,
              item: r.item?.nombre ?? "—",
            })
          }
        }
      }

      const filas: FilaDetalleKpi[] = []
      let suma = 0
      let n = 0
      let excluidos = 0
      for (const p of delMes) {
        const c = p.respuesta_id ? ctx.get(p.respuesta_id) : undefined
        const fin = p.resuelto_at ?? p.updated_at
        const horas = horasEntre(c?.hora ?? null, fin)
        if (horas == null) excluidos++
        else {
          suma += horas / 24
          n++
        }
        filas.push({
          titulo: c?.dominio ?? "—",
          subtitulo: `${c?.item ?? "—"}${p.descripcion ? ` — ${p.descripcion}` : ""}`,
          fecha: c?.fecha ?? fin.slice(0, 10),
          cuenta: horas == null ? null : true,
          motivo:
            horas == null
              ? "Sin hora de checklist: no hay T0 medible, queda excluido"
              : `Observado ${c?.fecha} · cerrado ${fin.slice(0, 10)}`,
          valor: horas == null ? null : horas / 24,
        })
      }
      filas.sort((a, b) => (b.valor ?? -1) - (a.valor ?? -1))
      return {
        // Sin redondear: el panel divide numerador/denominador y tiene que dar
        // exactamente el mismo número que la tarjeta.
        data: { kpi, ym, numerador: suma, denominador: n, excluidos, filas },
      }
    }

    if (kpi === "presupuesto_desvio") {
      /**
       * El detalle del desvío es la lista de rubros del mes con lo
       * presupuestado, lo gastado y la diferencia en plata.
       *
       * `cuenta` marca los que se pasaron: son los que hay que explicar. El
       * orden es por diferencia en PESOS y no por porcentaje, por lo mismo que
       * el total se calcula sobre la suma — lo que duele es la plata.
       */
      const { data, error } = await supabase
        .from("presupuestos_tareas")
        .select("rubro, monto_presupuestado, monto_real, descripcion, estado")
        .eq("anio", Number(ym.slice(0, 4)))
        .eq("mes", Number(ym.slice(5, 7)))
      if (error) return { error: error.message }

      type Fila = {
        rubro: string | null
        monto_presupuestado: number | null
        monto_real: number | null
        descripcion: string | null
        estado: string | null
      }
      const deFlota = ((data || []) as unknown as Fila[]).filter((t) => esRubroDeFlota(t.rubro))
      let presupuestado = 0
      let real = 0
      const filas: FilaDetalleKpi[] = deFlota
        .map((t) => {
          const p = Number(t.monto_presupuestado ?? 0)
          const r = Number(t.monto_real ?? 0)
          presupuestado += p
          real += r
          const dif = r - p
          const pct = p > 0 ? (dif / p) * 100 : null
          return {
            titulo: t.rubro ?? "sin rubro",
            subtitulo:
              `Presupuestado ${fmtPesos(p)} · Real ${fmtPesos(r)}` +
              (t.descripcion ? ` — ${t.descripcion}` : ""),
            fecha: null,
            // "Cuenta" = se pasó del presupuesto. Es el que hay que explicar.
            cuenta: dif > 0,
            motivo:
              p === 0
                ? "Gasto no presupuestado para este mes"
                : dif > 0
                  ? `Se pasó ${fmtPesos(dif)} (${pct!.toFixed(0)} %)`
                  : `Dentro del presupuesto, ${fmtPesos(-dif)} por debajo`,
            valor: dif,
          }
        })
        .sort((a, b) => (b.valor ?? 0) - (a.valor ?? 0))

      return {
        data: {
          kpi,
          ym,
          numerador: Math.round(real),
          denominador: Math.round(presupuestado),
          excluidos: 0,
          filas,
        },
      }
    }

    if (kpi === "cil_fugas_detectadas") {
      // Todos los controles de aceite del mes: los hallazgos suman, los «OK»
      // quedan a la vista como denominador (son la prueba de que se controló).
      // Se traen 3 meses para marcar las unidades reincidentes.
      const d0 = new Date(`${desde}T00:00:00`)
      d0.setMonth(d0.getMonth() - 2)
      const desdeReinc = `${d0.getFullYear()}-${pad2(d0.getMonth() + 1)}-01`
      const { data, error } = await supabase
        .from("mantenimiento_cil")
        .select(
          "id, fecha, dominio, operario, descripcion, aceite_nivel, aceite_litros, aceite_circuito, perdida_detectada, perdida_ubicacion, mantenimiento_id, origen",
        )
        .gte("fecha", desdeReinc)
        .lt("fecha", hasta)
        .order("fecha", { ascending: true })
      if (error) {
        if (error.code === "42703")
          return { error: "Falta aplicar la migración del control de aceite (APLICAR_EN_PAMPEANA_CIL_ACEITE.sql)." }
        return { error: error.message }
      }
      type Fila = FilaCilAceite & { operario: string; descripcion: string | null; origen: string | null }
      const todas = (data || []) as unknown as Fila[]
      const reincidentes = dominiosReincidentes(controlesAceite(todas).hallazgos)
      const { controles, hallazgos } = controlesAceite(todas.filter((f) => String(f.fecha) >= desde))
      const esHallazgo = new Set(hallazgos)
      const filas: FilaDetalleKpi[] = controles.map((c) => {
        const f = c as Fila
        const hallazgo = esHallazgo.has(c)
        const partes = [resumenAceite(c), f.operario]
        if (f.origen === "backfill") partes.push("estructurado desde la descripción")
        return {
          titulo: c.dominio,
          subtitulo: partes.filter(Boolean).join(" · "),
          fecha: String(c.fecha),
          cuenta: hallazgo,
          motivo: !hallazgo
            ? "Control hecho, sin hallazgo"
            : c.mantenimiento_id
              ? "Hallazgo con OT correctiva vinculada"
              : reincidentes.has(c.dominio)
                ? "Hallazgo REINCIDENTE (2 meses o más en 3): corresponde 5 Porqués"
                : "Hallazgo sin OT todavía",
          // `valor` lo pinta la tarjeta como días: los litros ya van en el subtítulo.
          valor: null,
        }
      })
      return {
        data: { kpi, ym, numerador: hallazgos.length, denominador: controles.length, excluidos: 0, filas },
      }
    }

    if (kpi === "fugas_aceite_ruta") {
      // Desde 7 días antes: un reporte del día 2 puede ser la continuación de
      // una fuga que arrancó el mes anterior (y entonces no es un evento nuevo).
      const d0 = new Date(`${desde}T00:00:00`)
      d0.setDate(d0.getDate() - 7)
      const desdeEv = `${d0.getFullYear()}-${pad2(d0.getMonth() + 1)}-${pad2(d0.getDate())}`
      const { data, error } = await supabase
        .from("checklist_respuestas")
        .select("valor, comentario, item:checklist_items!inner(nombre), cv:checklist_vehiculos!inner(fecha, dominio)")
        .not("valor", "in", '("ok","bueno")')
        .gte("cv.fecha", desdeEv)
        .lt("cv.fecha", hasta)
      if (error) return { error: error.message }
      const reportes = ((data || []) as unknown as Array<{
        valor: string
        comentario: string | null
        item: { nombre: string } | null
        cv: { fecha: string; dominio: string } | null
      }>)
        .filter((r) => r.cv && r.item && esItemAceiteChecklist(r.item.nombre))
        .map((r) => ({
          fecha: r.cv!.fecha,
          dominio: r.cv!.dominio,
          item: r.item!.nombre,
          valor: r.valor,
          comentario: r.comentario,
        }))
      const filas: FilaDetalleKpi[] = eventosFuga(reportes)
        .filter((ev) => ev.hasta >= desde)
        .map((ev) => {
          const delMes = ev.desde >= desde
          return {
            titulo: ev.dominio,
            subtitulo:
              `${ev.items.join(" / ")} · ${ev.reportes} reporte${ev.reportes === 1 ? "" : "s"}` +
              (ev.desde !== ev.hasta ? ` (${ev.desde.split("-").reverse().join("/")} a ${ev.hasta.split("-").reverse().join("/")})` : "") +
              (ev.comentario ? ` · «${ev.comentario}»` : ""),
            fecha: ev.desde,
            cuenta: delMes,
            motivo: delMes
              ? "Pérdida que llegó al checklist: el CIL no la anticipó"
              : "Sigue una fuga que empezó el mes anterior: ya contó allá",
            valor: null,
          }
        })
      const numerador = filas.filter((f) => f.cuenta).length
      return { data: { kpi, ym, numerador, denominador: numerador, excluidos: filas.length - numerador, filas } }
    }

    if (kpi === "inventario_exactitud" || kpi === "repuestos_stock_minimo") {
      // Último conteo del mes, ítem por ítem, con la causa de cada diferencia.
      const { data: conteos, error: cErr } = await supabase
        .from("mantenimiento_conteos")
        .select("id, fecha, realizado_por")
        .gte("fecha", desde)
        .lt("fecha", hasta)
        .order("fecha", { ascending: false })
        .limit(1)
      if (cErr) return { error: cErr.message }
      const conteo = (conteos || [])[0] as { id: string; fecha: string; realizado_por: string } | undefined
      if (!conteo) return { data: { kpi, ym, numerador: 0, denominador: 0, excluidos: 0, filas: [] } }
      const leer = (cols: string) =>
        supabase.from("mantenimiento_conteo_items").select(cols).eq("conteo_id", conteo.id)
      let { data: items, error: iErr } = await leer(
        "stock_sistema, stock_contado, causa, nota, repuesto:mantenimiento_repuestos(nombre, stock_min)"
      )
      if (iErr && (iErr.code === "42703" || iErr.code === "PGRST204")) {
        ;({ data: items, error: iErr } = await leer(
          "stock_sistema, stock_contado, repuesto:mantenimiento_repuestos(nombre, stock_min)"
        ))
      }
      if (iErr) return { error: iErr.message }
      const filas: FilaDetalleKpi[] = []
      let numerador = 0
      let excluidos = 0
      for (const it of (items || []) as unknown as Array<{
        stock_sistema: number
        stock_contado: number
        causa?: CausaDiferencia | null
        nota?: string | null
        repuesto: { nombre: string; stock_min: number | null } | null
      }>) {
        const sistema = Number(it.stock_sistema)
        const contado = Number(it.stock_contado)
        const nombre = it.repuesto?.nombre ?? "(repuesto eliminado)"
        if (kpi === "inventario_exactitud") {
          const ok = sistema === contado
          if (ok) numerador++
          const causa = it.causa ? CAUSA_DIFERENCIA_LABEL[it.causa] : null
          filas.push({
            titulo: nombre,
            subtitulo: `Sistema ${sistema} · contado ${contado}`,
            fecha: conteo.fecha,
            cuenta: ok,
            motivo: ok
              ? "Sin diferencia"
              : `Diferencia ${contado - sistema > 0 ? "+" : ""}${contado - sistema}${causa ? ` — ${causa}` : " — sin causa cargada"}${it.nota ? `: ${it.nota}` : ""}`,
            valor: contado - sistema,
          })
        } else {
          const min = Number(it.repuesto?.stock_min ?? 0)
          if (!(min > 0)) {
            excluidos++
            filas.push({
              titulo: nombre,
              subtitulo: `Contado ${contado} · sin mínimo definido`,
              fecha: conteo.fecha,
              cuenta: null,
              motivo: "Sin mínimo definido: no tiene regla que cumplir (definirlo es parte del alta, SOP 7.1)",
              valor: null,
            })
            continue
          }
          const cumple = contado >= min
          if (cumple) numerador++
          filas.push({
            titulo: nombre,
            subtitulo: `Contado ${contado} · mínimo ${min}`,
            fecha: conteo.fecha,
            cuenta: cumple,
            motivo: cumple ? "En o por encima del mínimo" : `FUERA: ${min - contado} por debajo del mínimo`,
            valor: contado - min,
          })
        }
      }
      return {
        data: { kpi, ym, numerador, denominador: filas.length - excluidos, excluidos, filas },
      }
    }

    // repuestos_trazabilidad (fórmula del 04/11/2026): cada egreso del pañol
    // del mes y si nació de una OT / plan del checklist o se cargó a mano.
    const [movRes, vincOtRes, vincPlanRes] = await Promise.all([
      supabase
        .from("mantenimiento_repuestos_movimientos")
        .select("id, fecha, cantidad, motivo, repuesto:mantenimiento_repuestos(nombre)")
        .eq("tipo", "egreso")
        .gte("fecha", desde)
        .lt("fecha", hasta),
      supabase
        .from("mantenimiento_realizado_repuestos")
        .select("movimiento_id, ot:mantenimiento_realizados(numero_ot, dominio)")
        .not("movimiento_id", "is", null),
      supabase
        .from("checklist_planes_accion")
        .select("movimiento_id")
        .not("movimiento_id", "is", null),
    ])
    if (movRes.error) return { error: movRes.error.message }
    const origen = new Map<string, string>()
    for (const r of (vincOtRes.data || []) as unknown as Array<{
      movimiento_id: string | null
      ot: { numero_ot: string | null; dominio: string } | null
    }>) {
      if (r.movimiento_id)
        origen.set(r.movimiento_id, `OT${r.ot?.numero_ot ? ` ${r.ot.numero_ot}` : ""}${r.ot?.dominio ? ` · ${r.ot.dominio}` : ""}`)
    }
    for (const r of (vincPlanRes.data || []) as Array<{ movimiento_id: string | null }>) {
      if (r.movimiento_id && !origen.has(r.movimiento_id)) origen.set(r.movimiento_id, "Plan de acción del checklist")
    }

    const filas: FilaDetalleKpi[] = []
    let numerador = 0
    let excluidos = 0
    for (const m of (movRes.data || []) as unknown as Array<{
      id: string
      fecha: string
      cantidad: number
      motivo: string | null
      repuesto: { nombre: string } | null
    }>) {
      if (m.fecha < INICIO_TRAZABILIDAD) continue
      const nombre = m.repuesto?.nombre ?? "(repuesto eliminado)"
      if (esAjusteConteo(m.motivo)) {
        excluidos++
        filas.push({
          titulo: nombre,
          subtitulo: `−${Number(m.cantidad)} · ${m.motivo}`,
          fecha: m.fecha,
          cuenta: null,
          motivo: "Ajuste por conteo: no es un consumo",
          valor: null,
        })
        continue
      }
      const vinc = origen.get(m.id)
      if (vinc) numerador++
      filas.push({
        titulo: nombre,
        subtitulo: `−${Number(m.cantidad)} · ${m.motivo ?? "sin motivo"}`,
        fecha: m.fecha,
        cuenta: Boolean(vinc),
        motivo: vinc
          ? `Salió contra un trabajo: ${vinc}`
          : "Egreso cargado a mano: descuenta stock pero no dice contra qué trabajo ni unidad",
        valor: null,
      })
    }
    filas.sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""))
    return {
      data: { kpi, ym, numerador, denominador: filas.length - excluidos, excluidos, filas },
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== SNAPSHOTS ====================

// Fotos mensuales de los KPIs sin histórico (las escribe el cron
// /api/vehiculos/flota-kpi-cron). El tablero las usa como serie de meses
// cerrados; el mes en curso se calcula en vivo.
export interface FlotaKpiSnapshot {
  kpi: string
  year: number
  mes: number
  valor: number | null
}

export async function getFlotaKpiSnapshots(): Promise<
  { data: FlotaKpiSnapshot[] } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const { data, error } = await supabase
      .from("flota_kpi_snapshots")
      .select("kpi, year, mes, valor")
    if (error) return { error: error.message }
    return { data: (data || []) as FlotaKpiSnapshot[] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== PLANES ====================

export async function getFlotaPlanes(): Promise<
  { data: FlotaPlanConItems[] } | { error: string }
> {
  try {
    await requireAuth()
    const supabase = await createClient()
    const [planRes, itemRes] = await Promise.all([
      supabase
        .from("flota_plan_accion")
        .select("*")
        .order("year", { ascending: false })
        .order("mes", { ascending: false }),
      supabase
        .from("flota_plan_accion_items")
        .select("*")
        .order("orden", { ascending: true }),
    ])
    if (planRes.error) return { error: planRes.error.message }
    if (itemRes.error) return { error: itemRes.error.message }

    const items = (itemRes.data || []) as FlotaPlanAccionItem[]
    const itemsByPlan = new Map<string, FlotaPlanAccionItem[]>()
    for (const it of items) {
      if (!itemsByPlan.has(it.plan_id)) itemsByPlan.set(it.plan_id, [])
      itemsByPlan.get(it.plan_id)!.push(it)
    }
    const planes = ((planRes.data || []) as FlotaPlanAccion[]).map((p) => ({
      ...p,
      items: itemsByPlan.get(p.id) || [],
    }))
    return { data: planes }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function createFlotaPlan(input: {
  kpi: FlotaKpi
  mes: number
  year: number
  valorMes: number | null
  metaMes: number | null
  causaRaiz: string
  items: Array<{ accion: string; responsable: string; fechaCompromiso: string }>
}): Promise<{ data: FlotaPlanAccion } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const { data: plan, error: errPlan } = await supabase
      .from("flota_plan_accion")
      .insert({
        kpi: input.kpi,
        mes: input.mes,
        year: input.year,
        valor_mes: input.valorMes,
        meta_mes: input.metaMes,
        causa_raiz: input.causaRaiz.trim(),
        estado: "abierto" as PlanFlotaEstado,
        created_by: profile.id,
      })
      .select("*")
      .single()
    if (errPlan) return { error: errPlan.message }

    if (input.items.length > 0) {
      const payload = input.items.map((it, idx) => ({
        plan_id: plan.id,
        accion: it.accion.trim(),
        responsable: it.responsable.trim(),
        fecha_compromiso: it.fechaCompromiso,
        estado: "pendiente" as PlanFlotaItemEstado,
        orden: idx,
      }))
      const { error: errItems } = await supabase
        .from("flota_plan_accion_items")
        .insert(payload)
      if (errItems) {
        await supabase.from("flota_plan_accion").delete().eq("id", plan.id)
        return { error: errItems.message }
      }
    }

    return { data: plan as FlotaPlanAccion }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function cerrarFlotaPlan(
  id: string,
  resultadoCierre: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase
      .from("flota_plan_accion")
      .update({
        estado: "cerrado" as PlanFlotaEstado,
        fecha_cierre: new Date().toISOString().slice(0, 10),
        resultado_cierre: resultadoCierre.trim(),
      })
      .eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function deleteFlotaPlan(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin"])
    const supabase = await createClient()
    const { error } = await supabase.from("flota_plan_accion").delete().eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== ITEMS ====================

export async function addFlotaPlanItem(input: {
  planId: string
  accion: string
  responsable: string
  fechaCompromiso: string
}): Promise<{ data: FlotaPlanAccionItem } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()

    const { count } = await supabase
      .from("flota_plan_accion_items")
      .select("*", { count: "exact", head: true })
      .eq("plan_id", input.planId)

    const { data, error } = await supabase
      .from("flota_plan_accion_items")
      .insert({
        plan_id: input.planId,
        accion: input.accion.trim(),
        responsable: input.responsable.trim(),
        fecha_compromiso: input.fechaCompromiso,
        estado: "pendiente" as PlanFlotaItemEstado,
        orden: count ?? 0,
      })
      .select("*")
      .single()
    if (error) return { error: error.message }

    // Plan con items en marcha: pasa de abierto a en_progreso.
    await supabase
      .from("flota_plan_accion")
      .update({ estado: "en_progreso" as PlanFlotaEstado })
      .eq("id", input.planId)
      .eq("estado", "abierto")

    return { data: data as FlotaPlanAccionItem }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function updateFlotaPlanItem(input: {
  id: string
  estado?: PlanFlotaItemEstado
  observaciones?: string | null
}): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const update: Record<string, unknown> = {}
    if (input.estado !== undefined) {
      update.estado = input.estado
      update.fecha_completado =
        input.estado === "completado" ? new Date().toISOString().slice(0, 10) : null
    }
    if (input.observaciones !== undefined) update.observaciones = input.observaciones
    const { error } = await supabase
      .from("flota_plan_accion_items")
      .update(update)
      .eq("id", input.id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function deleteFlotaPlanItem(
  id: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    const { error } = await supabase
      .from("flota_plan_accion_items")
      .delete()
      .eq("id", id)
    if (error) return { error: error.message }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

// ==================== AVANCES DE LOS PLANES (seguimiento) ====================
//
// El plan tenía causa raíz, acciones y cierre, pero nada en el medio: un plan
// abierto hace dos meses no decía si alguien lo estaba atendiendo. Acá va el
// comentario de avance con hasta dos fotos (opcionales).
//
// 🚨 Las fotos van al bucket `mantenimiento-evidencias`, el mismo de las
// facturas y los residuos: ya existe y ya tiene policies.

export interface FlotaPlanAvance {
  id: string
  plan_id: string
  /** Acción del plan a la que pertenece el comentario. null = general. */
  item_id: string | null
  comentario: string | null
  archivos: ArchivoAvance[]
  autor_id: string | null
  autor_nombre: string | null
  created_at: string
}

/** Tope de fotos por avance: lo pedido fue "1 o 2, optativas". */
const MAX_FOTOS_AVANCE = 2

export async function listarAvancesFlotaPlan(
  planId: string
): Promise<{ data: FlotaPlanAvance[] } | { error: string }> {
  try {
    await requireAuth()
    const supabase = await createClient()
    if (!planId) return { error: "ID de plan inválido" }

    const { data, error } = await supabase
      .from("flota_plan_avances")
      .select("*, autor:profiles!flota_plan_avances_autor_id_fkey(id, nombre)")
      .eq("plan_id", planId)
      .order("created_at", { ascending: false })

    // La tabla se crea con la migración 20261103150000: hasta que se corra, el
    // panel muestra el aviso en vez de un error rojo.
    if (error) {
      if (error.code === "PGRST205" || error.code === "42P01") return { data: [] }
      return { error: error.message }
    }

    const avances = ((data ?? []) as unknown as Array<Record<string, unknown>>).map(
      (row) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = row as any
        return {
          id: r.id as string,
          plan_id: r.plan_id as string,
          item_id: (r.item_id ?? null) as string | null,
          comentario: (r.comentario ?? null) as string | null,
          archivos: archivosDeFila(r),
          autor_id: (r.autor_id ?? null) as string | null,
          autor_nombre: (r.autor?.nombre ?? null) as string | null,
          created_at: r.created_at as string,
        }
      }
    )
    return { data: avances }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function agregarAvanceFlotaPlan(
  planId: string,
  formData: FormData
): Promise<{ success: true } | { error: string }> {
  try {
    const profile = await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    if (!planId) return { error: "ID de plan inválido" }

    const comentario = String(formData.get("comentario") ?? "").trim() || null
    const itemId = String(formData.get("item_id") ?? "").trim() || null
    const files = archivosDelForm(formData)
    if (files.length > MAX_FOTOS_AVANCE) {
      return { error: `Hasta ${MAX_FOTOS_AVANCE} fotos por comentario` }
    }
    if (!comentario && files.length === 0) {
      return { error: "Escribí un comentario o adjuntá una foto" }
    }

    let archivos: ArchivoAvance[] = []
    if (files.length > 0) {
      const subida = await subirArchivosAvance(
        supabase,
        BUCKET_EVIDENCIAS_FLOTA,
        `planes-flota/${planId}`,
        files
      )
      if ("error" in subida) return { error: subida.error }
      archivos = subida.archivos
    }

    const { error } = await supabase.from("flota_plan_avances").insert({
      plan_id: planId,
      item_id: itemId,
      comentario,
      ...columnasArchivos(archivos),
      autor_id: profile.id,
    })

    if (error) {
      // Si la fila no entra, no dejamos las fotos huérfanas en el bucket.
      if (archivos.length > 0) {
        await supabase.storage
          .from(BUCKET_EVIDENCIAS_FLOTA)
          .remove(archivos.map((a) => a.path))
      }
      return { error: error.message }
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}

export async function eliminarAvanceFlotaPlan(
  avanceId: string
): Promise<{ success: true } | { error: string }> {
  try {
    await requireRole(["admin", "supervisor"])
    const supabase = await createClient()
    if (!avanceId) return { error: "ID de avance inválido" }

    const { data, error } = await supabase
      .from("flota_plan_avances")
      .delete()
      .eq("id", avanceId)
      .select("*")
      .single()
    if (error) return { error: error.message }

    const paths = archivosDeFila(data as Record<string, unknown>).map((a) => a.path)
    if (paths.length > 0) {
      await supabase.storage.from(BUCKET_EVIDENCIAS_FLOTA).remove(paths)
    }
    return { success: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Error desconocido" }
  }
}
