const fmtPesos = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 })
const fmtNum = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 })

export function fmt$(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—"
  return `$ ${fmtPesos.format(v)}`
}

/** Millones con un decimal: «$ 12,3 M». Para las tablas de resumen. */
export function fmtM(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—"
  return `$ ${(v / 1_000_000).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M`
}

export function fmtN(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—"
  return fmtNum.format(v)
}

export function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—"
  return `${v > 0 ? "+" : ""}${v.toLocaleString("es-AR", { maximumFractionDigits: 1 })} %`
}
