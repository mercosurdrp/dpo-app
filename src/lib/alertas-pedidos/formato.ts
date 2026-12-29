/** Cómo se escriben los pedidos de las alertas. Lo comparten la pantalla y el PDF. */
import type { LineaPedido, PedidoDetalle } from "./reglas"

export const num = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })

export const hora = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    timeZone: "America/Argentina/Buenos_Aires",
  })

/** B = entró por BEES, V = lo cargó el vendedor (preventa), G = Gestión. */
const LETRA_ORIGEN: Record<string, string> = { BEES: "B", PREVENTA: "V", GESTION: "G" }
export const LEYENDA_ORIGEN = "B: BEES · V: vendedor · G: Gestión"

/** "NXB-1-780287" de preventa → "V 780287". Un origen desconocido queda con su número entero. */
export const nroPedido = (p: Pick<PedidoDetalle, "origen" | "id_pedido">) => {
  const letra = LETRA_ORIGEN[p.origen]
  const nro = p.id_pedido.match(/\d+$/)?.[0]
  return letra && nro ? `${letra} ${nro}` : p.id_pedido
}

export const cantidad = (ls: LineaPedido[]) => {
  const b = ls.reduce((s, l) => s + l.bultos, 0)
  const un = ls.reduce((s, l) => s + l.unidades, 0)
  if (un > 0) return b > 0 ? `${num(b)} + ${num(un)} un.` : `${num(un)} un.`
  return num(b)
}
