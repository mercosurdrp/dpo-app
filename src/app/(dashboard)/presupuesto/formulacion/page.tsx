import { getFormulacion } from "@/actions/presupuesto-formulacion"
import { FormulacionClient } from "./formulacion-client"

/**
 * Formulación del presupuesto por paquete: cada dueño carga el P × Q de su
 * área y lo envía a revisión. Por defecto muestra el año que se está
 * formulando: el siguiente desde septiembre, el actual antes.
 */
export default async function FormulacionPage({
  searchParams,
}: {
  searchParams: Promise<{ anio?: string }>
}) {
  const sp = await searchParams
  const hoy = new Date()
  const porDefecto = hoy.getMonth() >= 8 ? hoy.getFullYear() + 1 : hoy.getFullYear()
  const pedido = sp.anio ? parseInt(sp.anio, 10) : NaN
  const anio =
    !Number.isNaN(pedido) && pedido >= 2020 && pedido <= 2100 ? pedido : porDefecto

  const res = await getFormulacion(anio)
  if ("error" in res) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Formulación del presupuesto</h1>
        <p className="mt-2 text-red-500">Error: {res.error}</p>
      </div>
    )
  }

  return <FormulacionClient data={res.data} anioSugerido={porDefecto} />
}
