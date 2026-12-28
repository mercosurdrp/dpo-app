/**
 * Reglas de las ALERTAS DE PEDIDOS (Priorización de entrega). Módulo puro.
 *
 * - DUPLICADO: el mismo cliente tiene 2+ pedidos para la misma fecha de entrega que
 *   repiten algún artículo en cantidad similar (hasta 25 % de diferencia). Repetir el
 *   artículo a secas, que es la regla de Ventas, daba 15 alertas por día; así son 5 y
 *   quedan 9 de los 12 que Ventas anuló en diciembre (Sebastián, 28/12/2026).
 *   Idénticos y posibles van juntos, sin distinguir.
 * - ATÍPICO, por dos caminos que se muestran por separado:
 *   · `lineas_ventas`: líneas que el dashboard de Ventas ya marcó como atípicas. La
 *     fórmula es de ellos; acá sólo se lee la marca.
 *   · `supera_promedio`: el total del cliente contra SU promedio por día de compra
 *     (Sebastián: "me compra en promedio 10 bultos y el próximo pedido es de 150").
 */

/** Diferencia máxima entre las dos cantidades, sobre la mayor, para que sean similares. */
export const TOLERANCIA_DUPLICADO = 0.25
/** El pedido tiene que ser al menos este múltiplo del promedio… */
export const VECES_PROMEDIO = 3
/** …y superarlo por al menos estos bultos (si no, 1 → 4 bultos sería alerta). */
export const EXCESO_MIN_BULTOS = 20
/** Compras mínimas en la ventana para que el promedio signifique algo. */
export const MIN_COMPRAS = 3
export const VENTANA_PROMEDIO_DIAS = 90

export interface LineaPedido {
  id_articulo: number
  articulo: string
  bultos: number
  unidades: number
}

export interface PedidoDashboard {
  id_pedido: string
  id_cliente: number
  cliente: string | null
  vendedor: string | null
  origen: string
  total_importe: number
  lineas: LineaPedido[]
}

export interface HistoriaCliente {
  compras: number
  promedio: number
  maximo: number
}

export interface PedidoDetalle {
  id_pedido: string
  origen: string
  bultos: number
  importe: number
  lineas: LineaPedido[]
}

export interface DetalleDuplicado {
  /** Artículos que están en más de un pedido en cantidad similar. */
  repetidos: number[]
  pedidos: PedidoDetalle[]
}

export interface DetalleAtipico {
  supera_promedio: boolean
  /** null = sin compras suficientes en la ventana. */
  historia: HistoriaCliente | null
  /** Bultos de Chess del día: lo que se compara con el promedio. */
  bultos_chess: number
  /** Artículos que marcó el dashboard de Ventas. */
  lineas_ventas: number[]
  pedidos: PedidoDetalle[]
}

interface AlertaBase {
  id_cliente: number
  cliente: string | null
  vendedor: string | null
  bultos: number
  importe: number
}
export type AlertaCalculada =
  | (AlertaBase & { tipo: "duplicado"; detalle: DetalleDuplicado })
  | (AlertaBase & { tipo: "atipico"; detalle: DetalleAtipico })

/** Los presupuestos no son pedidos a repartir. */
export const esPedidoReal = (p: PedidoDashboard) => p.origen !== "PRESUPUESTO"

const sumaBultos = (lineas: LineaPedido[]) => lineas.reduce((a, l) => a + l.bultos, 0)

const similares = (a: number, b: number) =>
  a > 0 && b > 0 && Math.abs(a - b) <= TOLERANCIA_DUPLICADO * Math.max(a, b) + 1e-9

