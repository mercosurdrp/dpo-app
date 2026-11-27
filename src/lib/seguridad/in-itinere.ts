/**
 * Accidente LABORAL vs IN ITINERE (manual DPO).
 *
 * El accidente in itinere es el que ocurre en el trayecto casa → trabajo o
 * trabajo → casa: se REPORTA y se INVESTIGA, pero NO suma a la pirámide ni a
 * ningún indicador derivado (LTI/TRI/SHO, cuadro mensual, TV, Árbol del
 * Sueño) y tampoco corta los "días sin accidente".
 *
 * Sin DDL: la marca viaja en la columna `quien_que` de `reportes_seguridad`,
 * que en accidentes/incidentes siempre quedaba en NULL (sólo la usan los
 * actos/condiciones para "A quién / qué ves"). Para tipo = 'accidente':
 *   quien_que = 'in_itinere'  → in itinere
 *   quien_que = NULL          → laboral (todos los accidentes históricos)
 */
export const MARCA_IN_ITINERE = "in_itinere"

export type ClaseAccidente = "laboral" | "in_itinere"

export const CLASES_ACCIDENTE: ClaseAccidente[] = ["laboral", "in_itinere"]

export const CLASE_ACCIDENTE_LABELS: Record<ClaseAccidente, string> = {
  laboral: "Accidente laboral",
  in_itinere: "Accidente in itinere",
}

export const CLASE_ACCIDENTE_AYUDA: Record<ClaseAccidente, string> = {
  laboral: "Ocurre durante la jornada de trabajo. Suma a la pirámide.",
  in_itinere:
    "Ocurre en el trayecto casa ↔ trabajo. Se reporta e investiga, pero NO suma a la pirámide.",
}

/**
 * true si el reporte es un accidente in itinere. Si la consulta no trajo
 * `tipo`, alcanza con la marca (sólo los accidentes la guardan).
 */
export function esInItinere(r: {
  tipo?: string | null
  quien_que?: string | null
}): boolean {
  if (r.quien_que !== MARCA_IN_ITINERE) return false
  return r.tipo === undefined || r.tipo === null || r.tipo === "accidente"
}

export function claseAccidenteDe(r: {
  tipo?: string | null
  quien_que?: string | null
}): ClaseAccidente {
  return esInItinere(r) ? "in_itinere" : "laboral"
}

/** Columnas que hay que sumar a un select para poder filtrar in itinere. */
export const COLUMNAS_IN_ITINERE = "tipo, quien_que"

/**
 * Filtro PostgREST (para `.or(...)`) que deja afuera los accidentes in
 * itinere: `quien_que` NULL o distinto de la marca.
 */
export const FILTRO_SIN_IN_ITINERE = `quien_que.is.null,quien_que.neq.${MARCA_IN_ITINERE}`
