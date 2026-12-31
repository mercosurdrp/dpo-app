/**
 * Cálculo del paquete Acarreo: del volumen que presupuesta Ventas a viajes por
 * planta, y de ahí a RDF (lo que reconoce Quilmes) y flete (lo que se paga).
 *
 *   viajes = HL del producto ÷ HL por equipo
 *   RDF    = viajes a la planta × paletas por viaje × tarifa por paleta
 *   flete  = viajes a la planta × tarifa del viaje
 *
 * Los supuestos los definió Sebastián el 30/12/2026 y se editan en la solapa
 * «De dónde sale» del paquete. Sin "use server": lo usan pantalla, actions y PDF.
 */
import {
  MESES_CORTOS,
  esVolumenCerveza,
  indiceInflacion,
  num,
  sumar,
  sumarMeses,
  vacio12,
} from "./formulacion"

export const RUBRO_FLETE = "COSTOS DE SUBCONTRATACIÓN DE FLOTA"
export const RUBRO_RDF = "RDF- DESC POR POSICION"

export const PRODUCTOS = ["retornable", "latas", "ung", "aguas"] as const
export type Producto = (typeof PRODUCTOS)[number]

export const PRODUCTO_LABELS: Record<Producto, string> = {
  retornable: "Cerveza retornable",
  latas: "Cerveza en lata",
  ung: "UNG",
  aguas: "Aguas",
}

/** Para el medio de una frase; UNG es sigla y queda igual. */
export const enMinuscula = (p: Producto) => (p === "ung" ? "UNG" : PRODUCTO_LABELS[p].toLowerCase())

export const PLANTAS = [
  { id: "zarate", nombre: "Zárate", producto: "retornable" },
  { id: "campana", nombre: "Campana", producto: "latas" },
  { id: "mercado_central", nombre: "Mercado Central", producto: "ung" },
  { id: "pompeya", nombre: "Pompeya", producto: "ung" },
  { id: "berazategui", nombre: "Berazategui", producto: "ung" },
  { id: "moreno", nombre: "Moreno", producto: "aguas" },
] as const satisfies readonly { id: string; nombre: string; producto: Producto }[]
export type PlantaId = (typeof PLANTAS)[number]["id"]

export interface TarifaPlanta {
  paletas: number
  /** $ por paleta que reconoce Quilmes. */
  rdfPaleta: number
  /** $ por viaje que cobra el transportista. */
  flete: number
}

export interface SupuestosAcarreo {
  /** % de los HL de cerveza que es retornable; el resto es lata. */
  pctRetornable: number
  hlEquipo: Record<Producto, number>
  /** % de los viajes de UNG a cada planta (se normaliza a 100). */
  repartoUng: Record<"mercado_central" | "pompeya" | "berazategui", number>
  tarifas: Record<PlantaId, TarifaPlanta>
  /** % de aumento que entra en cada mes, sobre la tarifa anterior. */
  aumentoRdf: number[]
  aumentoFlete: number[]
}

export const SUPUESTOS_DEFAULT: SupuestosAcarreo = {
  pctRetornable: 80,
  hlEquipo: { retornable: 156, latas: 242, ung: 249, aguas: 265 },
  repartoUng: { mercado_central: 46.6, pompeya: 31, berazategui: 22.4 },
  tarifas: {
    zarate: { paletas: 26, rdfPaleta: 26575, flete: 664000 },
    campana: { paletas: 24, rdfPaleta: 25849, flete: 603067 },
    mercado_central: { paletas: 24, rdfPaleta: 37588, flete: 846594 },
    pompeya: { paletas: 24, rdfPaleta: 39525, flete: 899199 },
    berazategui: { paletas: 24, rdfPaleta: 41098, flete: 905971 },
    moreno: { paletas: 22, rdfPaleta: 36620, flete: 820040 },
  },
  aumentoRdf: vacio12(),
  aumentoFlete: vacio12(),
}

/** De dónde sale cada supuesto por defecto. */
export const ORIGENES = {
  pctRetornable: "Definido por Sebastián Roselli (30/12/2026): 80 % de los HL de cerveza es retornable y 20 % lata.",
  retornable: "Definido por Sebastián Roselli (30/12/2026): 26 paletas × 6 HL.",
  latas: "Estimado: cerveza ene–nov 2026 (71.530 HL) menos 353 viajes retornables × 156 HL, dividido 68 viajes a Campana. A confirmar.",
  ung: "Real ene–nov 2026: 41.320 HL de UNG ÷ 166 viajes a Pompeya, Mercado Central y Berazategui.",
  aguas: "Real ene–nov 2026: 4.778 HL de aguas ÷ 18 viajes a Moreno.",
  repartoUng: "Real ago–nov 2026: 27 viajes a Mercado Central, 18 a Pompeya y 13 a Berazategui.",
  tarifas: "App de Acarreo al 30/12/2026: RDF vigente desde el 25/11/2026 y tarifas de Larriera vigentes desde el 24/11/2026. Paletas por viaje: real 2026.",
  aumentos: "% que se suma en el mes en que cambia la tarifa.",
} as const

