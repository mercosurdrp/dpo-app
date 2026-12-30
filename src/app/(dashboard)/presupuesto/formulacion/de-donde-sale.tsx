"use client"

import { useEffect, useState } from "react"
import { FileText } from "lucide-react"
import {
  getHistorialPaquete,
  type FormulacionData,
  type LineaFormulacion,
  type PaqueteFormulacion,
} from "@/actions/presupuesto-formulacion"
import { importesLinea, sumar } from "@/lib/presupuesto/formulacion"
import type { CambioHistorial } from "@/lib/presupuesto/historial"
import { AcarreoCalculo } from "./acarreo-calculo"
import { fmt$, fmtN } from "./formato"

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })

/** Valor único si no cambia en el año; si no, el rango. */
function rango(v: number[]): string {
  const min = Math.min(...v)
  const max = Math.max(...v)
  return min === max ? fmtN(min) : `${fmtN(min)} a ${fmtN(max)}`
}

/**
 * De dónde sale cada número del paquete: el cálculo (Acarreo), la justificación
 * de cada línea y el historial de cambios. Todo sale también en PDF.
 */
export function DeDondeSale({
  data,
  paquete,
  lineas,
  bloqueado,
  onSaved,
}: {
  data: FormulacionData
  paquete: PaqueteFormulacion
  lineas: LineaFormulacion[]
  bloqueado: boolean
  onSaved: () => void
}) {
  const sinJustificar = lineas.filter((l) => !l.justificacion).length
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Cómo se llegó a cada número del paquete y qué se fue cambiando.
        </p>
        <a
          href={`/api/presupuesto/formulacion/pdf?anio=${data.anio}&area=${paquete.area}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-8 items-center gap-1 rounded-lg border bg-white px-3 text-sm font-medium hover:bg-slate-50"
        >
          <FileText className="size-4" /> Ver en PDF
        </a>
      </div>

      {paquete.area === "acarreo" && (
        <AcarreoCalculo
          // Al guardar llegan supuestos nuevos: se rearma el formulario con ellos.
          key={data.acarreo.guardadoAt ?? "inicial"}
          data={data}
          paqueteId={paquete.id}
          lineas={lineas}
          bloqueado={bloqueado}
          onSaved={onSaved}
        />
      )}

      <section className="space-y-2">
        <h3 className="font-semibold text-slate-900">Líneas cargadas ({lineas.length})</h3>
        {sinJustificar > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {sinJustificar === 1 ? "Hay 1 línea" : `Hay ${sinJustificar} líneas`} sin justificación. Se
            escribe al editar la línea, en la solapa Presupuesto.
          </p>
        )}
        {lineas.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">Sin líneas cargadas.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Línea</th>
                  <th className="px-3 py-2 font-medium">Cuenta</th>
                  <th className="px-3 py-2 text-right font-medium">Total {data.anio}</th>
                  <th className="px-3 py-2 font-medium">De dónde sale</th>
                  <th className="px-3 py-2 font-medium">Última carga</th>
                </tr>
              </thead>
              <tbody>
                {lineas.map((l) => (
                  <tr key={l.id} className="border-t align-top">
                    <td className="px-3 py-2">
                      <span className="font-medium text-slate-900">{l.detalle || "Sin detalle"}</span>
                      <span className="block text-[10px] text-muted-foreground">{l.rubro}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                      {l.tipo === "volumen" ? (
                        "Volumen"
                      ) : (
                        <>
                          Q {rango(l.q)} {l.driver ? `(${l.driver.toLowerCase()})` : ""}
                          <span className="block">× P {rango(l.p)}</span>
                        </>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">
                      {l.tipo === "volumen" ? `${fmtN(Math.round(sumar(l.q)))} HL` : fmt$(sumar(importesLinea(l)))}
                    </td>
                    <td className="min-w-64 px-3 py-2">
                      {l.justificacion ?? <span className="text-amber-800">Sin justificación</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                      {fechaHora(l.updated_at)}
                      <span className="block">{l.updated_by_nombre ?? "—"}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Historial paqueteId={paquete.id} version={data} />
    </div>
  )
}

function Historial({ paqueteId, version }: { paqueteId: string; version: unknown }) {
  const [res, setRes] = useState<{ data: CambioHistorial[] } | { error: string } | null>(null)

  // `version` cambia con cada refresco de la página: se vuelve a leer.
  useEffect(() => {
    let vigente = true
    getHistorialPaquete(paqueteId).then((r) => {
      if (vigente) setRes(r)
    })
    return () => {
      vigente = false
    }
  }, [paqueteId, version])

  return (
    <section className="space-y-2">
      <h3 className="font-semibold text-slate-900">Historial de cambios</h3>
      {!res ? (
        <p className="text-xs text-muted-foreground">Cargando…</p>
      ) : "error" in res ? (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">{res.error}</p>
      ) : res.data.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          Todavía no hay cambios registrados.
        </p>
      ) : (
        <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border text-xs">
          {res.data.map((c) => (
            <li key={c.id} className="px-3 py-2">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-medium text-slate-900">{c.titulo}</span>
                <span className="text-muted-foreground">
                  {fechaHora(c.fecha)} · {c.usuario ?? "Sin usuario"}
                </span>
              </div>
              <ul className="mt-0.5 text-slate-700">
                {c.cambios.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
