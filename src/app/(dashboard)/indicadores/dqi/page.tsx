import { SelectorAnio } from "@/components/selector-anio"
import { anioDeParam, anioEnCurso, hoyArgentina } from "@/lib/anio"
import { getDqi } from "@/actions/dqi"
import { requireAuth } from "@/lib/session"
import { DqiClient } from "./dqi-client"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"

// El tablero consulta deposito-esteban (~5s); damos margen para que ni el
// render inicial ni las server actions de refresco corten por timeout.
export const maxDuration = 30

export default async function DqiPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const hoy = hoyArgentina()
  const sp = await searchParams
  const year = anioDeParam(sp.anio, 2024)
  const month = year === anioEnCurso() ? Number(hoy.slice(5, 7)) : 12
  const [res, profile] = await Promise.all([getDqi(year, month), requireAuth()])
  const puedeEditar = ["admin", "supervisor", "admin_rrhh"].includes(profile.role)

  return (
    <div className="space-y-4">
      <Link
        href="/indicadores"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Indicadores
      </Link>
      {"error" in res ? (
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            DQI · Calidad de entrega
          </h1>
          <p className="mt-2 text-red-500">Error: {res.error}</p>
          {/* Sin datos del año nuevo igual hay que poder volver al anterior. */}
          <div className="mt-3">
            <SelectorAnio anio={year} desde={2024} />
          </div>
        </div>
      ) : (
        <DqiClient key={year} initial={res.data} initialYear={year} initialMonth={month} puedeEditar={puedeEditar} />
      )}
    </div>
  )
}
