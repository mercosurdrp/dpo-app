import { SelectorAnio } from "@/components/selector-anio"
import { anioDeParam } from "@/lib/anio"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { getDesvioPlanKpis } from "@/actions/desvio-plan"
import { getSeguimientoDesvioPlan } from "@/actions/desvio-plan-seguimiento"
import { DesvioPlanClient } from "./desvio-plan-client"

export default async function DesvioPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const anio = anioDeParam((await searchParams).anio)
  const [res, seg] = await Promise.all([getDesvioPlanKpis(anio), getSeguimientoDesvioPlan()])

  if ("error" in res) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Desvío s/ tiempo planificado
        </h1>
        <p className="mt-2 text-red-500">Error: {res.error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <Link
        href="/indicadores"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Indicadores
      </Link>
      <div className="flex justify-end">
        <SelectorAnio anio={anio} />
      </div>
      <DesvioPlanClient
        key={anio}
        kpis={res.data}
        seguimiento={"error" in seg ? null : seg.data}
        seguimientoError={"error" in seg ? seg.error : null}
      />
    </div>
  )
}
