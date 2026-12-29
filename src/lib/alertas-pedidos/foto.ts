/**
 * Foto diaria de las alertas de pedidos. SÓLO SERVIDOR (usa service role).
 *
 * Los pedidos se leen de la base del dashboard de Ventas (sólo lectura), que guarda
 * una lectura de Chess + Gestión por fecha de entrega y conserva unas 30 fechas. Acá
 * queda la foto propia, para siempre.
 */
import { getIdsPedidosAEntregar } from "@/lib/chess/pedidos-pendientes"
import { getPool } from "@/lib/mercosur-dashboard"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  agruparPorCliente, calcularAlertas, VENTANA_PROMEDIO_DIAS,
  type HistoriaCliente, type PedidoDashboard,
} from "./reglas"

export interface FotoResultado {
  fecha: string
  pedidos: number
  duplicados: number
  atipicos: number
}

/** Lee el dashboard y calcula las alertas de una fecha. null = Ventas no tiene pedidos de esa fecha. */
export async function calcularFoto(fecha: string) {
  const pool = getPool()
  const [snap, marcas] = await Promise.all([
    pool.query<{ generated_at: Date; pedidos: PedidoDashboard[] | null }>(
      `select generated_at, payload->'pedidos' pedidos
       from pedidos_control_snapshots where fecha_entrega = $1`, [fecha]),
    pool.query<{ id_cliente: number; articulos: number[] }>(
      `select id_cliente::int id_cliente, array_agg(distinct id_articulo::int) articulos
       from pedidos_f2_lineas_vistas
       where fecha_entrega = $1 and alerta_atipica
       group by 1`, [fecha]),
  ])
  if (snap.rows.length === 0) return null

  // La lectura de Ventas no guarda el tipo de documento y puede tener horas: con Chess se
  // descartan notas de crédito, comodatos y lo que se anuló o cambió de fecha. Si Chess no
  // contesta, falla y queda la foto anterior.
  const aEntregar = await getIdsPedidosAEntregar(fecha)
  if (aEntregar.size === 0) throw new Error(`Chess no devolvió pedidos para el ${fecha}`)

  // Se normaliza acá: el payload es JSON de otra app.
  const pedidos: PedidoDashboard[] = (snap.rows[0].pedidos ?? []).map((p) => ({
    id_pedido: String(p.id_pedido),
    id_cliente: Number(p.id_cliente),
    cliente: p.cliente?.trim() || null,
    vendedor: p.vendedor?.trim() || null,
    origen: String(p.origen ?? ""),
    total_importe: Number(p.total_importe) || 0,
    lineas: (p.lineas ?? []).map((l) => ({
      id_articulo: Number(l.id_articulo),
      articulo: l.articulo ?? `Artículo ${l.id_articulo}`,
      bultos: Number(l.bultos) || 0,
      unidades: Number(l.unidades) || 0,
    })),
  })).filter((p) => p.origen === "GESTION" || aEntregar.has(p.id_pedido))

  const ids = [...agruparPorCliente(pedidos).keys()]
  const historia = new Map<number, HistoriaCliente>()
  if (ids.length > 0) {
    // Una compra = un día con factura (mismo criterio que las entregas del score).
    const { rows } = await pool.query<{
      id_cliente: number; compras: number; promedio: number; maximo: number
    }>(`
      select id_cliente, count(*)::int compras, avg(b)::float promedio, max(b)::float maximo
      from (
        select id_cliente, fecha, sum(cantidades_total) b
        from comprobantes
        where region = 'pampeana' and anulado = 'NO' and ds_documento = 'FACTURA'
          and id_cliente = any($1) and fecha < $2::date and fecha >= $2::date - $3::int
        group by 1, 2
        having sum(cantidades_total) > 0
      ) t
      group by 1`, [ids, fecha, VENTANA_PROMEDIO_DIAS])
    for (const r of rows) {
      historia.set(Number(r.id_cliente), { compras: r.compras, promedio: r.promedio, maximo: r.maximo })
    }
  }
  const marcasVentas = new Map(marcas.rows.map((r) => [Number(r.id_cliente), r.articulos.map(Number)]))
  return { leido_en: snap.rows[0].generated_at, ...calcularAlertas(pedidos, historia, marcasVentas) }
}

/** Calcula y guarda la foto de una fecha. Lo que ya no aparece NO se borra: queda como no vigente. */
export async function guardarFoto(fecha: string): Promise<FotoResultado | null> {
  const foto = await calcularFoto(fecha)
  if (!foto) return null
  const admin = createAdminClient()
  const ahora = new Date().toISOString()

  const { error: eDia } = await admin.from("pedidos_alertas_dias").upsert({
    fecha_entrega: fecha,
    pedidos: foto.pedidos,
    clientes: foto.clientes,
    sin_historia: foto.sin_historia,
    leido_en: foto.leido_en.toISOString(),
    actualizado_en: ahora,
  })
  if (eDia) throw new Error(`pedidos_alertas_dias: ${eDia.message}`)

  if (foto.alertas.length > 0) {
    // `primera_vez` no va: la pone el default al insertar y el upsert no la pisa.
    const { error } = await admin.from("pedidos_alertas").upsert(
      foto.alertas.map((a) => ({ ...a, fecha_entrega: fecha, vigente: true, ultima_vez: ahora })),
      { onConflict: "fecha_entrega,tipo,id_cliente" },
    )
    if (error) throw new Error(`pedidos_alertas: ${error.message}`)
  }
  const { error: eViejas } = await admin
    .from("pedidos_alertas")
    .update({ vigente: false })
    .eq("fecha_entrega", fecha)
    .eq("vigente", true)
    .lt("ultima_vez", ahora)
  if (eViejas) throw new Error(`pedidos_alertas (no vigentes): ${eViejas.message}`)

  const duplicados = foto.alertas.filter((a) => a.tipo === "duplicado").length
  return { fecha, pedidos: foto.pedidos, duplicados, atipicos: foto.alertas.length - duplicados }
}

/** Fechas a fotografiar: de hoy en adelante, más las pasadas que quedaron sin foto. */
export async function fechasPendientes(hoy: string): Promise<string[]> {
  const { rows } = await getPool().query<{ f: string }>(
    "select fecha_entrega::text f from pedidos_control_snapshots order by 1")
  const { data, error } = await createAdminClient().from("pedidos_alertas_dias").select("fecha_entrega")
    .gte("fecha_entrega", rows[0]?.f ?? hoy)
  if (error) throw new Error(error.message)
  const conFoto = new Set((data ?? []).map((d) => d.fecha_entrega as string))
  return rows.map((r) => r.f).filter((f) => f >= hoy || !conFoto.has(f))
}
