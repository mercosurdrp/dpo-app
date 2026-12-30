// «De dónde sale» de un paquete de la formulación, en PDF: ...?anio=2027&area=acarreo

import { NextRequest, NextResponse } from "next/server"
import { getFormulacion, getHistorialPaquete } from "@/actions/presupuesto-formulacion"
import { renderDeDondeSalePdf } from "@/lib/presupuesto/pdf"
import { getProfile } from "@/lib/session"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  if (!(await getProfile())) return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  const anio = Number(request.nextUrl.searchParams.get("anio"))
  const area = request.nextUrl.searchParams.get("area")
  if (!Number.isInteger(anio) || anio < 2020 || anio > 2100) {
    return NextResponse.json({ error: "Año inválido." }, { status: 400 })
  }
  try {
    const res = await getFormulacion(anio)
    if ("error" in res) return NextResponse.json({ error: res.error }, { status: 500 })
    const paquete = res.data.paquetes.find((p) => p.area === area)
    if (!paquete) return NextResponse.json({ error: "No se encontró el paquete." }, { status: 404 })
    const historial = await getHistorialPaquete(paquete.id)
    const pdf = await renderDeDondeSalePdf(res.data, paquete, historial)
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="presupuesto-${anio}-${paquete.area}-de-donde-sale.pdf"`,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
