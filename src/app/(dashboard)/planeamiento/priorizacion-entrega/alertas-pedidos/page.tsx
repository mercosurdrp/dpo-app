import Link from "next/link"
import { ArrowLeft, Copy, FileDown } from "lucide-react"
import { redirect } from "next/navigation"
import { getAlertasPedidos } from "@/actions/alertas-pedidos"
import { IS_MISIONES } from "@/lib/empresa"
import { proximoDiaRepartoART } from "@/lib/radar-rechazos/build"
import { FechaFueraRuta } from "../fuera-de-ruta/fecha-fuera-ruta"
import { AlertasPedidosClient } from "./alertas-client"

export const dynamic = "force-dynamic"

/**
 * Alertas de pedidos para el ruteador: duplicados y cantidad atípica. Muestra sólo lo
 * que dispara cada alerta; la observación del día asienta cómo se resolvieron.
 */
export default async function AlertasPedidosPage({
  searchParams,
}: {
  searchParams: Promise<{ fecha?: string }>
}) {
  if (IS_MISIONES) redirect("/indicadores")
  const { fecha: f } = await searchParams
  // El 28 se levanta el pedido, el 29 se rutea y el 30 se entrega: la pantalla se abre el 29.
  // Lo que se rutea hoy es lo último que se muestra: más adelante todavía no se trabaja.
  const proxima = proximoDiaRepartoART()
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(f ?? "") && f! < proxima ? f! : proxima
  const res = await getAlertasPedidos(fecha)

  return (
    <div className="space-y-4">
      <Link
        href={`/planeamiento/priorizacion-entrega?fecha=${fecha}`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Priorización de entrega
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Copy className="h-6 w-6" /> Alertas de pedidos
          </h1>
          <p className="text-sm text-muted-foreground">
            Posibles duplicados y cantidades fuera de lo normal, antes de rutear. Cada día queda registrado.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <FechaFueraRuta key={fecha} fecha={fecha} max={proxima} />
          {"data" in res && res.data.foto && (
            <a href={`/api/alertas-pedidos/pdf?fecha=${fecha}`} download className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50">
              <FileDown className="h-4 w-4" /> Descargar PDF
            </a>
          )}
        </div>
      </div>
      {"error" in res ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{res.error}</div>
      ) : (
        <AlertasPedidosClient key={fecha} data={res.data} />
      )}
    </div>
  )
}
