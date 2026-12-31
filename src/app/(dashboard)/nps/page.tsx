import { getNpsDashboard } from "@/actions/nps"
import { getNpsCobertura } from "@/actions/nps-cobertura"
import { listarPlanesNps } from "@/actions/nps-planes"
import { getNpsYtd } from "@/actions/ytd"
import { anioDeParam, anioEnCurso } from "@/lib/anio"
import { NpsClient } from "./_components/nps-client"

export const dynamic = "force-dynamic"

export default async function NpsPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const anio = anioDeParam((await searchParams).anio, 2025)
  const enCurso = anio === anioEnCurso()
  const [datos, planes, cobertura, ytd] = await Promise.all([
    getNpsDashboard(anio),
    listarPlanesNps(),
    getNpsCobertura(anio),
    // El comparativo es «a hoy»: sólo tiene sentido en el año en curso.
    enCurso ? getNpsYtd() : null,
  ])

  if ("error" in datos) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-semibold text-slate-900">NPS</h1>
        <p className="mt-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          No se pudo cargar el dashboard de NPS: {datos.error}
        </p>
      </div>
    )
  }

  return (
    <NpsClient
      data={datos.data}
      planesIniciales={"data" in planes ? planes.data : []}
      cobertura={"data" in cobertura ? cobertura.data : null}
      ytd={ytd}
    />
  )
}
