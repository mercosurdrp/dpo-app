"use client"

import { Fragment, useMemo, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileDown,
  Loader2,
  MessageSquareWarning,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Wallet,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  abrirFormulacion,
  asignarResponsable,
  cambiarEstadoPaquete,
  eliminarLinea,
  exportarFormulacion,
  guardarInflacion,
  type AccionPaquete,
  type FormulacionData,
  type LineaFormulacion,
  type PaqueteFormulacion,
} from "@/actions/presupuesto-formulacion"
import {
  AREA_HOJAS_EXCEL,
  AREA_LABELS,
  CATEGORIAS_VOLUMEN,
  ESTADO_BADGE,
  ESTADO_LABELS,
  MESES_CORTOS,
  FACTORES_OPERATIVOS,
  driversOperativos,
  importesLinea,
  indiceInflacion,
  normalizarRubro,
  num,
  sumar,
  sumarMeses,
  type AreaPresupuesto,
} from "@/lib/presupuesto/formulacion"
import { InversionFormDialog } from "@/components/presupuesto/inversion-form-dialog"
import { eliminarInversion } from "@/actions/presupuesto-inversiones"
import { getSignedUrl } from "@/actions/presupuesto"
import { abrirArchivo as abrirArchivoEnVisor } from "@/lib/abrir-archivo"
import type { InversionConDetalle } from "@/types/database"
import { LineaDialog } from "./linea-dialog"
import { fmt$, fmtM, fmtN, fmtPct } from "./formato"

const RUBRO_VOLUMEN = "VOLUMEN"

interface Props {
  data: FormulacionData
  anioSugerido: number
}

