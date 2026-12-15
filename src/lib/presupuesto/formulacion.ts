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
]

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
 * - Bultos/HL preventa 10,46: ventas_diarias ene–oct 2026, Chess (10,85) +
 *   Gestión preventa (8,70) = 807.447 bultos ÷ 77.183 HL.
 * - Bultos/HL especial 8,70: el de Gestión (los especiales salen por Gestión).
 * - HL/pallet 8,12: HL vendidos jun–oct 2026 (49.600, archivo de volumen) ÷
 *   pallets recibidos en Recepción de acarreo (6.105). Recepción se registra
 *   desde junio 2026. Da ≈ 81 bultos por pallet.
 * - Pallets/retiro 25,1: los mismos 6.105 pallets en 243 camiones.
 * - Bultos/viaje de reparto 305: Chess ene–oct 2026 (687.061 bultos en 2.249
 *   viajes). Se aplica a toda la preventa.
 */
export const FACTORES_OPERATIVOS = {
  bultosPorHlPreventa: 10.46,
  bultosPorHlEspecial: 8.7,
  hlPorPallet: 8.12,
  palletsPorRetiro: 25.1,
  bultosPorViaje: 305,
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
  const bPrev = hlPrev.map((v) => v * f.bultosPorHlPreventa)
  const bEsp = hlEsp.map((v) => v * f.bultosPorHlEspecial)
  const pallets = hl.map((v) => v / f.hlPorPallet)
  return [
    { clave: "hl", label: "HL totales", unidad: "HL", meses: hl, nota: "Volumen de Ventas" },
    { clave: "bultos", label: "Bultos totales", unidad: "bultos", meses: bPrev.map((v, i) => v + bEsp[i]), nota: `Preventa × ${f.bultosPorHlPreventa} + especial × ${f.bultosPorHlEspecial} bultos/HL` },
    { clave: "pickeo", label: "Bultos a pickear", unidad: "bultos", meses: bPrev, nota: "Sólo preventa: la venta especial no se cuenta como pickeo" },
    { clave: "pallets", label: "Pallets a recibir", unidad: "pallets", meses: pallets, nota: `HL ÷ ${f.hlPorPallet} HL por pallet` },
    { clave: "retiros", label: "Retiros de acarreo", unidad: "camiones", meses: pallets.map((v) => v / f.palletsPorRetiro), nota: `Pallets ÷ ${f.palletsPorRetiro} por camión` },
    { clave: "viajes", label: "Viajes de reparto", unidad: "viajes", meses: bPrev.map((v) => v / f.bultosPorViaje), nota: `Bultos de preventa ÷ ${f.bultosPorViaje} por viaje` },
  ]
}