/** Real 2026 (base de Acarreo, enero–noviembre) para controlar el resultado. */
export const REAL_2026 = {
  viajes: { retornable: 353, latas: 68, ung: 166, aguas: 18 } satisfies Record<Producto, number>,
  /** Fasan Tada 3, Quilmes 2, CD Amoedo 2 y uno sin planta. */
  otros: 8,
  flete: 336_381_400,
  rdf: 368_598_917,
}

const PLANTAS_UNG = ["mercado_central", "pompeya", "berazategui"] as const

function completar<T extends Record<string, unknown>>(def: T, v: unknown): T {
  const o = (v ?? {}) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(def).map(([k, d]) => {
      if (Array.isArray(d)) {
        const a = Array.isArray(o[k]) ? (o[k] as unknown[]) : d
        return [k, d.map((_, i) => num(a[i]))]
      }
      if (typeof d === "object" && d) return [k, completar(d as Record<string, unknown>, o[k])]
      return [k, o[k] === undefined || o[k] === null ? d : num(o[k])]
    }),
  ) as T
}

/** Lo guardado (jsonb) sobre los valores por defecto. */
export function leerSupuestos(v: unknown): SupuestosAcarreo {
  return completar(SUPUESTOS_DEFAULT as unknown as Record<string, unknown>, v) as unknown as SupuestosAcarreo
}

export function validarSupuestos(s: SupuestosAcarreo): string | null {
  if (s.pctRetornable < 0 || s.pctRetornable > 100) return "El % retornable va de 0 a 100"
  if (PRODUCTOS.some((p) => s.hlEquipo[p] <= 0)) return "Los HL por equipo tienen que ser mayores a cero"
  const partes = PLANTAS_UNG.map((p) => s.repartoUng[p])
  if (partes.some((v) => v < 0) || sumar(partes) <= 0) return "Revisá el reparto de UNG por planta"
  if (Math.abs(sumar(partes) - 100) > 0.5) return "El reparto de UNG por planta tiene que sumar 100 %"
  for (const p of PLANTAS) {
    const t = s.tarifas[p.id]
    if (t.paletas <= 0 || t.rdfPaleta < 0 || t.flete < 0) return `Revisá las tarifas de ${p.nombre}`
  }
  return null
}

export interface FilaPlanta {
  id: PlantaId
  nombre: string
  producto: Producto
  viajes: number[]
  /** $ por viaje de cada mes, con los aumentos. */
  rdfViaje: number[]
  fleteViaje: number[]
  rdf: number[]
  flete: number[]
}

export interface CalculoAcarreo {
  hlCerveza: number[]
  hl: Record<Producto, number[]>
  /** HL de vinos, adyacencias y marketplace: no generan viajes. */
  hlSinViajes: number[]
  viajes: Record<Producto, number[]>
  plantas: FilaPlanta[]
  retornable: number[]
  noRetornable: number[]
  totalViajes: number[]
  rdf: number[]
  flete: number[]
  /** RDF − flete: positivo es a favor. */
  saldo: number[]
}

/**
 * Reparte los viajes de cada mes en enteros, dándole cada viaje a la planta más
 * atrasada respecto de su %: cierran a la vez el total del mes y el % del año.
 */
function repartir(viajes: number[], pesos: number[]): number[][] {
  const total = sumar(pesos)
  const out = pesos.map(() => vacio12())
  const dados = pesos.map(() => 0)
  let acumulado = 0
  for (let m = 0; m < 12; m++) {
    acumulado += viajes[m]
    for (let n = 0; n < viajes[m]; n++) {
      let mejor = 0
      let atraso = -Infinity
      pesos.forEach((w, i) => {
        const a = (acumulado * w) / total - dados[i]
        if (w > 0 && a > atraso + 1e-9) {
          mejor = i
          atraso = a
        }
      })
      out[mejor][m]++
      dados[mejor]++
    }
  }
  return out
}