export function FormulacionClient({ data, anioSugerido }: Props) {
  const router = useRouter()
  const { anio, paquetes, lineas, referencia, esGestor, perfilId } = data
  const [pending, startTransition] = useTransition()

  const propio = paquetes.find((p) => p.responsable_id === perfilId)
  const [areaSel, setAreaSel] = useState<AreaPresupuesto | null>(
    propio?.area ?? paquetes[0]?.area ?? null,
  )
  const paquete = paquetes.find((p) => p.area === areaSel) ?? null

  function refrescar() {
    router.refresh()
  }

  function ejecutar(fn: () => Promise<{ error: string } | { data: unknown }>) {
    startTransition(async () => {
      const res = await fn()
      if ("error" in res) alert(res.error)
      else refrescar()
    })
  }

  // Totales por paquete, del año formulado y del presupuesto del año anterior.
  const resumen = (() => {
    return paquetes.map((pq) => {
      const propias = lineas.filter((l) => l.paquete_id === pq.id)
      const meses = sumarMeses(propias.map(importesLinea))
      const rubros = new Set([
        ...data.rubrosPorArea[pq.area],
        ...propias.filter((l) => l.tipo === "gasto").map((l) => l.rubro),
      ])
      let pptoPrev = 0
      let hayPrev = false
      for (const r of rubros) {
        const ref = referencia[normalizarRubro(r)]
        if (ref?.ppto != null) {
          pptoPrev += ref.ppto
          hayPrev = true
        }
      }
      return {
        pq,
        meses,
        total: sumar(meses),
        pptoPrev: hayPrev ? pptoPrev : null,
        nLineas: propias.filter((l) => l.tipo === "gasto").length,
        capex: sumar(
          data.inversiones
            .filter((i) => i.paquete_area === pq.area && i.estado !== "cancelada")
            .map((i) => i.monto_estimado ?? 0),
        ),
      }
    })
  })()

  const volumenMeses = useMemo(
    () => sumarMeses(lineas.filter((l) => l.tipo === "volumen").map((l) => l.q)),
    [lineas],
  )
  const volumenTotal = sumar(volumenMeses)
  const totalGeneral = sumar(resumen.map((r) => r.total))
  const capexGeneral = sumar(resumen.map((r) => r.capex))
  const sinPaquete = data.inversiones.filter((i) => !i.paquete_area && i.estado !== "cancelada")
  const pptoPrevGeneral = resumen.some((r) => r.pptoPrev != null)
    ? sumar(resumen.map((r) => r.pptoPrev ?? 0))
    : null

  function cambiarAnio(v: string | null) {
    if (v) router.push(`/presupuesto/formulacion?anio=${v}`)
  }

  function exportar() {
    startTransition(async () => {
      const res = await exportarFormulacion(anio)
      if ("error" in res) {
        alert(res.error)
        return
      }
      const bin = atob(res.data.base64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const url = URL.createObjectURL(
        new Blob([bytes], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      )
      const a = document.createElement("a")
      a.href = url
      a.download = res.data.nombre
      a.click()
      URL.revokeObjectURL(url)
    })
  }

  const anios = [anioSugerido - 1, anioSugerido, anioSugerido + 1]
  if (!anios.includes(anio)) anios.push(anio)
  anios.sort()

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/presupuesto"
            className="mb-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-slate-900"
          >
            <ArrowLeft className="size-3" /> Presupuesto
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <Wallet className="size-6 text-slate-700" />
            Formulación del presupuesto {anio}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Cada dueño de paquete carga el P × Q de su área mes a mes, con el
            driver y la justificación de cada línea, y lo envía a revisión. El
            consolidado se arma solo.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="w-32">
            <Select value={String(anio)} onValueChange={cambiarAnio}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {anios.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    Año {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {paquetes.length > 0 && (
            <Button variant="outline" onClick={exportar} disabled={pending}>
              {pending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <FileDown className="mr-1 size-4" />}
              Exportar Excel
            </Button>
          )}
        </div>
      </div>

      {paquetes.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="font-medium text-slate-900">
            La formulación {anio} todavía no está abierta.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Al abrirla se crean los 7 paquetes (Administración, Ventas, RRHH,
            Depósito, Flota, Entrega y Acarreo) y se avisa a cada dueño.
          </p>
          {esGestor && (
            <Button
              className="mt-4"
              disabled={pending}
              onClick={() => ejecutar(() => abrirFormulacion(anio))}
            >
              {pending && <Loader2 className="mr-1 size-4 animate-spin" />}
              Abrir formulación {anio}
            </Button>
          )}
        </div>
      ) : (
        <>
          {/* Resumen por paquete */}
          <section className="overflow-x-auto rounded-xl border bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Paquete</th>
                  <th className="px-3 py-2 text-left font-medium">Dueño</th>
                  <th className="px-3 py-2 text-left font-medium">Estado</th>
                  <th className="px-3 py-2 text-right font-medium">Líneas</th>
                  <th className="px-3 py-2 text-right font-medium">Total {anio}</th>
                  <th className="px-3 py-2 text-right font-medium">Ppto {anio - 1}</th>
                  <th className="px-3 py-2 text-right font-medium">Var.</th>
                  <th className="px-3 py-2 text-right font-medium">Inversiones</th>
                </tr>
              </thead>
              <tbody>
                {resumen.map(({ pq, total, pptoPrev, nLineas, capex }) => (
                  <tr
                    key={pq.id}
                    onClick={() => setAreaSel(pq.area)}
                    className={`cursor-pointer border-t hover:bg-slate-50 ${pq.area === areaSel ? "bg-blue-50/60" : ""}`}
                  >
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {AREA_LABELS[pq.area]}
                      {pq.responsable_id === perfilId && (
                        <span className="ml-2 text-xs font-normal text-blue-700">(tuyo)</span>
                      )}
                    </td>
                    <td className="px-3 py-2">{pq.responsable_nombre ?? <span className="text-amber-700">Sin asignar</span>}</td>
                    <td className="px-3 py-2">
                      <EstadoBadge estado={pq.estado} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{nLineas}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtM(total)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{fmtM(pptoPrev)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      <Variacion nuevo={total} previo={pptoPrev} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{capex ? fmtM(capex) : "—"}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 bg-slate-50 font-semibold">
                <tr>
                  <td className="px-3 py-2" colSpan={4}>
                    Total
                    <span className="ml-3 text-xs font-normal text-muted-foreground">
                      {resumen.filter((r) => r.pq.estado === "aprobado").length} de {resumen.length} paquetes aprobados
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtM(totalGeneral)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{fmtM(pptoPrevGeneral)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    <Variacion nuevo={totalGeneral} previo={pptoPrevGeneral} />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtM(capexGeneral)}</td>
                </tr>
                <tr className="font-normal text-slate-700">
                  <td className="px-3 py-1.5" colSpan={4}>
                    Volumen presupuestado (Ventas)
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{fmtN(volumenTotal)} HL</td>
                  <td className="px-3 py-1.5 text-right text-xs text-muted-foreground" colSpan={3}>
                    {volumenTotal > 0 ? `${fmt$(totalGeneral / volumenTotal)} por HL` : "sin volumen cargado"}
                  </td>
                </tr>
              </tfoot>
            </table>
            {sinPaquete.length > 0 && (
              <p className="border-t px-3 py-2 text-xs text-amber-800">
                Hay {sinPaquete.length} {sinPaquete.length === 1 ? "inversión" : "inversiones"} {anio} sin
                paquete ({fmtM(sumar(sinPaquete.map((i) => i.monto_estimado ?? 0)))}): asignales el paquete
                desde la solapa Inversiones de Presupuesto.
              </p>
            )}
            {data.referenciaAviso && (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                Referencia {anio - 1}: {data.referenciaAviso}
              </p>
            )}
          </section>

          <DriversCard
            anio={anio}
            volumen={lineas.filter((l) => l.tipo === "volumen")}
          />

          <InflacionCard
            anio={anio}
            pct={data.inflacionPct}
            editable={esGestor}
            onSaved={refrescar}
          />

          {paquete && (
            <PaquetePanel
              key={paquete.id}
              data={data}
              paquete={paquete}
              pending={pending}
              ejecutar={ejecutar}
              onSaved={refrescar}
            />
          )}
        </>
      )}
    </div>
  )
}

// =============================================
// Piezas
// =============================================

function EstadoBadge({ estado }: { estado: PaqueteFormulacion["estado"] }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${ESTADO_BADGE[estado]}`}>
      {ESTADO_LABELS[estado]}
    </span>
  )
}

function Variacion({ nuevo, previo }: { nuevo: number; previo: number | null }) {
  if (previo == null || previo === 0 || nuevo === 0) return <span className="text-muted-foreground">—</span>
  const v = ((nuevo - previo) / Math.abs(previo)) * 100
  return <span className={v > 0 ? "text-red-700" : "text-emerald-700"}>{fmtPct(v)}</span>
}

function DriversCard({
  anio,
  volumen,
}: {
  anio: number
  volumen: LineaFormulacion[]
}) {
  const filas = driversOperativos(volumen)
  const f = FACTORES_OPERATIVOS
  return (
    <section className="rounded-xl border bg-white p-4">
      <h2 className="font-semibold text-slate-900">Drivers operativos {anio}</h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Salen del volumen que carga Ventas, con factores reales de 2026
        (aproximados). Sirven de Q para Depósito y Acarreo.
      </p>
      {volumen.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          Ventas todavía no cargó el volumen.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium">Driver</th>
                {MESES_CORTOS.map((m) => (
                  <th key={m} className="px-1 text-right font-medium">{m}</th>
                ))}
                <th className="px-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((d) => (
                <tr key={d.clave} className="border-t" title={d.nota}>
                  <td className="py-1 pr-2">
                    <span className="font-medium text-slate-900">{d.label}</span>
                    <span className="block text-[10px] text-muted-foreground">{d.nota}</span>
                  </td>
                  {d.meses.map((v, i) => (
                    <td key={i} className="px-1 text-right">{fmtN(Math.round(v))}</td>
                  ))}
                  <td className="px-2 text-right font-semibold">{fmtN(Math.round(sumar(d.meses)))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        Factores 2026: {f.bultosPorHl} bultos por HL (ene–oct) · {f.hlPorPallet} HL por pallet y{" "}
        {f.palletsPorRetiro} pallets por camión (Recepción de acarreo, jun–oct). Los viajes de
        reparto los carga Flota/Entrega en su paquete.
      </p>
    </section>
  )
}

function InflacionCard({
  anio,
  pct,
  editable,
  onSaved,
}: {
  anio: number
  pct: number[]
  editable: boolean
  onSaved: () => void
}) {
  const [valores, setValores] = useState(pct.map((v) => (v ? String(v) : "")))
  const [pending, startTransition] = useTransition()
  const nums = valores.map((v) => num(v.replace(",", ".")))
  const indice = indiceInflacion(nums)
  const cambiado = nums.some((v, i) => v !== pct[i])

  return (
    <section className="rounded-xl border bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">Inflación estimada {anio}</h2>
          <p className="text-xs text-muted-foreground">
            % mensual. Con esto cada dueño indexa sus precios desde el valor de
            diciembre {anio - 1}.{!editable && " La cargan los gestores del presupuesto."}
          </p>
        </div>
        {editable && cambiado && (
          <Button
            size="sm"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const res = await guardarInflacion(anio, nums)
                if ("error" in res) alert(res.error)
                else onSaved()
              })
            }
          >
            {pending && <Loader2 className="mr-1 size-4 animate-spin" />}
            Guardar inflación
          </Button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th />
              {MESES_CORTOS.map((m) => (
                <th key={m} className="px-0.5 text-center font-medium">{m}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="pr-2 font-medium">% mes</td>
              {valores.map((v, i) => (
                <td key={i} className="px-0.5">
                  <Input
                    className="h-8 w-16 px-1 text-right text-xs"
                    inputMode="decimal"
                    value={v}
                    disabled={!editable}
                    onChange={(e) =>
                      setValores((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))
                    }
                  />
                </td>
              ))}
            </tr>
            <tr className="text-muted-foreground">
              <td className="pr-2 font-medium">Índice</td>
              {indice.map((v, i) => (
                <td key={i} className="px-1 py-1 text-center tabular-nums">
                  {v.toLocaleString("es-AR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}

function PaquetePanel({
  data,
  paquete,
  pending,
  ejecutar,
  onSaved,
}: {
  data: FormulacionData
  paquete: PaqueteFormulacion
  pending: boolean
  ejecutar: (fn: () => Promise<{ error: string } | { data: unknown }>) => void
  onSaved: () => void
}) {
  const { anio, perfilId, esGestor, referencia } = data
  const dueno = paquete.responsable_id === perfilId
  const bloqueado =
    paquete.estado === "aprobado" ||
    (paquete.estado === "enviado" && (dueno || !esGestor)) ||
    (!dueno && !esGestor)
  const lineas = data.lineas.filter((l) => l.paquete_id === paquete.id)
  const gastos = lineas.filter((l) => l.tipo === "gasto")
  const volumen = lineas.filter((l) => l.tipo === "volumen")

  const [abiertos, setAbiertos] = useState<Set<string>>(new Set())
  const [soloConCarga, setSoloConCarga] = useState(false)
  const [buscar, setBuscar] = useState("")
  const [observacion, setObservacion] = useState("")
  const [verObservar, setVerObservar] = useState(false)
  const [dialogo, setDialogo] = useState<{
    tipo: "gasto" | "volumen"
    rubro: string | null
    linea: LineaFormulacion | null
  } | null>(null)

  const rubrosSugeridos = data.rubrosPorArea[paquete.area]
  const rubros = (() => {
    const todos = [...new Set([...rubrosSugeridos, ...gastos.map((l) => l.rubro)])]
    const q = normalizarRubro(buscar)
    return todos
      .map((rubro) => {
        const delRubro = gastos.filter((l) => l.rubro === rubro)
        const ref = referencia[normalizarRubro(rubro)]
        return {
          rubro,
          lineas: delRubro,
          total: sumar(sumarMeses(delRubro.map(importesLinea))),
          ref,
        }
      })
      .filter((r) => (!soloConCarga || r.lineas.length > 0) && (!q || r.rubro.includes(q)))
      .sort((a, b) => {
        // Primero lo cargado, después lo que tuvo presupuesto el año anterior.
        if (!!a.lineas.length !== !!b.lineas.length) return a.lineas.length ? -1 : 1
        return (b.ref?.ppto ?? 0) - (a.ref?.ppto ?? 0)
      })
  })()

  const totalMeses = sumarMeses(gastos.map(importesLinea))

  function toggle(rubro: string) {
    setAbiertos((prev) => {
      const n = new Set(prev)
      if (n.has(rubro)) n.delete(rubro)
      else n.add(rubro)
      return n
    })
  }

  function accion(a: AccionPaquete, obs?: string) {
    ejecutar(() => cambiarEstadoPaquete(paquete.id, a, obs))
  }

  return (
    <section className="space-y-4 rounded-xl border bg-white p-4">
      {/* Cabecera del paquete */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            Paquete {AREA_LABELS[paquete.area]} <EstadoBadge estado={paquete.estado} />
          </h2>
          <p className="text-xs text-muted-foreground">
            Equivale a la hoja {AREA_HOJAS_EXCEL[paquete.area]} del Excel {anio - 1}.
            {paquete.enviado_at &&
              ` Enviado el ${new Date(paquete.enviado_at).toLocaleDateString("es-AR")}.`}
            {paquete.revisado_at &&
              ` Revisado por ${paquete.revisado_por_nombre ?? "—"} el ${new Date(paquete.revisado_at).toLocaleDateString("es-AR")}.`}
          </p>
          <div className="mt-2 flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Dueño:</span>
            {esGestor ? (
              <div className="w-60">
                <Select
                  value={paquete.responsable_id ?? ""}
                  onValueChange={(v: string | null) =>
                    ejecutar(() => asignarResponsable(paquete.id, v || null))
                  }
                >
                  <SelectTrigger className="h-8">
                    {/* Sin children muestra el id crudo. */}
                    <SelectValue>
                      {(v: string | null) =>
                        data.usuarios.find((u) => u.id === v)?.nombre ?? "Elegir dueño"
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {data.usuarios.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <span className="font-medium">{paquete.responsable_nombre ?? "Sin asignar"}</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(dueno || esGestor) && (paquete.estado === "borrador" || paquete.estado === "observado") && (
            <Button disabled={pending || gastos.length === 0} onClick={() => {
              if (confirm(`¿Enviar el paquete ${AREA_LABELS[paquete.area]} a revisión? No vas a poder modificarlo hasta la devolución.`)) accion("enviar")
            }}>
              <Send className="mr-1 size-4" /> Enviar a revisión
            </Button>
          )}
          {esGestor && !dueno && paquete.estado === "enviado" && (
            <>
              <Button disabled={pending} onClick={() => accion("aprobar")}>
                <CheckCircle2 className="mr-1 size-4" /> Aprobar
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => setVerObservar((v) => !v)}>
                <MessageSquareWarning className="mr-1 size-4" /> Observar
              </Button>
            </>
          )}
          {esGestor && (paquete.estado === "aprobado" || paquete.estado === "enviado") && (
            <Button variant="outline" disabled={pending} onClick={() => {
              if (confirm("¿Reabrir el paquete? Vuelve a «En carga» y el dueño puede modificarlo.")) accion("reabrir")
            }}>
              <RotateCcw className="mr-1 size-4" /> Reabrir
            </Button>
          )}
        </div>
      </div>

      {verObservar && (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <Textarea
            rows={2}
            value={observacion}
            onChange={(e) => setObservacion(e.target.value)}
            placeholder="Qué tiene que corregir el dueño"
          />
          <Button
            size="sm"
            disabled={pending || !observacion.trim()}
            onClick={() => {
              accion("observar", observacion)
              setVerObservar(false)
              setObservacion("")
            }}
          >
            Enviar observación
          </Button>
        </div>
      )}

      {paquete.estado === "observado" && paquete.observacion && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span className="font-medium">Observación de {paquete.revisado_por_nombre ?? "revisión"}:</span>{" "}
          {paquete.observacion}
        </div>
      )}

      {!dueno && !esGestor && (
        <p className="text-sm text-muted-foreground">
          Estás viendo un paquete que no es tuyo: sólo lo puede cargar su dueño.
        </p>
      )}

      {/* Volumen (sólo Ventas) */}
      {paquete.area === "ventas" && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900">Volumen {anio} (HL)</h3>
            {!bloqueado && (
              <Button size="sm" variant="outline" onClick={() => setDialogo({ tipo: "volumen", rubro: RUBRO_VOLUMEN, linea: null })}>
                <Plus className="mr-1 size-4" /> Agregar categoría
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Es el driver del resto de los paquetes y la base del $/HL. Apertura sugerida: {CATEGORIAS_VOLUMEN.join(", ")}.
          </p>
          <TablaMeses
            filas={volumen.map((l) => ({ linea: l, valores: l.q, etiqueta: l.detalle ?? "—" }))}
            unidad="HL"
            bloqueado={bloqueado}
            onEditar={(l) => setDialogo({ tipo: "volumen", rubro: RUBRO_VOLUMEN, linea: l })}
            onBorrar={(l) => confirm("¿Borrar esta categoría de volumen?") && ejecutar(() => eliminarLinea(l.id))}
          />
        </div>
      )}

      {/* Rubros */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-900">
            Gastos {anio}: {fmt$(sumar(totalMeses))}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="h-8 w-56"
              placeholder="Buscar rubro"
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
            />
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={soloConCarga} onChange={(e) => setSoloConCarga(e.target.checked)} />
              Sólo con carga
            </label>
            {!bloqueado && (
              <Button size="sm" variant="outline" onClick={() => setDialogo({ tipo: "gasto", rubro: null, linea: null })}>
                <Plus className="mr-1 size-4" /> Línea en otro rubro
              </Button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Rubro</th>
                <th className="px-3 py-2 text-right font-medium">Ppto {anio - 1}</th>
                <th className="px-3 py-2 text-right font-medium">Real {anio - 1}</th>
                <th className="px-3 py-2 text-right font-medium">Total {anio}</th>
                <th className="px-3 py-2 text-right font-medium">Var. vs ppto</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {rubros.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    Ningún rubro coincide.
                  </td>
                </tr>
              )}
              {rubros.map(({ rubro, lineas: ls, total, ref }) => {
                const abierto = abiertos.has(rubro)
                return (
                  <Fragment key={rubro}>
                    <tr className="cursor-pointer border-t hover:bg-slate-50" onClick={() => toggle(rubro)}>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1">
                          {abierto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                          <span className={ls.length ? "font-medium text-slate-900" : "text-slate-600"}>{rubro}</span>
                          {ls.length > 0 && (
                            <span className="text-xs text-muted-foreground">· {ls.length} {ls.length === 1 ? "línea" : "líneas"}</span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{fmt$(ref?.ppto)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                        {ref?.real != null ? (
                          <span title={`${ref.mesesReal} meses cerrados`}>
                            {fmt$(ref.real)} <span className="text-[10px]">({ref.mesesReal}m)</span>
                          </span>
                        ) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{ls.length ? fmt$(total) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        <Variacion nuevo={total} previo={ref?.ppto ?? null} />
                      </td>
                      <td className="px-2 py-2 text-right">
                        {!bloqueado && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            title="Agregar línea"
                            onClick={(e) => {
                              e.stopPropagation()
                              setDialogo({ tipo: "gasto", rubro, linea: null })
                            }}
                          >
                            <Plus className="size-4" />
                          </Button>
                        )}
                      </td>
                    </tr>
                    {abierto && (
                      <tr className="bg-slate-50/60">
                        <td colSpan={6} className="px-3 pb-3 pt-1">
                          {ls.length === 0 ? (
                            <p className="py-2 text-xs text-muted-foreground">
                              Sin líneas. {!bloqueado && "Con el + se abre una línea de detalle (P y Q por mes)."}
                            </p>
                          ) : (
                            <LineasRubro
                              lineas={ls}
                              bloqueado={bloqueado}
                              onEditar={(l) => setDialogo({ tipo: "gasto", rubro, linea: l })}
                              onBorrar={(l) => confirm("¿Borrar esta línea?") && ejecutar(() => eliminarLinea(l.id))}
                            />
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <InversionesPaquete
        anio={anio}
        area={paquete.area}
        inversiones={data.inversiones.filter((i) => i.paquete_area === paquete.area)}
        responsables={data.usuarios}
        bloqueado={bloqueado}
        onSaved={onSaved}
        ejecutar={ejecutar}
      />

      {dialogo && (
        <LineaDialog
          open={!!dialogo}
          onOpenChange={(o) => !o && setDialogo(null)}
          paqueteId={paquete.id}
          tipo={dialogo.tipo}
          rubro={dialogo.rubro}
          rubrosSugeridos={rubrosSugeridos}
          linea={dialogo.linea}
          inflacionPct={data.inflacionPct}
          onSaved={onSaved}
        />
      )}
    </section>
  )
}

/** Líneas de un rubro: P, Q y P × Q de los 12 meses. */
function LineasRubro({
  lineas,
  bloqueado,
  onEditar,
  onBorrar,
}: {
  lineas: LineaFormulacion[]
  bloqueado: boolean
  onEditar: (l: LineaFormulacion) => void
  onBorrar: (l: LineaFormulacion) => void
}) {
  return (
    <div className="space-y-3">
      {lineas.map((l) => {
        const imp = importesLinea(l)
        return (
          <div key={l.id} className="rounded-lg border bg-white p-2">
            <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
              <div className="text-xs">
                <span className="font-medium text-slate-900">{l.detalle || "Sin detalle"}</span>
                {l.driver && <span className="ml-2 text-muted-foreground">Driver: {l.driver}</span>}
                {l.justificacion && <p className="mt-0.5 text-muted-foreground">{l.justificacion}</p>}
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {l.updated_by_nombre ?? "—"} · {new Date(l.updated_at).toLocaleDateString("es-AR")}
                </p>
              </div>
              {!bloqueado && (
                <div className="flex gap-1">
                  <Button size="icon" variant="ghost" className="size-7" title="Editar" onClick={() => onEditar(l)}>
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button size="icon" variant="ghost" className="size-7 text-red-600" title="Borrar" onClick={() => onBorrar(l)}>
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] tabular-nums">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="w-10 text-left font-medium" />
                    {MESES_CORTOS.map((m) => (
                      <th key={m} className="px-1 text-right font-medium">{m}</th>
                    ))}
                    <th className="px-1 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="font-medium">P</td>
                    {l.p.map((v, i) => <td key={i} className="px-1 text-right">{v ? fmtN(v) : "—"}</td>)}
                    <td />
                  </tr>
                  <tr>
                    <td className="font-medium">Q</td>
                    {l.q.map((v, i) => <td key={i} className="px-1 text-right">{v ? fmtN(v) : "—"}</td>)}
                    <td className="px-1 text-right">{fmtN(sumar(l.q))}</td>
                  </tr>
                  <tr className="font-medium text-slate-900">
                    <td>P×Q</td>
                    {imp.map((v, i) => <td key={i} className="px-1 text-right">{v ? fmtN(Math.round(v)) : "—"}</td>)}
                    <td className="px-1 text-right">{fmt$(sumar(imp))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Tabla simple de una magnitud por mes (volumen). */
function TablaMeses({
  filas,
  unidad,
  bloqueado,
  onEditar,
  onBorrar,
}: {
  filas: { linea: LineaFormulacion; valores: number[]; etiqueta: string }[]
  unidad: string
  bloqueado: boolean
  onEditar: (l: LineaFormulacion) => void
  onBorrar: (l: LineaFormulacion) => void
}) {
  if (filas.length === 0) {
    return <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">Sin volumen cargado.</p>
  }
  const total = sumarMeses(filas.map((f) => f.valores))
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-xs tabular-nums">
        <thead className="bg-slate-50 text-muted-foreground">
          <tr>
            <th className="px-2 py-1.5 text-left font-medium">Categoría</th>
            {MESES_CORTOS.map((m) => <th key={m} className="px-1 text-right font-medium">{m}</th>)}
            <th className="px-2 text-right font-medium">Total {unidad}</th>
            <th className="w-16" />
          </tr>
        </thead>
        <tbody>
          {filas.map(({ linea, valores, etiqueta }) => (
            <tr key={linea.id} className="border-t">
              <td className="px-2 py-1 font-medium">{etiqueta}</td>
              {valores.map((v, i) => <td key={i} className="px-1 text-right">{v ? fmtN(v) : "—"}</td>)}
              <td className="px-2 text-right font-medium">{fmtN(sumar(valores))}</td>
              <td className="px-1 text-right">
                {!bloqueado && (
                  <span className="inline-flex">
                    <Button size="icon" variant="ghost" className="size-6" onClick={() => onEditar(linea)}>
                      <Pencil className="size-3" />
                    </Button>
                    <Button size="icon" variant="ghost" className="size-6 text-red-600" onClick={() => onBorrar(linea)}>
                      <Trash2 className="size-3" />
                    </Button>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t bg-slate-50 font-semibold">
          <tr>
            <td className="px-2 py-1">Total</td>
            {total.map((v, i) => <td key={i} className="px-1 text-right">{fmtN(v)}</td>)}
            <td className="px-2 text-right">{fmtN(sumar(total))}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

/** Inversiones (CAPEX) del paquete: las mismas filas del módulo Inversiones. */
function InversionesPaquete({
  anio,
  area,
  inversiones,
  responsables,
  bloqueado,
  onSaved,
  ejecutar,
}: {
  anio: number
  area: AreaPresupuesto
  inversiones: InversionConDetalle[]
  responsables: { id: string; nombre: string }[]
  bloqueado: boolean
  onSaved: () => void
  ejecutar: (fn: () => Promise<{ error: string } | { data: unknown }>) => void
}) {
  const [abierto, setAbierto] = useState(false)
  const [editando, setEditando] = useState<InversionConDetalle | null>(null)
  const vigentes = inversiones.filter((i) => i.estado !== "cancelada")
  const total = sumar(vigentes.map((i) => i.monto_estimado ?? 0))

  async function abrirArchivo(url: string | null) {
    if (!url) return
    const r = await getSignedUrl(url)
    if ("error" in r) {
      alert(`Error abriendo archivo: ${r.error}`)
      return
    }
    abrirArchivoEnVisor(r.data.url)
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-slate-900">
          Inversiones {anio}: {fmt$(total)}
        </h3>
        {!bloqueado && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setEditando(null)
              setAbierto(true)
            }}
          >
            <Plus className="mr-1 size-4" /> Agregar inversión
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Se guardan en el módulo Inversiones de Presupuesto (CAPEX, Gantt y
        seguimiento): lo que se carga acá aparece allá y al revés.
      </p>
      {inversiones.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          Sin inversiones cargadas para este paquete.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Inversión</th>
                <th className="px-3 py-2 text-left font-medium">Horizonte</th>
                <th className="px-3 py-2 text-right font-medium">Cant.</th>
                <th className="px-3 py-2 text-right font-medium">Monto estimado</th>
                <th className="px-3 py-2 text-left font-medium">Fecha prog.</th>
                <th className="px-3 py-2 text-left font-medium">Estado</th>
                <th className="w-16" />
              </tr>
            </thead>
            <tbody>
              {inversiones.map((i) => (
                <tr
                  key={i.id}
                  className={`border-t ${i.estado === "cancelada" ? "text-muted-foreground line-through" : ""}`}
                >
                  <td className="px-3 py-2">
                    <span className="font-medium text-slate-900">{i.titulo}</span>
                    {i.beneficio_esperado && (
                      <span className="block text-xs text-muted-foreground">{i.beneficio_esperado}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {i.horizonte_anios === 1 ? "Del año" : `${i.horizonte_anios} años`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{i.cantidad ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt$(i.monto_estimado)}</td>
                  <td className="px-3 py-2 text-xs">
                    {i.fecha_programada
                      ? new Date(`${i.fecha_programada}T12:00:00`).toLocaleDateString("es-AR")
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-xs capitalize">{i.estado.replace("_", " ")}</td>
                  <td className="px-2 py-2 text-right">
                    {!bloqueado && (
                      <span className="inline-flex">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          title="Editar"
                          onClick={() => {
                            setEditando(i)
                            setAbierto(true)
                          }}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-7 text-red-600"
                          title="Borrar"
                          onClick={() =>
                            confirm(`¿Eliminar la inversión "${i.titulo}"? También sale del módulo Inversiones.`) &&
                            ejecutar(() => eliminarInversion(i.id))
                          }
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {abierto && (
        <InversionFormDialog
          open={abierto}
          onOpenChange={setAbierto}
          anio={anio}
          inversion={editando}
          responsables={responsables.map((r) => ({ ...r, email: "" }))}
          onSaved={onSaved}
          onAbrirArchivo={abrirArchivo}
          paqueteArea={area}
        />
      )}
    </div>
  )
}
