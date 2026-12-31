import { SelectorAnio } from "@/components/selector-anio"
import { anioDeParam } from "@/lib/anio"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { getOnTime } from "@/actions/on-time"
import { OnTimeClient } from "./on-time-client"

export default async function OnTimePage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const anio = anioDeParam((await searchParams).anio)
  const res = await getOnTime(anio)

  if ("error" in res) {
    return (
      <div className="p-4">
        <Link
          href="/indicadores"
          className="mb-4 inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="mr-1 h-4 w-4" /> Indicadores
        </Link>
        <SelectorAnio anio={anio} />
        <p className="mt-3 text-red-500">Error: {res.error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4 p-4">
      <Link
        href="/indicadores"
        className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="mr-1 h-4 w-4" /> Indicadores
      </Link>
      <div className="flex justify-end">
        <SelectorAnio anio={anio} />
      </div>
      <OnTimeClient
        anio={anio}
        onTime={res.data.onTime}
        vh={res.data.vh}
        vhError={res.data.vhError}
      />
    </div>
  )
}
