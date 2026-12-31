import { PRIMER_ANIO, anioDeParam, delAnioOAbiertos } from "@/lib/anio"
import { getTiKpis, getTiPlanesDesvio, getTiPlanesResumen } from "@/actions/tiempo-interno"
import { TiempoInternoClient } from "./tiempo-interno-client"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"

// El umbral va por URL y no por estado del cliente: así el server recalcula
// KPIs, series semanales/mensuales y resumen por chofer con el MISMO código, en
// vez de duplicar la agregación en el navegador y arriesgar que las dos versiones
// se separen con el tiempo.
const MIN_TI_OPERATIVO = 10

export default async function TiempoInternoPage({
  searchParams,
}: {
  searchParams: Promise<{ min?: string; anio?: string }>
}) {
  const sp = await searchParams
  const minTiMinutos = sp.min === String(MIN_TI_OPERATIVO) ? MIN_TI_OPERATIVO : 0

  const anio = anioDeParam(sp.anio)
  const rango = { fechaDesde: `${anio}-01-01`, fechaHasta: `${anio}-12-31` }

  const [kpisRes, planesRes, planesDesvioRes, previosRes] = await Promise.all([
    getTiKpis({ minTiMinutos, ...rango }),
    getTiPlanesResumen(),
    getTiPlanesDesvio(),
    // Fin del año anterior: las reglas de desvío y el antes/después de un plan
    // miran 28 días hacia atrás, y en enero caen en diciembre.
    anio > PRIMER_ANIO
      ? getTiKpis({
          minTiMinutos,
          fechaDesde: `${anio - 1}-11-23`,
          fechaHasta: `${anio - 1}-12-31`,
        })
      : null,
  ])

  if ("error" in kpisRes) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Tiempo Interno</h1>
        <p className="mt-2 text-red-500">Error: {kpisRes.error}</p>
      </div>
    )
  }

  const planesResumen = delAnioOAbiertos(
    "data" in planesRes ? planesRes.data : [],
    anio,
    (r) => r.fuera_meta && r.plan?.estado !== "cerrado",
  )
  const planesDesvio = "data" in planesDesvioRes ? planesDesvioRes.data : []

  return (
    <div className="space-y-4">
      <Link
        href="/indicadores"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Indicadores
      </Link>
      <TiempoInternoClient
        anio={anio}
        kpis={kpisRes.data}
        previos={previosRes && "data" in previosRes ? previosRes.data.registros : []}
        planesResumen={planesResumen}
        planesDesvio={planesDesvio}
      />
    </div>
  )
}
