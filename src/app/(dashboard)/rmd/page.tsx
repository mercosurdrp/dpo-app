import { getRmdDashboard } from "@/actions/rmd"
import { getRmdCobertura } from "@/actions/rmd-cobertura"
import { getRmdCruceNps } from "@/actions/rmd-cruce-nps"
import { listarPlanesRmd } from "@/actions/rmd-planes"
import {
  listarGanadoresSorteoRmd,
  resumenSorteoRmd,
} from "@/actions/rmd-sorteo"
import { getRmdYtd } from "@/actions/ytd"
import { anioDeParam, anioEnCurso } from "@/lib/anio"
import { RmdClient } from "./_components/rmd-client"

export const dynamic = "force-dynamic"

export default async function RmdPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const anio = anioDeParam((await searchParams).anio)
  const enCurso = anio === anioEnCurso()
  const [datos, planes, cobertura, resumenSorteo, ganadores, ytd, cruce] = await Promise.all([
    getRmdDashboard(anio),
    listarPlanesRmd(),
    getRmdCobertura(anio),
    resumenSorteoRmd(),
    listarGanadoresSorteoRmd(),
    // El comparativo es «a hoy»: sólo tiene sentido en el año en curso.
    enCurso ? getRmdYtd() : null,
    getRmdCruceNps(anio),
  ])

  if ("error" in datos) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-semibold text-slate-900">RMD</h1>
        <p className="mt-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          No se pudo cargar el dashboard de RMD: {datos.error}
        </p>
      </div>
    )
  }

  return (
    <RmdClient
      data={datos.data}
      planesIniciales={"data" in planes ? planes.data : []}
      cobertura={"data" in cobertura ? cobertura.data : null}
      resumenSorteo={"data" in resumenSorteo ? resumenSorteo.data : null}
      ganadoresSorteo={"data" in ganadores ? ganadores.data : null}
      ytd={ytd}
      cruceNps={"data" in cruce ? cruce.data : null}
    />
  )
}
