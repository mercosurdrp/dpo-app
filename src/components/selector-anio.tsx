"use client"

import { useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Loader2 } from "lucide-react"
import { PRIMER_ANIO, anioEnCurso, aniosHasta } from "@/lib/anio"

/**
 * Selector de año de las pantallas con datos por mes.
 *
 * - Sin `onChange`: guarda el año en la URL (?anio=) y el server recalcula.
 * - Con `onChange`: lo maneja la pantalla (filtro en el cliente).
 */
export function SelectorAnio({
  anio,
  desde = PRIMER_ANIO,
  anios,
  onChange,
  quitar = [],
  className = "text-slate-600",
}: {
  anio: number
  /** Primer año con datos de esta pantalla. */
  desde?: number
  /** Lista explícita, si la pantalla sabe qué años tienen datos. */
  anios?: number[]
  onChange?: (anio: number) => void
  /** Parámetros de la URL que dejan de valer al cambiar de año. */
  quitar?: string[]
  /** Color de la etiqueta (sobre fondo oscuro: "text-white"). */
  className?: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [cargando, startTransition] = useTransition()

  const opciones = [...new Set([...(anios ?? aniosHasta(desde)), anio])].sort((a, b) => b - a)

  function elegir(a: number) {
    if (onChange) return onChange(a)
    const sp = new URLSearchParams(params.toString())
    for (const q of quitar) sp.delete(q)
    if (a === anioEnCurso()) sp.delete("anio")
    else sp.set("anio", String(a))
    const qs = sp.toString()
    startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }))
  }

  return (
    <label className={`inline-flex items-center gap-2 text-sm font-medium ${className}`}>
      Año
      <select
        value={anio}
        disabled={cargando}
        onChange={(e) => elegir(Number(e.target.value))}
        className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900 disabled:opacity-60"
      >
        {opciones.map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </select>
      {cargando && <Loader2 className="size-4 animate-spin text-slate-400" />}
    </label>
  )
}
