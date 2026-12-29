// PDF de las alertas de pedidos de una fecha: ...?fecha=2026-12-30
// Sin fecha, la entrega que se rutea hoy.

import { NextRequest, NextResponse } from "next/server"
import { IS_MISIONES } from "@/lib/empresa"
import { leerAlertas } from "@/lib/alertas-pedidos/leer"
import { nombrePdf, renderAlertasPdf } from "@/lib/alertas-pedidos/pdf"
import { proximoDiaRepartoART } from "@/lib/radar-rechazos/build"
import { getProfile } from "@/lib/session"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  if (!(await getProfile())) return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  if (IS_MISIONES) return NextResponse.json({ error: "Sólo disponible en Pampeana." }, { status: 404 })

  const proxima = proximoDiaRepartoART()
  const fecha = request.nextUrl.searchParams.get("fecha") ?? proxima
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > proxima) {
    return NextResponse.json({ error: "Fecha inválida." }, { status: 400 })
  }
  try {
    const { foto, ...alertas } = await leerAlertas(await createClient(), fecha)
    if (!foto) return NextResponse.json({ error: "No hay foto de esa fecha." }, { status: 404 })
    const pdf = await renderAlertasPdf(fecha, { foto, ...alertas })
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${nombrePdf(fecha)}"`,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
