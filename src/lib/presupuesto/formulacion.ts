/**
 * Formulación del presupuesto por paquete.
 *
 * Paquetes = las 6 áreas de la RACI del SOP «Formulación del Presupuesto MRP»
 * (Rev 10) más Acarreo, que es un paquete aparte de Depósito y lo carga el JDL
 * (decisión de Sebastián, 15/12/2026).
 *
 * Cada dueño carga P × Q mes a mes de los rubros de su área, con el mismo
 * esquema que las hojas «<ÁREA> PXQ mrp» del Excel de presupuesto: un
 * rubro (cuenta del EERR) se abre en líneas de detalle, cada una con su P y su
 * Q por mes.
 *
 * Sin "use server": lo usan el cliente y las actions.
 */

export const AREAS = [
  "administracion",
  "ventas",
  "rrhh",
  "deposito",
  "flota",
  "entrega",
  "acarreo",
] as const

export type AreaPresupuesto = (typeof AREAS)[number]

export const AREA_LABELS: Record<AreaPresupuesto, string> = {
  administracion: "Administración",
  ventas: "Ventas",
  rrhh: "RRHH",
  deposito: "Depósito",
  flota: "Flota",
  entrega: "Entrega",
  acarreo: "Acarreo",
}

/** Hojas del Excel 2026 que cubre cada paquete (para orientar al dueño). */
export const AREA_HOJAS_EXCEL: Record<AreaPresupuesto, string> = {
  administracion: "ADMINISTRACION PXQ",
  ventas: "VENTAS PXQ mrp + volumen del CUADRO DE RESULTADOS",
  rrhh: "GENTE PXQ",
  deposito: "ALMACEN e INFRAESTRUCTURA PXQ mrp",
  flota: "FLOTA PXQ mrp",
  entrega: "ENTREGA PXQ mrp",
  acarreo: "ACARREO PXQ mrp",
}

/**
 * Dueño por defecto al abrir la formulación de un año (RACI Rev 10: R = jefe o
 * supervisor del área). Ventas queda sin asignar hasta que se elija. Se puede
 * cambiar desde la pantalla.
 */
export const RESPONSABLE_DEFAULT: Record<AreaPresupuesto, string | null> = {
  administracion: "58b73552-4e3a-415c-bd6d-444a5e656a15", // Leonardo Romero
  ventas: null,
  rrhh: "03ae6cd9-58e8-4512-be8d-48102cc165d8", // D. Avaro
  deposito: "abde2766-605c-41de-a734-71f9e27cea69", // Esteban Altube
  flota: "e579be0a-64ef-4572-8a55-c0fbfe03e57f", // Fausto Azzaretti
  entrega: "e579be0a-64ef-4572-8a55-c0fbfe03e57f", // Fausto Azzaretti
  acarreo: "41d38555-7a9b-454d-ae47-9afa3a7e5aa7", // Sebastian Roselli
}

/** Categoría del catálogo de rubros del EERR → paquete. */
export const CATEGORIA_A_AREA: Record<string, AreaPresupuesto> = {
  ADMINISTRACION: "administracion",
  GENTE: "rrhh",
  ALMACEN: "deposito",
  INSTALACIONES: "deposito",
  ACARREO: "acarreo",
  FLOTA: "flota",
  ENTREGA: "entrega",
}

/**
 * Rubros de Ventas: no están en el catálogo (que se armó desde el plan de
 * cuentas con centro de costo), salen de la hoja «VENTAS PXQ mrp» 2026.
 */
export const RUBROS_VENTAS = [
  "REPAR. Y MANT. DE EQUIPOS DE FRIO",
  "ROTURAS Y DERRAMES PDV",
  "PRODUCTO VENCIDO PDV",
  "EVENTOS Y PROMOCIONES",
  "NEGOCIACIONES",
  "PUBLICIDAD",
  "DEUDORES INCOBRABLES",
  "REGALOS EMPRESARIALES",
  "EVENTOS CMQ",
  "POP PESADOS - MÓDULOS",
  "POP LIVIANO- VASOS- FRAPERAS",
]

/** Rubros de la hoja 2026 que no están en el catálogo pero el paquete los usa. */
export const RUBROS_EXTRA: Partial<Record<AreaPresupuesto, string[]>> = {
  deposito: ["DIFERENCIA INVENTARIO AUDITORIA"],
}

/** Apertura del volumen que presupuesta Ventas (HL), como en el Cuadro de Resultados. */
export const CATEGORIAS_VOLUMEN = [
  "CERVEZAS",
  "UNG",
  "AGUAS",
  "VINOS & ADYACENCIAS",
  "MARKETPLACE",
]

export const ESTADOS = ["borrador", "enviado", "observado", "aprobado"] as const
export type EstadoPaquete = (typeof ESTADOS)[number]

