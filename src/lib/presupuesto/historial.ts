/** Lectura del historial de la formulación: qué cambió, en palabras. */
import { PLANTAS, PRODUCTOS, enMinuscula, leerSupuestos, type SupuestosAcarreo } from "./acarreo-calculos"
import { MESES_CORTOS, importesLinea, sumar } from "./formulacion"

export interface CambioHistorial {
  id: number
  fecha: string
  usuario: string | null
  titulo: string
  cambios: string[]
}

export interface FilaHistorial {
  id: number
  origen: "linea" | "supuestos"
  accion: "INSERT" | "UPDATE" | "DELETE"
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  antes: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  despues: any
  created_at: string
  usuario: string | null
}

const nf = (v: number) => v.toLocaleString("es-AR", { maximumFractionDigits: 2 })
const pesos = (v: number) => `$ ${Math.round(v).toLocaleString("es-AR")}`

/** Supuestos como lista «nombre → valor», para comparar dos versiones. */
function aplanar(s: SupuestosAcarreo): [string, string][] {
  const out: [string, string][] = [["Cerveza retornable", `${nf(s.pctRetornable)} %`]]
  for (const p of PRODUCTOS) out.push([`HL por equipo, ${enMinuscula(p)}`, nf(s.hlEquipo[p])])
  for (const p of PLANTAS) {
    if (p.producto === "ung") out.push([`UNG a ${p.nombre}`, `${nf(s.repartoUng[p.id])} %`])
  }
  for (const p of PLANTAS) {
    const t = s.tarifas[p.id]
    out.push([`${p.nombre}, paletas por viaje`, nf(t.paletas)])
    out.push([`${p.nombre}, RDF por paleta`, pesos(t.rdfPaleta)])
    out.push([`${p.nombre}, flete por viaje`, pesos(t.flete)])
  }
  MESES_CORTOS.forEach((m, i) => {
    out.push([`Aumento RDF ${m}`, `${nf(s.aumentoRdf[i])} %`])
    out.push([`Aumento flete ${m}`, `${nf(s.aumentoFlete[i])} %`])
  })
  return out
}

/** Supuestos que difieren de otros: «X: antes → ahora». */
export function compararSupuestos(antes: SupuestosAcarreo, ahora: SupuestosAcarreo): string[] {
  const a = aplanar(antes)
  return aplanar(ahora).flatMap(([k, v], i) => (a[i][1] === v ? [] : [`${k}: ${a[i][1]} → ${v}`]))
}

export function describirCambio(f: FilaHistorial): CambioHistorial {
  const base = { id: f.id, fecha: f.created_at, usuario: f.usuario }
  if (f.origen === "supuestos") {
    return {
      ...base,
      titulo: "Supuestos del cálculo",
      cambios: f.despues ? compararSupuestos(leerSupuestos(f.antes?.supuestos), leerSupuestos(f.despues.supuestos)) : ["Borrados"],
    }
  }
  const l = f.despues ?? f.antes
  const nombre = [l.rubro, l.detalle].filter(Boolean).join(" · ")
  const esVolumen = l.tipo === "volumen"
  const total = (x: typeof l) => (esVolumen ? sumar(x.q) : sumar(importesLinea(x)))
  const muestra = (v: number) => (esVolumen ? `${nf(Math.round(v))} HL` : pesos(v))
  if (f.accion !== "UPDATE") {
    const alta = f.accion === "INSERT"
    return { ...base, titulo: `${alta ? "Alta" : "Baja"}: ${nombre}`, cambios: [`Total del año ${muestra(total(l))}`] }
  }
  const { antes: a, despues: d } = f
  const cambios: string[] = []
  if (Math.abs(total(a) - total(d)) >= 0.5) cambios.push(`Total del año: ${muestra(total(a))} → ${muestra(total(d))}`)
  for (const k of ["p", "q"] as const) {
    const meses = MESES_CORTOS.filter((_, i) => Number(a[k]?.[i]) !== Number(d[k]?.[i]))
    if (meses.length) cambios.push(`${k.toUpperCase()} cambiada en ${meses.length === 12 ? "todos los meses" : meses.join(", ")}`)
  }
  for (const [k, n] of [["rubro", "Rubro"], ["detalle", "Detalle"], ["driver", "Driver"], ["justificacion", "Justificación"]] as const) {
    if ((a[k] ?? "") !== (d[k] ?? "")) cambios.push(`${n}: «${a[k] ?? "vacío"}» → «${d[k] ?? "vacío"}»`)
  }
  return { ...base, titulo: `Cambio: ${nombre}`, cambios: cambios.length ? cambios : ["Sin cambios en los valores"] }
}

