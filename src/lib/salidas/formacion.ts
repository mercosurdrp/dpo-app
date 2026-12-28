/**
 * Formación del día cargada por el propio equipo al marcar la matinal.
 * Reglas puras (sin base): recibe las filas de `salidas_programadas` del día y
 * devuelve qué hay que escribir, o qué hay que preguntar antes.
 */

export type RolFormacion = "chofer" | "ayudante"

/** Un lugar de ayudante: empleado con legajo O eventual por nombre. */
export interface Lugar {
  empleadoId: string | null
  texto: string | null
}

export interface FilaFormacion {
  patente: string
  chofer: string | null // empleado_id
  ayudantes: [Lugar, Lugar]
}

export interface PedidoFormacion {
  yo: string // empleado_id de quien carga
  rol: RolFormacion
  patente: string
  /** Sólo lo usa el chofer: el equipo completo que lleva. */
  ayudantes: Lugar[]
  /** Ya se le mostraron los avisos y dijo que sí. */
  confirmado: boolean
}

export type ResultadoFormacion =
  | { tipo: "error"; error: string }
  | { tipo: "confirmar"; avisos: string[] }
  | { tipo: "ok"; cambios: FilaFormacion[] }

export const MAX_TEXTO_EVENTUAL = 60

const vacio = (): Lugar => ({ empleadoId: null, texto: null })
export const lugarOcupado = (l: Lugar): boolean => !!l.empleadoId || !!l.texto

export function normTextoEventual(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim().toUpperCase().slice(0, MAX_TEXTO_EVENTUAL)
  return t || null
}

export const filaVacia = (f: FilaFormacion): boolean =>
  !f.chofer && !f.ayudantes.some(lugarOcupado)

const clonar = (f: FilaFormacion): FilaFormacion => ({
  patente: f.patente,
  chofer: f.chofer,
  ayudantes: [{ ...f.ayudantes[0] }, { ...f.ayudantes[1] }],
})

const igual = (a: FilaFormacion, b: FilaFormacion): boolean =>
  a.chofer === b.chofer &&
  a.ayudantes.every(
    (l, i) => l.empleadoId === b.ayudantes[i].empleadoId && l.texto === b.ayudantes[i].texto,
  )

function sacar(f: FilaFormacion, empleadoId: string) {
  if (f.chofer === empleadoId) f.chofer = null
  f.ayudantes = f.ayudantes.map((l) => (l.empleadoId === empleadoId ? vacio() : l)) as [Lugar, Lugar]
}

export function armarFormacion(
  filas: FilaFormacion[],
  pedido: PedidoFormacion,
  nombreDe: (empleadoId: string) => string,
): ResultadoFormacion {
  const { yo, rol, patente } = pedido
  const nuevas = filas.map(clonar)
  let destino = nuevas.find((f) => f.patente === patente)
  if (!destino) {
    destino = { patente, chofer: null, ayudantes: [vacio(), vacio()] }
    nuevas.push(destino)
  }
  const avisos: string[] = []

  if (rol === "chofer") {
    const equipo = pedido.ayudantes
      .map((l) => ({ empleadoId: l.empleadoId, texto: l.empleadoId ? null : normTextoEventual(l.texto) }))
      .filter(lugarOcupado)
    if (equipo.length > 2) return { tipo: "error", error: "Van hasta 2 ayudantes por camión." }
    const ids = equipo.flatMap((l) => (l.empleadoId ? [l.empleadoId] : []))
    if (ids.includes(yo)) return { tipo: "error", error: "Ya sos el chofer: no podés ir también de ayudante." }
    if (new Set(ids).size !== ids.length) return { tipo: "error", error: "Pusiste dos veces a la misma persona." }
    const textos = equipo.flatMap((l) => (l.texto ? [l.texto] : []))
    if (new Set(textos).size !== textos.length) return { tipo: "error", error: "Pusiste dos veces al mismo eventual." }

    if (destino.chofer && destino.chofer !== yo) {
      avisos.push(`${nombreDe(destino.chofer)} ya figura como chofer del ${patente}: lo vas a reemplazar.`)
    }
    for (const l of destino.ayudantes) {
      if (l.empleadoId && l.empleadoId !== yo && !ids.includes(l.empleadoId)) {
        avisos.push(`${nombreDe(l.empleadoId)} estaba anotado en el ${patente} y lo vas a sacar.`)
      } else if (l.texto && !textos.includes(l.texto)) {
        avisos.push(`${l.texto} (eventual) estaba anotado en el ${patente} y lo vas a sacar.`)
      }
    }
    for (const id of ids) {
      const otra = filas.find(
        (f) => f.patente !== patente && (f.chofer === id || f.ayudantes.some((l) => l.empleadoId === id)),
      )
      if (otra) avisos.push(`${nombreDe(id)} figura hoy en el ${otra.patente}: lo vas a pasar a tu camión.`)
    }

    for (const f of nuevas) for (const id of [yo, ...ids]) sacar(f, id)
    destino.chofer = yo
    destino.ayudantes = [equipo[0] ?? vacio(), equipo[1] ?? vacio()]
  } else {
    const yaEstoy = destino.ayudantes.some((l) => l.empleadoId === yo)
    for (const f of nuevas) if (f !== destino || !yaEstoy) sacar(f, yo)
    if (!yaEstoy) {
      const libre = destino.ayudantes.findIndex((l) => !lugarOcupado(l))
      if (libre < 0) {
        const quienes = destino.ayudantes
          .map((l) => (l.empleadoId ? nombreDe(l.empleadoId) : l.texto))
          .join(" y ")
        return {
          tipo: "error",
          error: `El ${patente} ya tiene 2 ayudantes: ${quienes}. Si está mal, pedile al chofer que lo corrija.`,
        }
      }
      destino.ayudantes[libre] = { empleadoId: yo, texto: null }
    }
  }

  if (avisos.length > 0 && !pedido.confirmado) return { tipo: "confirmar", avisos }

  const cambios = nuevas.filter((n) => {
    const antes = filas.find((f) => f.patente === n.patente)
    return !antes || !igual(antes, n)
  })
  // El camión elegido va primero: si algo falla a mitad de camino, lo que el
  // usuario pidió ya quedó escrito.
  cambios.sort((a, b) => Number(b.patente === patente) - Number(a.patente === patente))
  return { tipo: "ok", cambios }
}

/** Dónde figura una persona en las filas del día. */
export function dondeFigura(
  filas: FilaFormacion[],
  empleadoId: string,
): { fila: FilaFormacion; rol: RolFormacion } | null {
  for (const fila of filas) {
    if (fila.chofer === empleadoId) return { fila, rol: "chofer" }
    if (fila.ayudantes.some((l) => l.empleadoId === empleadoId)) return { fila, rol: "ayudante" }
  }
  return null
}
