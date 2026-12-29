"use client"

import { useRouter } from "next/navigation"
import { Input } from "@/components/ui/input"

/** Selector de fecha: recarga la página con `?fecha=`. `max` = última fecha elegible. */
export function FechaFueraRuta({ fecha, max }: { fecha: string; max?: string }) {
  const router = useRouter()
  return (
    <div>
      <label className="text-xs text-muted-foreground">Fecha de entrega</label>
      <Input
        type="date"
        defaultValue={fecha}
        max={max}
        className="w-40"
        onChange={(e) => e.target.value && router.push(`?fecha=${e.target.value}`)}
      />
    </div>
  )
}
