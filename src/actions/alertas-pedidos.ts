"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { requireAuth } from "@/lib/session"
import { IS_MISIONES } from "@/lib/empresa"
import { hoyArg } from "@/lib/fuera-ruta/sync-chess"
import { guardarFoto } from "@/lib/alertas-pedidos/foto"
import type { DetalleAtipico, DetalleDuplicado } from "@/lib/alertas-pedidos/reglas"

type Result<T> = { data: T } | { error: string }

const PATH = "/planeamiento/priorizacion-entrega/alertas-pedidos"
const EDITORES = ["admin", "supervisor", "admin_rrhh"]
const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/
/** Si la foto tiene más que esto, abrir la página la renueva. */
const FOTO_VENCE_MS = 10 * 60_000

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

export interface ObservacionAlerta {
  id: string
  id_cliente: number | null
  texto: string
  autor_nombre: string | null
  created_at: string
}

export interface DiaAlertas {
  fecha: string
  tiene_foto: boolean
  duplicados: number
  atipicos: number
  observaciones: number
}

export interface AlertasPedidosDia {
  fecha: string
  foto: { pedidos: number; clientes: number; sin_historia: number; leido_en: string | null } | null
  duplicados: AlertaDuplicado[]
  atipicos: AlertaAtipico[]
  observaciones: ObservacionAlerta[]
  mes: DiaAlertas[]
  puede_editar: boolean
  aviso: string | null
}

/** Renueva la foto si corresponde. Una fecha pasada ya fotografiada no se toca nunca. */
async function asegurarFoto(
  supabase: Awaited<ReturnType<typeof createClient>>,
  fecha: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("pedidos_alertas_dias").select("actualizado_en").eq("fecha_entrega", fecha).maybeSingle()
  if (error) return `No se pudo leer la foto: ${error.message}`
  if (data) {
    if (fecha < hoyArg()) return null
    if (Date.now() - new Date(data.actualizado_en as string).getTime() < FOTO_VENCE_MS) return null
  }
  try {
    await guardarFoto(fecha)
    return null
  } catch (e) {
    return `No se pudo actualizar desde el dashboard de Ventas: ${e instanceof Error ? e.message : String(e)}`
  }
}

export async function getAlertasPedidos(fecha: string): Promise<Result<AlertasPedidosDia>> {
  const profile = await requireAuth()
  if (IS_MISIONES) return { error: "Sólo disponible en Pampeana." }
  if (!ES_FECHA.test(fecha)) return { error: "Fecha inválida." }

  const supabase = await createClient()
  const aviso = await asegurarFoto(supabase, fecha)

  const [y, m] = fecha.split("-").map(Number)
  const ym = fecha.slice(0, 7)
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const desde = `${ym}-01`
  const hasta = `${ym}-${ultimo}`

  const [dia, alertas, obs, mesDias, mesAlertas, mesObs] = await Promise.all([
    supabase.from("pedidos_alertas_dias")
      .select("pedidos, clientes, sin_historia, leido_en").eq("fecha_entrega", fecha).maybeSingle(),
    supabase.from("pedidos_alertas")
      .select("id, tipo, id_cliente, cliente, vendedor, bultos, importe, detalle, vigente, primera_vez")
      .eq("fecha_entrega", fecha),
    supabase.from("pedidos_alertas_observaciones")
      .select("id, id_cliente, texto, created_at, autor:profiles!pedidos_alertas_observaciones_created_by_fkey(nombre)")
      .eq("fecha_entrega", fecha).order("created_at"),
    supabase.from("pedidos_alertas_dias").select("fecha_entrega")
      .gte("fecha_entrega", desde).lte("fecha_entrega", hasta),
    supabase.from("pedidos_alertas").select("fecha_entrega, tipo")
      .gte("fecha_entrega", desde).lte("fecha_entrega", hasta).limit(5000),
    supabase.from("pedidos_alertas_observaciones").select("fecha_entrega")
      .gte("fecha_entrega", desde).lte("fecha_entrega", hasta).limit(5000),
  ])
  const falla = [dia, alertas, obs, mesDias, mesAlertas, mesObs].find((r) => r.error)
  if (falla?.error) return { error: `No se pudieron leer las alertas: ${falla.error.message}` }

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

  const conFoto = new Set((mesDias.data ?? []).map((d) => d.fecha_entrega as string))
  const mes: DiaAlertas[] = Array.from({ length: ultimo }, (_, i) => {
    const f = `${ym}-${String(i + 1).padStart(2, "0")}`
    const delDia = (mesAlertas.data ?? []).filter((a) => a.fecha_entrega === f)
    return {
      fecha: f,
      tiene_foto: conFoto.has(f),
      duplicados: delDia.filter((a) => a.tipo === "duplicado").length,
      atipicos: delDia.filter((a) => a.tipo === "atipico").length,
      observaciones: (mesObs.data ?? []).filter((o) => o.fecha_entrega === f).length,
    }
  })

  return {
    data: {
      fecha,
      foto: dia.data ?? null,
      duplicados,
      atipicos,
      observaciones: (obs.data ?? []).map((o) => {
        const autor = o.autor as { nombre: string } | { nombre: string }[] | null
        return {
          id: o.id, id_cliente: o.id_cliente, texto: o.texto, created_at: o.created_at,
          autor_nombre: (Array.isArray(autor) ? autor[0]?.nombre : autor?.nombre) ?? null,
        }
      }),
      mes,
      puede_editar: EDITORES.includes(profile.role),
      aviso,
    },
  }
}

