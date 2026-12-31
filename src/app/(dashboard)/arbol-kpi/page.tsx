import { anioDeParam } from "@/lib/anio"
import { getArbolKpiRechazo } from "@/actions/arbol-kpi"
import { getArbolKpiConfig } from "@/actions/arbol-kpi-config"
import { requireAuth } from "@/lib/session"
import { ArbolKpiClient } from "./arbol-kpi-client"

export const dynamic = "force-dynamic"

export default async function ArbolKpiPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const anio = anioDeParam((await searchParams).anio)
  const profile = await requireAuth()
  const [result, config] = await Promise.all([
    getArbolKpiRechazo(anio),
    getArbolKpiConfig(anio),
  ])

  if ("error" in result) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Árbol KPI</h1>
        <p className="mt-2 text-red-500">Error: {result.error}</p>
      </div>
    )
  }

  return (
    <ArbolKpiClient
      key={anio}
      data={result.data}
      config={config}
      puedeEditar={["admin", "supervisor", "admin_rrhh"].includes(profile.role)}
    />
  )
}
