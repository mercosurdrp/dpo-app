"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { requireAuth } from "@/lib/session"
import { IS_MISIONES } from "@/lib/empresa"
import { proximoDiaRepartoART } from "@/lib/radar-rechazos/build"
import { leerAlertas, type AlertasFecha } from "@/lib/alertas-pedidos/leer"

type Result<T> = { data: T } | { error: string }

const PATH = "/planeamiento/priorizacion-entrega/alertas-pedidos"
const EDITORES = ["admin", "supervisor", "admin_rrhh"]
const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/

export interface ObservacionAlerta {
  id: string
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

export interface AlertasPedidosDia extends AlertasFecha {
  fecha: string
  observaciones: ObservacionAlerta[]
  mes: DiaAlertas[]
  puede_editar: boolean
}

/** Lo posterior a la entrega que se rutea hoy no se muestra: todavía no se trabaja. */
const esFutura = (fecha: string) => fecha > proximoDiaRepartoART()

/** Sólo lee la foto guardada: la saca el cron, abrir la página no consulta la base de Ventas. */
export async function getAlertasPedidos(fecha: string): Promise<Result<AlertasPedidosDia>> {
  const profile = await requireAuth()
  if (IS_MISIONES) return { error: "Sólo disponible en Pampeana." }
  if (!ES_FECHA.test(fecha) || esFutura(fecha)) return { error: "Fecha inválida." }

  const supabase = await createClient()

  const [y, m] = fecha.split("-").map(Number)
  const ym = fecha.slice(0, 7)
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const desde = `${ym}-01`
  const hasta = `${ym}-${ultimo}`

  const [alertas, obs, mesDias, mesAlertas, mesObs] = await Promise.all([
    leerAlertas(supabase, fecha).catch((e: Error) => ({ error: e })),
    supabase.from("pedidos_alertas_observaciones")
      .select("id, texto, created_at, autor:profiles!pedidos_alertas_observaciones_created_by_fkey(nombre)")
      .eq("fecha_entrega", fecha).order("created_at"),
    supabase.from("pedidos_alertas_dias").select("fecha_entrega")
      .gte("fecha_entrega", desde).lte("fecha_entrega", hasta),
    supabase.from("pedidos_alertas").select("fecha_entrega, tipo")
      .gte("fecha_entrega", desde).lte("fecha_entrega", hasta).limit(5000),
    supabase.from("pedidos_alertas_observaciones").select("fecha_entrega")
      .gte("fecha_entrega", desde).lte("fecha_entrega", hasta).limit(5000),
  ])
  const falla = [obs, mesDias, mesAlertas, mesObs].find((r) => r.error)?.error
  if ("error" in alertas || falla) {
    const motivo = "error" in alertas ? alertas.error.message : falla?.message
    return { error: `No se pudieron leer las alertas: ${motivo}` }
  }

  const conFoto = new Set((mesDias.data ?? []).map((d) => d.fecha_entrega as string))
  const fechasMes = Array.from({ length: ultimo }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`)
    .filter((f) => !esFutura(f))
  const mes: DiaAlertas[] = fechasMes.map((f) => {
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
      ...alertas,
      observaciones: (obs.data ?? []).map((o) => {
        const autor = o.autor as { nombre: string } | { nombre: string }[] | null
        return {
          id: o.id, texto: o.texto, created_at: o.created_at,
          autor_nombre: (Array.isArray(autor) ? autor[0]?.nombre : autor?.nombre) ?? null,
        }
      }),
      mes,
      puede_editar: EDITORES.includes(profile.role),
    },
  }
}

/** Marcas para la lista de Priorización: qué clientes de la fecha tienen alerta vigente. */
export interface MarcaAlerta {
  id_cliente: number
  duplicado: boolean
  atipico: boolean
}

/** Nunca falla: sin la foto, Priorización sigue andando sin marcas. */
export async function getMarcasAlertas(fecha: string): Promise<MarcaAlerta[]> {
  await requireAuth()
  if (IS_MISIONES || !ES_FECHA.test(fecha) || esFutura(fecha)) return []
  const supabase = await createClient()
  const { data } = await supabase
    .from("pedidos_alertas").select("id_cliente, tipo")
    .eq("fecha_entrega", fecha).eq("vigente", true)
  const m = new Map<number, MarcaAlerta>()
  for (const a of data ?? []) {
    const x = m.get(a.id_cliente) ?? { id_cliente: a.id_cliente, duplicado: false, atipico: false }
    if (a.tipo === "duplicado") x.duplicado = true
    else x.atipico = true
    m.set(a.id_cliente, x)
  }
  return [...m.values()]
}

export async function crearObservacionAlerta(input: {
  fecha: string
  texto: string
}): Promise<{ ok: true } | { error: string }> {
  const profile = await requireAuth()
  if (!EDITORES.includes(profile.role)) return { error: "No tenés permiso para cargar observaciones." }
  if (!ES_FECHA.test(input.fecha)) return { error: "Fecha inválida." }
  const texto = input.texto.trim().slice(0, 2000)
  if (!texto) return { error: "Escribí la observación." }
  const supabase = await createClient()
  const { error } = await supabase.from("pedidos_alertas_observaciones").insert({
    fecha_entrega: input.fecha, texto, created_by: profile.id,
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