export const ESTADO_LABELS: Record<EstadoPaquete, string> = {
  borrador: "En carga",
  enviado: "En revisión",
  observado: "Observado",
  aprobado: "Aprobado",
}

export const ESTADO_BADGE: Record<EstadoPaquete, string> = {
  borrador: "border-slate-200 bg-slate-50 text-slate-700",
  enviado: "border-blue-200 bg-blue-50 text-blue-700",
  observado: "border-amber-200 bg-amber-50 text-amber-800",
  aprobado: "border-emerald-200 bg-emerald-50 text-emerald-700",
}

/** Drivers sugeridos (el campo es libre). */
export const DRIVERS_SUGERIDOS = [
  "Fijo mensual",
  "HL vendidos",
  "Bultos",
  "Viajes",
  "Km",
  "Litros",
  "Dotación",
  "Horas",
  "Unidades",
  "Camiones",
]

export const MESES_CORTOS = [
  "Ene", "Feb", "Mar", "Abr", "May", "Jun",
  "Jul", "Ago", "Sep", "Oct", "Nov", "Dic",
]

export function normalizarRubro(s: string): string {
  return s.replace(/\s+/g, " ").trim().toUpperCase()
}

export function vacio12(): number[] {
  return Array.from({ length: 12 }, () => 0)
}

export function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** P × Q de cada mes. Una línea de volumen no tiene importe. */
export function importesLinea(l: { tipo: string; p: number[]; q: number[] }): number[] {
  if (l.tipo === "volumen") return vacio12()
  return Array.from({ length: 12 }, (_, i) => num(l.p[i]) * num(l.q[i]))
}

export function sumar(a: number[]): number {
  return a.reduce((s, v) => s + num(v), 0)
}

export function sumarMeses(filas: number[][]): number[] {
  const out = vacio12()
  for (const f of filas) for (let i = 0; i < 12; i++) out[i] += num(f[i])
  return out
}

/**
 * Índice de precios acumulado por mes a partir del % mensual: enero = 1 + inf
 * de enero, febrero = enero × (1 + inf de febrero), etc. Es el mismo índice que
 * encabeza las hojas PXQ del Excel (1,02 · 1,04 · 1,06…).
 */
export function indiceInflacion(pct: number[]): number[] {
  const out: number[] = []
  let acc = 1
  for (let i = 0; i < 12; i++) {
    acc *= 1 + num(pct[i]) / 100
    out.push(acc)
  }
  return out
}

/**
 * Indexa un precio base (a valores de diciembre del año anterior) con el
 * índice del año: P del mes = base × índice del mes.
 */
export function indexarPrecio(base: number, pct: number[]): number[] {
  return indiceInflacion(pct).map((f) => Math.round(base * f * 100) / 100)
}

// =============================================
// Drivers operativos: del volumen de Ventas (HL) a bultos, pallets y retiros
// =============================================

/**
 * Factores reales 2026 (calculados el 15/12/2026). Son aproximados: sirven
 * para dimensionar, no para facturar.
 *
 * - Bultos/HL 10,46: ventas_diarias ene–oct 2026 (807.447 bultos ÷ 77.183 HL).
 *   Un solo factor para todo el volumen: no se separa Chess de Gestión ni
 *   preventa de especial (Sebastián, 15/12/2026: «siempre hablamos de volumen»).
 * - HL/pallet 8,12: HL vendidos jun–oct 2026 (49.600, archivo de volumen) ÷
 *   pallets recibidos en Recepción de acarreo (6.105). Recepción se registra
 *   desde junio 2026. Da ≈ 81 bultos por pallet.
 * - Pallets/retiro 25,1: los mismos 6.105 pallets en 243 camiones.
 *
 * - A distribuir 0,80: parte del volumen presupuestado (venta facturada) que
 *   se pickea y se reparte. Es el mismo `dim_config.pct_distribuido` de
 *   Dimensionamiento (decidido el 23/09/2026; real ago-2026 0,76).
 *
 * Los viajes de reparto NO se calculan acá: los carga Fausto (Flota/Entrega)
 * cuando analice su paquete.
 */
export const FACTORES_OPERATIVOS = {
  bultosPorHl: 10.46,
  hlPorPallet: 8.12,
  palletsPorRetiro: 25.1,
  pctDistribuido: 0.8,
}

/**
 * Viajes de acarreo reales 2026 (base Acarreo, tabla `viajes`, al 14/12/2026),
 * todos con flete propio: las entregas directas ya no se presupuestan
 * (Sebastián, 18/12/2026). Enero–noviembre; diciembre estaba incompleto.
 *
 * - Retornable = planta ZARATE, que sólo carga cerveza litro (26 paletas).
 * - No retornable = el resto de las plantas (cerveza no retornable, UNG,
 *   aguas, etc., 24 paletas).
 *
 * El volumen base es el del archivo «PRESUPUESTO VOLUMEN 2027 V3», hoja BASE
 * (ene–oct 2026 real, nov 2026 proyectado): la misma base contra la que Ventas
 * calculó el 2027.
 */
