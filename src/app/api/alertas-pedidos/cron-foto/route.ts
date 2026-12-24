// Cron de la FOTO de alertas de pedidos (Pampeana): duplicados y cantidad atípica.
//
// Corre varias veces por día porque los pedidos cambian hasta que se rutean: cada
// corrida actualiza de hoy en adelante y conserva lo que apareció antes. Las fechas
// pasadas quedan congeladas; sólo se completan las que nunca tuvieron foto.
//
// Auth: Bearer CRON_SECRET. Schedule en `vercel.json`.
// Corrida manual de una fecha: ...?fecha=2026-12-26

import { NextRequest, NextResponse } from "next/server"
import { IS_MISIONES } from "@/lib/empresa"
import { hoyArg } from "@/lib/fuera-ruta/sync-chess"
import { fechasPendientes, guardarFoto } from "@/lib/alertas-pedidos/foto"

export const maxDuration = 300

export async function GET(request: NextRequest) {
  const secreto = process.env.CRON_SECRET
  if (!secreto || request.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  }
  if (IS_MISIONES) return NextResponse.json({ ok: true, omitido: "Sólo Pampeana." })

  const fecha = request.nextUrl.searchParams.get("fecha")
  if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return NextResponse.json({ error: "fecha inválida" }, { status: 400 })
  }
  try {
    const fechas = fecha ? [fecha] : await fechasPendientes(hoyArg())
    const resultados = []
    let ok = true
    for (const f of fechas) {
      try {
        resultados.push((await guardarFoto(f)) ?? { fecha: f, omitido: "sin pedidos en el dashboard" })
      } catch (e) {
        ok = false
        resultados.push({ fecha: f, error: e instanceof Error ? e.message : String(e) })
      }
    }
    return NextResponse.json({ ok, resultados }, { status: ok ? 200 : 207 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
