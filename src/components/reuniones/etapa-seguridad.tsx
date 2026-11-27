"use client"

import { useEffect, useMemo, useState, useTransition } from "react"
import { esFeriado } from "@/lib/feriados-ar"
import { Shield, ClipboardList, Loader2, ShieldCheck } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  getReportes,
  getSeguridadMetaDias,
  setSeguridadMetaDias,
} from "@/actions/reportes-seguridad"
import { cn } from "@/lib/utils"
import {
  PiramideSeguridadPanel,
  type PiramideItem,
} from "@/components/reportes-seguridad/piramide-seguridad"
import { calcularPiramides } from "@/lib/seguridad/piramide"
import { esInItinere } from "@/lib/seguridad/in-itinere"
import { BenchSeguridadSection } from "@/components/reuniones/bench-seguridad"
import { ReporteDetalleDialog } from "@/components/reportes-seguridad/reporte-detalle-dialog"
import {
  REPORTE_SEGURIDAD_TIPO_LABELS,
  REPORTE_SEGURIDAD_TIPO_COLORS,
  REPORTE_SEGURIDAD_LOCALIDAD_LABELS,
  type ReporteSeguridadConAutor,
  type UserRole,
} from "@/types/database"

const MESES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
]

function isoLocal(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`
}

function ultimoDiaHabilAnterior(fechaReunionIso: string): string {
  const [y, m, d] = fechaReunionIso.split("-").map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() - 1)
  while (dt.getDay() === 0 || dt.getDay() === 6 || esFeriado(isoLocal(dt))) {
    dt.setDate(dt.getDate() - 1)
  }
  const yy = dt.getFullYear()
  const mm = String(dt.getMonth() + 1).padStart(2, "0")
  const dd = String(dt.getDate()).padStart(2, "0")
  return `${yy}-${mm}-${dd}`
}

/** Día calendario anterior a la fecha dada (puede caer sábado o domingo). */
function diaAnteriorA(fechaIso: string): string {
  const [y, m, d] = fechaIso.split("-").map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() - 1)
  const yy = dt.getFullYear()
  const mm = String(dt.getMonth() + 1).padStart(2, "0")
  const dd = String(dt.getDate()).padStart(2, "0")
  return `${yy}-${mm}-${dd}`
}

function fechaArDeTimestamp(timestamptz: string): string {
  const ar = new Date(timestamptz).toLocaleString("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  })
  return ar.slice(0, 10)
}

function formatFechaCorta(iso: string): string {
  const [y, m, d] = iso.split("-")
  if (!y || !m || !d) return iso
  return `${d}/${m}/${y.slice(2)}`
}

export function EtapaSeguridad({
  fechaReunion,
  currentProfileId,
  currentRole,
  areaFoco,
  puedeEditar = false,
}: {
  fechaReunion: string
  /** Editores de la reunión: pueden cambiar la meta de días sin accidente. */
  puedeEditar?: boolean
  /** Profile actual; si se pasa junto con `currentRole`, las cards abren el detalle del reporte. */
  currentProfileId?: string | null
  currentRole?: UserRole
  /**
   * Reuniones de un área: arriba va la pirámide de ESA área y debajo, en chico,
   * el total de la casa. Sin `areaFoco` (Logística, Mantenimiento) se muestra
   * el total solo, con el popup que abre cada escalón por área.
   */
  areaFoco?: "deposito" | "distribucion"
}) {
  const [reportes, setReportes] = useState<ReporteSeguridadConAutor[]>([])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [, startTransition] = useTransition()
  const [cargando, setCargando] = useState(true)
  const [reporteAbiertoId, setReporteAbiertoId] = useState<string | null>(null)

  const cardsClickables = !!currentProfileId && !!currentRole

  const anioReunion = Number(fechaReunion.slice(0, 4)) || new Date().getFullYear()
  const [piramideAnio, setPiramideAnio] = useState<number>(anioReunion)
  const [piramideMes, setPiramideMes] = useState<number | "all">("all")

  useEffect(() => {
    setCargando(true)
    startTransition(async () => {
      const result = await getReportes()
      if ("error" in result) {
        setErrorMsg(result.error)
      } else {
        setReportes(result.data)
      }
      setCargando(false)
    })
  }, [])

  // Meta de días sin accidente (app_config, default 300), igual que Misiones.
  const [metaDias, setMetaDias] = useState<number | null>(null)
  const [metaInput, setMetaInput] = useState<string>("")
  useEffect(() => {
    getSeguridadMetaDias().then((r) => {
      if ("data" in r) {
        setMetaDias(r.data)
        setMetaInput(r.data != null ? String(r.data) : "")
      }
    })
  }, [])

  function guardarMeta(nuevo: string) {
    const trimmed = nuevo.trim()
    const n = trimmed === "" ? null : Number(trimmed)
    if (n !== null && (!Number.isFinite(n) || n < 0)) return
    if (n === metaDias) return
    setMetaDias(n) // optimista
    setSeguridadMetaDias(n).then((r) => {
      if ("error" in r) setErrorMsg(r.error)
    })
  }

  const aniosDisponibles = useMemo(() => {
    const set = new Set<number>([anioReunion])
    for (const r of reportes) {
      const y = Number(r.fecha.slice(0, 4))
      if (Number.isFinite(y)) set.add(y)
    }
    return Array.from(set).sort((a, b) => b - a)
  }, [reportes, anioReunion])

  const piramides = useMemo(
    () => calcularPiramides(reportes, piramideAnio, piramideMes),
    [reportes, piramideAnio, piramideMes],
  )

  // El total lleva el popup con la apertura por área; la del área propia no lo
  // necesita (ya ES el área).
  const totalItem: PiramideItem = {
    titulo: "Total (Almacén + Distribución)",
    conteos: piramides.total,
    desglose: piramides.desglose,
  }
  const areaItem: PiramideItem | null =
    areaFoco === "deposito"
      ? { titulo: "Almacén", conteos: piramides.almacen }
      : areaFoco === "distribucion"
        ? { titulo: "Distribución", conteos: piramides.distribucion }
        : null

  const periodoLabel =
    piramideMes === "all"
      ? `año ${piramideAnio}`
      : `${MESES[piramideMes - 1]} ${piramideAnio}`

  // Días sin accidente: último reporte tipo=accidente (global) → hoy, en UTC.
  const { diasSinAccidente, ultimoAccidente } = useMemo(() => {
    let max: string | null = null
    for (const r of reportes) {
      if (r.tipo !== "accidente") continue
      // In itinere no corta los días sin accidente (manual DPO).
      if (esInItinere(r)) continue
      if (max === null || r.fecha > max) max = r.fecha
    }
    if (!max) return { diasSinAccidente: null as number | null, ultimoAccidente: null as string | null }
    const [y, m, d] = max.split("-").map(Number)
    if (!y || !m || !d) return { diasSinAccidente: null, ultimoAccidente: null }
    const lastUTC = Date.UTC(y, m - 1, d)
    const now = new Date()
    const todayUTC = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
    const dias = Math.max(0, Math.floor((todayUTC - lastUTC) / 86_400_000))
    return { diasSinAccidente: dias, ultimoAccidente: max }
  }, [reportes])

  // Días que faltan para cumplir la meta = meta − días sin accidente.
  const diasRestantes =
    metaDias != null && diasSinAccidente != null
      ? Math.max(0, metaDias - diasSinAccidente)
      : null

  const fechaUltimoHabil = useMemo(
    () => ultimoDiaHabilAnterior(fechaReunion),
    [fechaReunion],
  )

  /**
   * Lo que PASÓ desde la reunión anterior, por fecha del evento.
   *
   * La ventana va del último día hábil anterior hasta el día previo a la
   * reunión (incluye el fin de semana en la reunión del lunes). Un reporte
   * entra a la reunión cuya ventana contiene su `fecha` (día del evento).
   *
   * 🚨 Antes se filtraba por created_at (día de carga). Como el incidente del
   * día anterior se suele cargar a la mañana siguiente, antes de la reunión,
   * caía en la reunión del día después: pasó el 14/10 con el incidente del
   * 13/10 cargado a las 7:46.
   *
   * Carga tardía: si el evento es más viejo que la ventana ANTERIOR (ya no
   * tuvo reunión donde mirarse mientras no estaba cargado), entra en la
   * reunión que sigue al día de carga, por created_at. Se exige "más viejo
   * que la ventana anterior" y no "más viejo que esta ventana" para no
   * duplicar: evento del 13 cargado el 14 se ve el 14 por fecha, y el 15
   * no vuelve a aparecer.
   */
  const reportesUltimoHabil = useMemo(() => {
    const inicioVentanaAnterior = ultimoDiaHabilAnterior(fechaUltimoHabil)
    return reportes
      .filter((r) => {
        const evento = r.fecha
        if (evento >= fechaUltimoHabil && evento < fechaReunion) return true
        const cargado = fechaArDeTimestamp(r.created_at)
        return (
          evento < inicioVentanaAnterior &&
          cargado >= fechaUltimoHabil &&
          cargado < fechaReunion
        )
      })
      .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.created_at < b.created_at ? 1 : -1))
  }, [reportes, fechaUltimoHabil, fechaReunion])

  return (
    <Card className="border-red-200 bg-red-50/30">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-lg font-bold text-red-900">
            <Shield className="size-5 text-red-600" />
            Etapa 1 — Seguridad
          </CardTitle>
          {!cargando && (
            <div
              className="flex items-stretch divide-x divide-slate-200 rounded-lg border bg-white shadow-sm"
              style={{ borderLeft: "4px solid #16a34a" }}
            >
              {/* Días sin accidente */}
              <div className="flex items-center gap-3 px-4 py-2">
                <ShieldCheck className="size-7 shrink-0 text-green-600" />
                <div className="leading-tight">
                  {diasSinAccidente === null ? (
                    <>
                      <p className="text-lg font-bold text-slate-900">Sin accidentes</p>
                      <p className="text-[11px] text-muted-foreground">registrados</p>
                    </>
                  ) : (
                    <>
                      <p className="text-2xl font-bold text-slate-900">
                        {diasSinAccidente}{" "}
                        <span className="text-sm font-medium text-muted-foreground">
                          {diasSinAccidente === 1 ? "día" : "días"}
                        </span>
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        sin accidentes · último {formatFechaCorta(ultimoAccidente!)}
                      </p>
                    </>
                  )}
                </div>
              </div>
              {/* Meta a cumplir (editable) */}
              <div className="flex flex-col items-center justify-center px-3 py-2">
                <p className="text-[10px] font-medium uppercase text-muted-foreground">
                  Meta
                </p>
                {puedeEditar ? (
                  <input
                    type="number"
                    min={0}
                    value={metaInput}
                    onChange={(e) => setMetaInput(e.target.value)}
                    onBlur={() => guardarMeta(metaInput)}
                    placeholder="—"
                    title="Meta de días sin accidente (editable)"
                    className="w-20 rounded border border-slate-300 px-2 py-0.5 text-center text-lg font-bold leading-none text-slate-900"
                  />
                ) : (
                  <p className="text-lg font-bold leading-none text-slate-900">
                    {metaDias ?? "—"}
                  </p>
                )}
                <p className="mt-0.5 text-[10px] text-muted-foreground">días</p>
              </div>
              {/* Días restantes para la meta */}
              <div className="flex flex-col items-center justify-center px-3 py-2">
                <p className="text-[10px] font-medium uppercase text-muted-foreground">
                  Faltan
                </p>
                <p
                  className={cn(
                    "text-xl font-bold leading-none",
                    diasRestantes === 0 ? "text-emerald-600" : "text-slate-900",
                  )}
                >
                  {diasRestantes == null ? "—" : diasRestantes}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {diasRestantes === 0 ? "¡meta!" : "días"}
                </p>
              </div>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {errorMsg && (
          <p className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">
            Error cargando reportes: {errorMsg}
          </p>
        )}

        {/* Pirámide acumulada */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-800">
                Pirámide de seguridad
              </h3>
              <p className="text-xs text-muted-foreground">
                Acumulado {periodoLabel}
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label className="text-xs">Año</Label>
                <Select
                  value={String(piramideAnio)}
                  onValueChange={(v) => setPiramideAnio(Number(v))}
                >
                  <SelectTrigger className="w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {aniosDisponibles.map((a) => (
                      <SelectItem key={a} value={String(a)}>
                        {a}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Mes</Label>
                <Select
                  value={piramideMes === "all" ? "all" : String(piramideMes)}
                  onValueChange={(v) =>
                    setPiramideMes(v === "all" ? "all" : Number(v))
                  }
                >
                  <SelectTrigger className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todo el año</SelectItem>
                    {MESES.map((nombre, i) => (
                      <SelectItem key={i} value={String(i + 1)}>
                        {nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          {cargando ? (
            <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" />
              Cargando datos…
            </div>
          ) : (
            <PiramideSeguridadPanel
              principal={areaItem ?? totalItem}
              secundarias={areaItem ? [{ ...totalItem, titulo: "Total" }] : []}
            />
          )}
        </section>

        {/* Reporte Bench de Seguridad: investigación del día de otro
            distribuidor, se trabaja y se vuelca a Entrega y Almacén. */}
        <BenchSeguridadSection
          fechaReunion={fechaReunion}
          puedeEditar={puedeEditar}
          areaFoco={areaFoco}
        />

        {/* Reportes ocurridos desde la reunión anterior (por fecha del evento) */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <ClipboardList className="size-4 text-slate-600" />
              Reportes{" "}
              {diaAnteriorA(fechaReunion) === fechaUltimoHabil
                ? `del ${formatFechaCorta(fechaUltimoHabil)}`
                : `del ${formatFechaCorta(fechaUltimoHabil)} al ${formatFechaCorta(diaAnteriorA(fechaReunion))}`}
            </h3>
            {!cargando && (
              <span className="text-xs text-muted-foreground">
                {reportesUltimoHabil.length}{" "}
                {reportesUltimoHabil.length === 1 ? "reporte" : "reportes"}
              </span>
            )}
          </div>
          {cargando ? null : reportesUltimoHabil.length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-300 bg-white p-4 text-center text-sm text-muted-foreground">
              Sin reportes nuevos desde la reunión anterior.
            </p>
          ) : (
            <ul className="space-y-2">
              {reportesUltimoHabil.map((r) => (
                <li
                  key={r.id}
                  className={
                    "rounded-md border border-slate-200 bg-white p-3 transition-colors" +
                    (cardsClickables
                      ? " cursor-pointer hover:border-red-300 hover:bg-red-50/40"
                      : "")
                  }
                  onClick={
                    cardsClickables
                      ? () => setReporteAbiertoId(r.id)
                      : undefined
                  }
                  onKeyDown={
                    cardsClickables
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            setReporteAbiertoId(r.id)
                          }
                        }
                      : undefined
                  }
                  role={cardsClickables ? "button" : undefined}
                  tabIndex={cardsClickables ? 0 : undefined}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      className="border-0"
                      style={{
                        backgroundColor:
                          REPORTE_SEGURIDAD_TIPO_COLORS[r.tipo] + "20",
                        color: REPORTE_SEGURIDAD_TIPO_COLORS[r.tipo],
                      }}
                    >
                      {REPORTE_SEGURIDAD_TIPO_LABELS[r.tipo]}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      Evento: {formatFechaCorta(r.fecha)}
                      {r.hora ? ` · ${r.hora.slice(0, 5)}` : ""}
                    </span>
                    {r.localidad && (
                      <span className="text-xs text-muted-foreground">
                        ·{" "}
                        {REPORTE_SEGURIDAD_LOCALIDAD_LABELS[r.localidad] ??
                          r.localidad}
                      </span>
                    )}
                    {r.autor_nombre && (
                      <span className="ml-auto text-xs text-muted-foreground">
                        por {r.autor_nombre}
                      </span>
                    )}
                  </div>
                  {r.descripcion && (
                    <p className="mt-1.5 text-sm text-slate-700">
                      {r.descripcion}
                    </p>
                  )}
                  {r.accion_tomada && (
                    <p className="mt-1 text-xs text-slate-600">
                      <span className="font-medium">Acción:</span>{" "}
                      {r.accion_tomada}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </CardContent>

      {/* Detalle del reporte (cards clickables) */}
      {cardsClickables && reporteAbiertoId && (
        <ReporteDetalleDialog
          key={reporteAbiertoId}
          reporteId={reporteAbiertoId}
          open={true}
          onOpenChange={(v) => {
            if (!v) setReporteAbiertoId(null)
          }}
          currentProfileId={currentProfileId!}
          currentRole={currentRole!}
        />
      )}
    </Card>
  )
}