export const VIAJES_ACARREO_2026 = {
  retornable: [42, 40, 41, 28, 24, 27, 38, 28, 35, 24, 26],
  noRetornable: [25, 25, 32, 23, 26, 20, 19, 16, 23, 23, 28],
  hlCervezaBase: [8410.565, 7623.522, 6839.426, 7182.713, 4835.169, 5995.129, 6774.409, 5940.707, 6861.148, 5389.734, 5677.889],
  hlTotalBase: [13029.162, 10879.824, 11593.762, 12592.146, 9965.856, 9025.856, 10723.385, 9752.754, 10749.536, 9348.516, 10078.04],
}

/** Una línea de volumen es cerveza (preventa o especial) si lo dice su categoría. */
export function esVolumenCerveza(detalle: string | null): boolean {
  return /CERVEZA/i.test(detalle ?? "")
}

/**
 * Viajes del mes = viajes reales 2026 × (HL del año ÷ HL base 2026 del mismo
 * mes). Diciembre 2026 está incompleto: usa la relación viajes / HL de
 * enero–noviembre 2026. Viajes enteros.
 */
export function viajesAcarreo(hl: number[], viajes2026: number[], hlBase: number[]): number[] {
  const porHl = sumar(viajes2026) / sumar(hlBase)
  return hl.map((v, i) => Math.round(i < 11 ? (hlBase[i] ? viajes2026[i] * (v / hlBase[i]) : 0) : v * porHl))
}

export interface DriverOperativo {
  clave: string
  label: string
  unidad: string
  meses: number[]
  nota: string
}

/** Una línea de volumen es «especial» (Gestión especial) si lo dice su categoría. */
export function esVolumenEspecial(detalle: string | null): boolean {
  return /ESPECIAL/i.test(detalle ?? "")
}

export function driversOperativos(
  volumen: { detalle: string | null; q: number[] }[],
  f = FACTORES_OPERATIVOS,
): DriverOperativo[] {
  const hlEsp = sumarMeses(volumen.filter((l) => esVolumenEspecial(l.detalle)).map((l) => l.q))
  const hlPrev = sumarMeses(volumen.filter((l) => !esVolumenEspecial(l.detalle)).map((l) => l.q))
  const hl = hlPrev.map((v, i) => v + hlEsp[i])
  const bultos = hl.map((v) => v * f.bultosPorHl)
  const pickeo = hlPrev.map((v) => v * f.bultosPorHl)
  const pallets = hl.map((v) => v / f.hlPorPallet)
  const hlCerveza = sumarMeses(volumen.filter((l) => esVolumenCerveza(l.detalle)).map((l) => l.q))
  const v26 = VIAJES_ACARREO_2026
  const pct = Math.round(f.pctDistribuido * 100)
  return [
    { clave: "hl", label: "HL totales", unidad: "HL", meses: hl, nota: "Volumen de Ventas" },
    { clave: "hl_distribuir", label: "HL a distribuir", unidad: "HL", meses: hl.map((v) => v * f.pctDistribuido), nota: `${pct} % del volumen: lo que se pickea y se reparte (Dimensionamiento)` },
    { clave: "bultos_distribuir", label: "Bultos a distribuir", unidad: "bultos", meses: hl.map((v) => v * f.pctDistribuido * f.bultosPorHl), nota: `HL a distribuir × ${f.bultosPorHl} bultos por HL` },
    { clave: "bultos", label: "Bultos totales", unidad: "bultos", meses: bultos, nota: `HL × ${f.bultosPorHl} bultos por HL` },
    { clave: "pickeo", label: "Bultos a pickear", unidad: "bultos", meses: pickeo, nota: "Sólo preventa: la venta especial sale en pallets completos" },
    { clave: "pallets", label: "Pallets a recibir", unidad: "pallets", meses: pallets, nota: `HL ÷ ${f.hlPorPallet} HL por pallet (incluye la venta especial)` },
    { clave: "retiros", label: "Retiros de acarreo", unidad: "camiones", meses: pallets.map((v) => v / f.palletsPorRetiro), nota: `Pallets ÷ ${f.palletsPorRetiro} por camión` },
    { clave: "viajes_retornable", label: "Viajes acarreo retornable", unidad: "viajes", meses: viajesAcarreo(hlCerveza, v26.retornable, v26.hlCervezaBase), nota: "Zárate (litro), flete propio: real 2026 × crecimiento de la cerveza; dic por viajes/HL 2026" },
    { clave: "viajes_no_retornable", label: "Viajes acarreo no retornable", unidad: "viajes", meses: viajesAcarreo(hl, v26.noRetornable, v26.hlTotalBase), nota: "Resto de las plantas, flete propio: real 2026 × crecimiento del volumen total; dic por viajes/HL 2026" },
  ]
}
