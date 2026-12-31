import { anioDeParam, finDeAnio } from "@/lib/anio"
import { getTiempoRutaKpis, getChecklists } from "@/actions/checklist-vehiculos"
import { getVehiculos } from "@/actions/registros-vehiculos"
import { getTiempoRutaClientes } from "@/actions/tiempo-ruta-cliente"
import { getPlanesTiempoRuta } from "@/actions/tiempo-ruta-planes"
import { TiempoRutaClient } from "./tiempo-ruta-client"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"

export default async function TiempoRutaPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const anio = anioDeParam((await searchParams).anio)
  // El detalle por PDV se mira sobre el año corrido: con menos historia la mediana
  // por cliente queda armada con 4-5 visitas y no aguanta una discusión.
  const hoy = finDeAnio(anio)
  const desde = `${anio}-01-01`

  const [kpisRes, checklistsRes, vehiculosRes, clientesRes, planesRes] = await Promise.all([
    // Con los tres meses previos: el detalle por camión mira 91 días hacia atrás.
    getTiempoRutaKpis({ fechaDesde: `${anio - 1}-10-01`, fechaHasta: hoy }),
    getChecklists({ tipo: "retorno", fechaDesde: desde, fechaHasta: hoy, limit: 50 }),
    getVehiculos(),
    getTiempoRutaClientes(desde, hoy),
    getPlanesTiempoRuta(),
  ])

  if ("error" in kpisRes) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Tiempo en Ruta</h1>
        <p className="mt-2 text-red-500">Error: {kpisRes.error}</p>
      </div>
    )
  }

  const checklists = "data" in checklistsRes ? checklistsRes.data : []
  const vehiculos = "data" in vehiculosRes ? vehiculosRes.data : []

  return (
    <div className="space-y-4">
      <Link
        href="/indicadores"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Indicadores
      </Link>
      <TiempoRutaClient
        key={anio}
        anio={anio}
        hasta={hoy}
        kpis={kpisRes.data}
        checklists={checklists}
        vehiculos={vehiculos}
        clientes={"data" in clientesRes ? clientesRes.data : null}
        planes={"data" in planesRes ? planesRes.data : []}
      />
    </div>
  )
}
