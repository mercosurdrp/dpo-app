import { anioDeParam, delAnioOAbiertos } from "@/lib/anio"
import { getTmlKpis, getRegistrosVehiculos, getChoferes, getVehiculos, getTmlMatinalDeRegistros } from "@/actions/registros-vehiculos"
import { getTmlPlanesResumen } from "@/actions/tml-plan-accion"
import { getTmlChoferesExcluidos } from "@/actions/tml-exclusiones"
import { TmlClient } from "./tml-client"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"

export default async function TmlPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const anio = anioDeParam((await searchParams).anio)
  const [kpisRes, registrosRes, choferesRes, vehiculosRes, planesRes, excluidosRes] =
    await Promise.all([
      getTmlKpis({ anio }),
      getRegistrosVehiculos({
        tipo: "egreso",
        fechaDesde: `${anio}-01-01`,
        fechaHasta: `${anio}-12-31`,
        limit: 50,
      }),
      getChoferes(),
      getVehiculos(),
      getTmlPlanesResumen(),
      getTmlChoferesExcluidos(),
    ])

  if ("error" in kpisRes) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Indicadores TML</h1>
        <p className="mt-2 text-red-500">Error: {kpisRes.error}</p>
      </div>
    )
  }

  const registros = "data" in registrosRes ? registrosRes.data : []
  const choferes = "data" in choferesRes ? choferesRes.data : []
  const vehiculos = "data" in vehiculosRes ? vehiculosRes.data : []
  const planesResumen = delAnioOAbiertos(
    "data" in planesRes ? planesRes.data : [],
    anio,
    (r) => r.fuera_meta && r.plan?.estado !== "cerrado",
  )
  const excluidos = "data" in excluidosRes ? excluidosRes.data : []

  const matinalRes =
    registros.length > 0 ? await getTmlMatinalDeRegistros(registros) : null
  const tmlMatinalPorRegistro =
    matinalRes && "data" in matinalRes ? matinalRes.data : {}

  return (
    <div className="space-y-4">
      <Link
        href="/indicadores"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Indicadores
      </Link>
      <TmlClient
        anio={anio}
        kpis={kpisRes.data}
        registros={registros}
        choferes={choferes}
        vehiculos={vehiculos}
        planesResumen={planesResumen}
        tmlMatinalPorRegistro={tmlMatinalPorRegistro}
        excluidos={excluidos}
      />
    </div>
  )
}
