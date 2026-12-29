/**
 * Lee de la foto guardada las alertas de una fecha, ordenadas como se muestran.
 * Lo comparten la pantalla y el PDF.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import type { DetalleAtipico, DetalleDuplicado } from "./reglas"

interface AlertaComun {
  id: string
  id_cliente: number
  cliente: string | null
  vendedor: string | null
  bultos: number
  importe: number
  vigente: boolean
  primera_vez: string
}
export type AlertaDuplicado = AlertaComun & { detalle: DetalleDuplicado }
export type AlertaAtipico = AlertaComun & { detalle: DetalleAtipico }

export interface FotoDia {
  pedidos: number
  clientes: number
  sin_historia: number
  leido_en: string | null
}

export interface AlertasFecha {
  foto: FotoDia | null
  duplicados: AlertaDuplicado[]
  atipicos: AlertaAtipico[]
}

export async function leerAlertas(supabase: SupabaseClient, fecha: string): Promise<AlertasFecha> {
  const [dia, alertas] = await Promise.all([
    supabase.from("pedidos_alertas_dias")
      .select("pedidos, clientes, sin_historia, leido_en").eq("fecha_entrega", fecha).maybeSingle(),
    supabase.from("pedidos_alertas")
      .select("id, tipo, id_cliente, cliente, vendedor, bultos, importe, detalle, vigente, primera_vez")
      .eq("fecha_entrega", fecha),
  ])
  const falla = dia.error ?? alertas.error
  if (falla) throw new Error(falla.message)

  const duplicados: AlertaDuplicado[] = []
  const atipicos: AlertaAtipico[] = []
  for (const a of alertas.data ?? []) {
    const comun: AlertaComun = {
      id: a.id, id_cliente: a.id_cliente, cliente: a.cliente, vendedor: a.vendedor,
      bultos: Number(a.bultos), importe: Number(a.importe), vigente: a.vigente, primera_vez: a.primera_vez,
    }
    if (a.tipo === "duplicado") duplicados.push({ ...comun, detalle: a.detalle as DetalleDuplicado })
    else atipicos.push({ ...comun, detalle: a.detalle as DetalleAtipico })
  }
  const vivas = (a: AlertaComun, b: AlertaComun) => Number(b.vigente) - Number(a.vigente)
  duplicados.sort((a, b) => vivas(a, b) || b.bultos - a.bultos)
  const veces = (a: AlertaAtipico) =>
    a.detalle.historia ? a.detalle.bultos_chess / a.detalle.historia.promedio : 0
  atipicos.sort((a, b) =>
    vivas(a, b) || Number(b.detalle.supera_promedio) - Number(a.detalle.supera_promedio) || veces(b) - veces(a))

  return { foto: dia.data ?? null, duplicados, atipicos }
}
