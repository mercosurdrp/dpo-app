import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { redirect } from "next/navigation"
import { getPriorizacionEntrega, getVrlMensual } from "@/actions/priorizacion-entrega"
import { getFueraRuta } from "@/actions/fuera-ruta"
import { getMarcasAlertas } from "@/actions/alertas-pedidos"
import { IS_MISIONES } from "@/lib/empresa"
import { FUERA_RUTA_CHESS_DESDE } from "@/lib/fuera-ruta/chess"
import { PriorizacionClient, FueraRutaSolo } from "./priorizacion-client"

export const dynamic = "force-dynamic"

/**
 * Fecha de entrega por defecto: el DÍA HÁBIL SIGUIENTE.
 * El circuito es: los pedidos se toman un día → al día siguiente se rutean, se pickean
 * y se preparan → se entregan al otro. La pantalla se abre el día del RUTEO, así que
 * lo que hay que priorizar es lo que se entrega mañana.
 */
function proximaFechaEntrega(): string {
  const hoy = new Date()
  const d = new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1))
  // Domingo no se entrega: pasa al lunes.
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export default async function PriorizacionEntregaPage({
  searchParams,
}: {
  searchParams: Promise<{ fecha?: string }>
}) {
  if (IS_MISIONES) redirect("/indicadores")

  const { fecha } = await searchParams
  const fechaEntrega = /^\d{4}-\d{2}-\d{2}$/.test(fecha ?? "") ? fecha! : proximaFechaEntrega()

  // El acumulado mensual y el detalle completo del fuera de ruta viven en
  // ./fuera-de-ruta; acá el fuera de ruta del día sólo marca filas y el botón.
  const [res, vrl, fueraRutaRes, alertas] = await Promise.all([
    getPriorizacionEntrega(fechaEntrega),
    getVrlMensual(13),
    getFueraRuta(fechaEntrega),
    getMarcasAlertas(fechaEntrega),
  ])
  const vrlMeses = "error" in vrl ? [] : vrl.data
  const fueraRuta =
    "error" in fueraRutaRes
      ? {
          fecha: fechaEntrega, filas: [], total_monto: 0, total_bultos: 0, total_hl: 0,
          fuente: fechaEntrega >= FUERA_RUTA_CHESS_DESDE ? "chess" as const : "sheet" as const,
          fuente_ok: false, dias_pactados_en: null, foto: null, no_salieron: 0,
        }
      : fueraRutaRes.data

  return (
    <div className="space-y-4">
      <Link
        href="/indicadores"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Indicadores
      </Link>

      {"error" in res ? (
        // Sin pedidos pendientes (p. ej. una fecha pasada): quedan los cortes y
        // el botón al registro de fuera de ruta, que tiene historia.
        <FueraRutaSolo
          error={res.error}
          fecha={fechaEntrega}
          nFueraRuta={fueraRuta.filas.length}
          nAlertas={alertas.length}
        />
      ) : (
        <PriorizacionClient
          data={res.data}
          vrl={vrlMeses}
          fueraRuta={fueraRuta}
          alertas={alertas}
        />
      )}
    </div>
  )
}