export function calcularAcarreo(
  volumen: { detalle: string | null; q: number[] }[],
  s: SupuestosAcarreo,
): CalculoAcarreo {
  const grupo = (d: string | null) =>
    esVolumenCerveza(d) ? "cerveza" : /UNG/i.test(d ?? "") ? "ung" : /AGUA/i.test(d ?? "") ? "aguas" : "resto"
  const hlDe = (g: string) => sumarMeses(volumen.filter((l) => grupo(l.detalle) === g).map((l) => l.q))

  const hlCerveza = hlDe("cerveza")
  const pct = s.pctRetornable / 100
  const hl: Record<Producto, number[]> = {
    retornable: hlCerveza.map((v) => v * pct),
    latas: hlCerveza.map((v) => v * (1 - pct)),
    ung: hlDe("ung"),
    aguas: hlDe("aguas"),
  }
  const enViajes = (p: Producto) =>
    hl[p].map((v) => (s.hlEquipo[p] > 0 ? Math.round(v / s.hlEquipo[p]) : 0))
  const viajes: Record<Producto, number[]> = {
    retornable: enViajes("retornable"),
    latas: enViajes("latas"),
    ung: enViajes("ung"),
    aguas: enViajes("aguas"),
  }

  const ung = repartir(viajes.ung, PLANTAS_UNG.map((p) => s.repartoUng[p]))
  const iRdf = indiceInflacion(s.aumentoRdf)
  const iFlete = indiceInflacion(s.aumentoFlete)

  const plantas: FilaPlanta[] = PLANTAS.map((p) => {
    const t = s.tarifas[p.id]
    const v =
      p.producto === "ung"
        ? ung[PLANTAS_UNG.indexOf(p.id as (typeof PLANTAS_UNG)[number])]
        : viajes[p.producto]
    const rdfViaje = iRdf.map((f) => Math.round(t.paletas * t.rdfPaleta * f))
    const fleteViaje = iFlete.map((f) => Math.round(t.flete * f))
    return {
      ...p,
      viajes: v,
      rdfViaje,
      fleteViaje,
      rdf: v.map((n, i) => n * rdfViaje[i]),
      flete: v.map((n, i) => n * fleteViaje[i]),
    }
  })

  const noRetornable = sumarMeses([viajes.latas, viajes.ung, viajes.aguas])
  const rdf = sumarMeses(plantas.map((p) => p.rdf))
  const flete = sumarMeses(plantas.map((p) => p.flete))
  return {
    hlCerveza,
    hl,
    hlSinViajes: hlDe("resto"),
    viajes,
    plantas,
    retornable: viajes.retornable,
    noRetornable,
    totalViajes: sumarMeses([viajes.retornable, noRetornable]),
    rdf,
    flete,
    saldo: rdf.map((v, i) => v - flete[i]),
  }
}

export interface LineaCalculada {
  rubro: string
  detalle: string
  driver: string
  p: number[]
  q: number[]
  justificacion: string
}

const n0 = (v: number) => Math.round(v).toLocaleString("es-AR")

/**
 * Un solo renglón de flete y uno de RDF (en negativo) para el presupuesto. El
 * detalle por planta queda en «De dónde sale»: así lo lee la gerencia (decisión
 * de Sebastián, 31/12/2026). P es el promedio por viaje, para que P × Q dé el total.
 */
export function lineasDelCalculo(c: CalculoAcarreo, s: SupuestosAcarreo): LineaCalculada[] {
  if (sumar(c.totalViajes) === 0) return []
  const promedio = (total: number[]) =>
    total.map((v, i) => (c.totalViajes[i] > 0 ? Math.round((v / c.totalViajes[i]) * 100) / 100 : 0))
  const aumentos = (a: number[]) => {
    const partes = a.flatMap((v, i) => (v ? [`${MESES_CORTOS[i].toLowerCase()} ${v.toLocaleString("es-AR")} %`] : []))
    return partes.length > 0 ? `Aumentos: ${partes.join(", ")}.` : "Sin aumentos."
  }
  const viajes = `Q: ${n0(sumar(c.totalViajes))} viajes, ${n0(sumar(c.retornable))} de retornable y ${n0(sumar(c.noRetornable))} de no retornable.`
  const detalle = "Detalle por planta en «De dónde sale»."
  return [
    {
      rubro: RUBRO_FLETE,
      detalle: "Flete de acarreo",
      driver: "Viajes",
      p: promedio(c.flete),
      q: c.totalViajes,
      justificacion: `${viajes} P: flete promedio por viaje, con una tarifa única por planta. ${aumentos(s.aumentoFlete)} ${detalle}`,
    },
    {
      rubro: RUBRO_RDF,
      detalle: "RDF que reconoce Quilmes",
      driver: "Viajes",
      p: promedio(c.rdf).map((v) => -v),
      q: c.totalViajes,
      justificacion: `${viajes} P: RDF promedio por viaje. ${aumentos(s.aumentoRdf)} ${detalle}`,
    },
  ]
}

/** ¿Lo cargado en el presupuesto es lo que da el cálculo? */
export function coincideConPresupuesto(
  c: CalculoAcarreo,
  lineas: { rubro: string; p: number[]; q: number[] }[],
): boolean {
  const cargado = (rubro: string) =>
    sumarMeses(lineas.filter((l) => l.rubro === rubro).map((l) => l.p.map((v, i) => num(v) * num(l.q[i]))))
  const igual = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1)
  return igual(cargado(RUBRO_FLETE), c.flete) && igual(cargado(RUBRO_RDF).map((v) => -v), c.rdf)
}