/** Marcas para la lista de Priorización: qué clientes de la fecha tienen alerta vigente. */
export interface MarcaAlerta {
  id_cliente: number
  identicos: boolean
  duplicado: boolean
  atipico: boolean
}

/** Nunca falla: sin la foto, Priorización sigue andando sin marcas. */
export async function getMarcasAlertas(fecha: string): Promise<MarcaAlerta[]> {
  await requireAuth()
  if (IS_MISIONES || !ES_FECHA.test(fecha)) return []
  const supabase = await createClient()
  await asegurarFoto(supabase, fecha)
  const { data } = await supabase
    .from("pedidos_alertas").select("id_cliente, tipo, identicos:detalle->identicos")
    .eq("fecha_entrega", fecha).eq("vigente", true)
  const m = new Map<number, MarcaAlerta>()
  for (const a of data ?? []) {
    const x = m.get(a.id_cliente) ?? { id_cliente: a.id_cliente, identicos: false, duplicado: false, atipico: false }
    if (a.tipo === "duplicado") {
      x.duplicado = true
      x.identicos = (a.identicos as unknown) === true
    } else x.atipico = true
    m.set(a.id_cliente, x)
  }
  return [...m.values()]
}

export async function crearObservacionAlerta(input: {
  fecha: string
  id_cliente: number | null
  texto: string
}): Promise<{ ok: true } | { error: string }> {
  const profile = await requireAuth()
  if (!EDITORES.includes(profile.role)) return { error: "No tenés permiso para cargar observaciones." }
  if (!ES_FECHA.test(input.fecha)) return { error: "Fecha inválida." }
  const texto = input.texto.trim().slice(0, 2000)
  if (!texto) return { error: "Escribí la observación." }
  const supabase = await createClient()
  const { error } = await supabase.from("pedidos_alertas_observaciones").insert({
    fecha_entrega: input.fecha, id_cliente: input.id_cliente, texto, created_by: profile.id,
  })
  if (error) return { error: error.message }
  revalidatePath(PATH)
  return { ok: true }
}

export async function eliminarObservacionAlerta(id: string): Promise<{ ok: true } | { error: string }> {
  const profile = await requireAuth()
  if (!EDITORES.includes(profile.role)) return { error: "No tenés permiso." }
  const supabase = await createClient()
  const { error } = await supabase.from("pedidos_alertas_observaciones").delete().eq("id", id)
  if (error) return { error: error.message }
  revalidatePath(PATH)
  return { ok: true }
}