/** Artículos que dos pedidos del grupo llevan en cantidad similar. */
export function articulosRepetidos(pedidos: { lineas: LineaPedido[] }[]): number[] {
  const porArticulo = new Map<number, { bultos: number; unidades: number }[]>()
  for (const p of pedidos) {
    const delPedido = new Map<number, { bultos: number; unidades: number }>()
    for (const l of p.lineas) {
      const c = delPedido.get(l.id_articulo) ?? { bultos: 0, unidades: 0 }
      delPedido.set(l.id_articulo, { bultos: c.bultos + l.bultos, unidades: c.unidades + l.unidades })
    }
    for (const [a, c] of delPedido) porArticulo.set(a, [...(porArticulo.get(a) ?? []), c])
  }
  // Lo menor a un bulto viene como 0 bultos + unidades: se compara por unidades, y
  // sólo contra otro pedido que tampoco llegue al bulto.
  const parecidas = (x: { bultos: number; unidades: number }, y: { bultos: number; unidades: number }) =>
    x.bultos > 0 || y.bultos > 0 ? similares(x.bultos, y.bultos) : similares(x.unidades, y.unidades)
  return [...porArticulo]
    .filter(([, cs]) => cs.some((x, i) => cs.slice(i + 1).some((y) => parecidas(x, y))))
    .map(([a]) => a)
}

export function agruparPorCliente(pedidos: PedidoDashboard[]): Map<number, PedidoDashboard[]> {
  const m = new Map<number, PedidoDashboard[]>()
  for (const p of pedidos) {
    if (!esPedidoReal(p)) continue
    const g = m.get(p.id_cliente)
    if (g) g.push(p)
    else m.set(p.id_cliente, [p])
  }
  return m
}

export function calcularAlertas(
  pedidos: PedidoDashboard[],
  historia: Map<number, HistoriaCliente>,
  /** id_cliente → artículos marcados atípicos por Ventas para esa fecha. */
  marcasVentas: Map<number, number[]>,
): { alertas: AlertaCalculada[]; clientes: number; pedidos: number; sin_historia: number } {
  const alertas: AlertaCalculada[] = []
  const porCliente = agruparPorCliente(pedidos)
  let nPedidos = 0
  let sinHistoria = 0

  for (const [id_cliente, grupo] of porCliente) {
    nPedidos += grupo.length
    const detallePedidos: PedidoDetalle[] = grupo.map((p) => ({
      id_pedido: p.id_pedido,
      origen: p.origen,
      bultos: sumaBultos(p.lineas),
      importe: p.total_importe,
      lineas: p.lineas,
    }))
    const base: AlertaBase = {
      id_cliente,
      cliente: grupo[0].cliente,
      vendedor: grupo[0].vendedor,
      bultos: detallePedidos.reduce((a, p) => a + p.bultos, 0),
      importe: detallePedidos.reduce((a, p) => a + p.importe, 0),
    }

    if (grupo.length > 1) {
      const repetidos = articulosRepetidos(grupo)
      if (repetidos.length > 0) {
        alertas.push({
          ...base,
          tipo: "duplicado",
          detalle: { repetidos, pedidos: detallePedidos },
        })
      }
    }

    // La historia sale de las facturas de Chess: se compara sólo contra pedidos de
    // Chess. Lo de Gestión no entra (y algunos artículos ahí vienen en unidades).
    const bultosChess = grupo
      .filter((p) => p.origen !== "GESTION")
      .reduce((a, p) => a + sumaBultos(p.lineas), 0)
    const h = historia.get(id_cliente)
    const comparable = h !== undefined && h.compras >= MIN_COMPRAS && h.promedio > 0
    if (!comparable) sinHistoria++
    const supera =
      comparable &&
      bultosChess >= VECES_PROMEDIO * h.promedio &&
      bultosChess - h.promedio >= EXCESO_MIN_BULTOS
    // Sólo artículos que siguen en el pedido: la marca de Ventas no se borra si lo corrigen.
    const enPedido = new Set(grupo.flatMap((p) => p.lineas.map((l) => l.id_articulo)))
    const lineasVentas = (marcasVentas.get(id_cliente) ?? []).filter((a) => enPedido.has(a))
    if (supera || lineasVentas.length > 0) {
      alertas.push({
        ...base,
        tipo: "atipico",
        detalle: {
          supera_promedio: supera,
          historia: comparable ? h : null,
          bultos_chess: bultosChess,
          lineas_ventas: lineasVentas,
          pedidos: detallePedidos,
        },
      })
    }
  }
  return { alertas, clientes: porCliente.size, pedidos: nPedidos, sin_historia: sinHistoria }
}
