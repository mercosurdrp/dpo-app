/**
 * Año de trabajo de las pantallas con datos por mes.
 *
 * Regla: se abre SIEMPRE en el año en curso (el 1° de enero todo arranca de
 * cero) y los años anteriores quedan enteros, a un clic, con <SelectorAnio>.
 * Nunca escribir el año a mano en una consulta.
 */

/** Primer año con datos en la app. */
export const PRIMER_ANIO = 2026

/** Fecha de hoy en Argentina, "YYYY-MM-DD" (el server corre en UTC). */
export function hoyArgentina(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

export function anioEnCurso(): number {
  return Number(hoyArgentina().slice(0, 4))
}

/** Años para elegir, del más nuevo al más viejo. */
export function aniosHasta(desde = PRIMER_ANIO, hasta = anioEnCurso()): number[] {
  const out: number[] = []
  for (let a = Math.max(desde, hasta); a >= Math.min(desde, hasta); a--) out.push(a)
  return out
}

/** Años presentes en una lista de fechas, más el año en curso. */
export function aniosDeFechas(fechas: (string | null | undefined)[]): number[] {
  const s = new Set<number>([anioEnCurso()])
  for (const f of fechas) {
    const a = Number(f?.slice(0, 4))
    if (a > 2000) s.add(a)
  }
  return [...s].sort((a, b) => b - a)
}

/** Lee ?anio= de la URL; si falta o está fuera de rango, el año en curso. */
export function anioDeParam(
  valor: string | string[] | undefined,
  desde = PRIMER_ANIO,
  /** Para pantallas donde se carga por adelantado (cronogramas, planes). */
  hasta = anioEnCurso(),
): number {
  const actual = anioEnCurso()
  const n = Number(Array.isArray(valor) ? valor[0] : valor)
  return Number.isInteger(n) && n >= desde && n <= hasta ? n : actual
}

/**
 * Planes por mes que se ven en un año: los suyos y, en el año en curso, los de
 * años anteriores que siguen abiertos (no se pierden el 1° de enero).
 */
export function delAnioOAbiertos<T extends { year: number | null }>(
  filas: T[],
  anio: number,
  abierto: (fila: T) => boolean,
): T[] {
  const enCurso = anio === anioEnCurso()
  return filas.filter(
    (f) => f.year === anio || (enCurso && (f.year == null || f.year < anio) && abierto(f)),
  )
}

/**
 * Cantidad de meses para que un selector de mes llegue hasta enero de
 * `PRIMER_ANIO`, contando el actual (con un mínimo).
 */
export function mesesDesdeElInicio(minimo = 0): number {
  const hoy = hoyArgentina()
  const n = (Number(hoy.slice(0, 4)) - PRIMER_ANIO) * 12 + Number(hoy.slice(5, 7))
  return Math.max(minimo, n)
}

/**
 * Meses ("YYYY-MM") de un tablero con tendencia. Un año cerrado va completo; el
 * que corre, de enero a hoy. En enero y febrero se antepone lo que falte para
 * llegar a tres: los acumulativos se juzgan con el último mes CERRADO, que
 * todavía es del año anterior.
 */
export function mesesDelTablero(anio: number): string[] {
  const hoy = hoyArgentina()
  const enCurso = anio === Number(hoy.slice(0, 4))
  const ultimo = enCurso ? Number(hoy.slice(5, 7)) : 12
  const primero = enCurso ? Math.min(1, ultimo - 2) : 1
  const out: string[] = []
  for (let m = primero; m <= ultimo; m++) {
    out.push(m >= 1 ? `${anio}-${String(m).padStart(2, "0")}` : `${anio - 1}-${String(m + 12).padStart(2, "0")}`)
  }
  return out
}

/** Último día a mirar de un año: hoy si es el que corre, 31/12 si ya cerró. */
export function finDeAnio(anio: number): string {
  const hoy = hoyArgentina()
  return anio === Number(hoy.slice(0, 4)) ? hoy : `${anio}-12-31`
}
