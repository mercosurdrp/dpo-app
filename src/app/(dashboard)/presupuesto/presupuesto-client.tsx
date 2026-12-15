"use client"

import {
  abrirVentanaPrevia,
  abrirArchivoEn,
  cerrarVentanaPrevia,
  descargarArchivo,
} from "@/lib/abrir-archivo"
import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useRefrescarConScroll } from "@/lib/use-refrescar-con-scroll"
import {
  Wallet,
  FileText,
  Upload,
  Plus,
  Pencil,
  Trash2,
  FileDown,
  CheckCircle2,
  Send,
  Eye,
  Info,
  Layers,
  Sparkles,
  ClipboardList,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { DesvioBadge } from "@/components/presupuesto/desvio-badge"
import { Card, CardContent } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"
import { IniciativasAhorroSection } from "@/components/presupuesto/iniciativas-ahorro-section"
import { PlanesAccionSection } from "@/components/presupuesto/planes-accion-section"
import { InversionesSection } from "@/components/presupuesto/inversiones-section"
import { RefrescoFotos } from "@/components/fotos/refresco-fotos"
import {
  clasificarTareasPorPilar,
  eliminarEerrAnual,
  eliminarTarea,
  getSignedUrl,
  getSignedUrlDescarga,
} from "@/actions/presupuesto"
import {
  PILARES,
  PILAR_BADGE,
  PILAR_LABELS,
  esPilar,
} from "@/lib/presupuesto/pilares"
import { SubirPresupuestoAnualDialog } from "@/components/presupuesto/subir-presupuesto-anual-dialog"
import { SubirEerrAnualDialog } from "@/components/presupuesto/subir-eerr-anual-dialog"
import { TareaFormDialog } from "@/components/presupuesto/tarea-form-dialog"
import { GenerarTareasDialog } from "@/components/presupuesto/generar-tareas-dialog"
import { ResponderTareaDialog } from "@/components/presupuesto/responder-tarea-dialog"
import { VerTareaDialog } from "@/components/presupuesto/ver-tarea-dialog"
import type { EjecucionRubro } from "@/actions/presupuesto-generador"
import type { KpiPerdidas } from "@/actions/presupuesto-perdidas-kpi"
import type { KpiCombustible } from "@/actions/presupuesto-combustible-kpi"
import type { CostoHlMes } from "@/actions/presupuesto-costo-hl"
import type { SustentabilidadPresupuesto } from "@/actions/presupuesto-sustentabilidad"
import { SustentabilidadSection } from "@/components/presupuesto/sustentabilidad-section"
import { MantenimientoTipoSection } from "@/components/presupuesto/mantenimiento-tipo-section"
import type { MantenimientoPorTipo } from "@/lib/presupuesto/mantenimiento-tipo"
import type {
  EstadoPresupuestoTarea,
  IniciativaAhorroConDetalle,
  InversionConDetalle,
  PlanAccionPresupuestoConDetalle,
  PresupuestoAnual,
  PresupuestoCapex,
  PresupuestoEerrAnual,
  PresupuestoTareaConResponsable,
} from "@/types/database"

interface ResponsableOpt {
  id: string
  nombre: string
  email: string
}

interface Props {
  aniosDisponibles: number[]
  anioActivo: number
  anual: PresupuestoAnual | null
  eerr: PresupuestoEerrAnual | null
  tareas: PresupuestoTareaConResponsable[]
  responsables: ResponsableOpt[]
  puedeEditar: boolean
  currentProfileId: string | null
  mostrarIniciativas: boolean
  iniciativas: IniciativaAhorroConDetalle[]
  /** Ejecución (presup. vs real) por rubro del EERR: de acá sale el ahorro real. */
  ejecucionRubros: Record<string, EjecucionRubro>
  kpiPerdidas: Record<string, KpiPerdidas>
  kpiCombustible: Record<string, KpiCombustible>
  costoHl: Record<number, CostoHlMes>
  sustentabilidad: SustentabilidadPresupuesto | null
  mostrarPlanesAccion: boolean
  planesAccion: PlanAccionPresupuestoConDetalle[]
  mostrarInversiones: boolean
  inversiones: InversionConDetalle[]
  capex: PresupuestoCapex | null
  /** Gasto de mantenimiento por tipo (OT): se muestra con el filtro de pilar en Flota. */
  mantenimientoTipo: MantenimientoPorTipo | null
  mantenimientoTipoError?: string | null
  /** Fotos (cuadro mensual, KPI combustible) vencidas: se recalculan en segundo plano. */
  fotosVencidas?: string[]
}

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

function formatDateTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  return d.toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
}

function formatDate(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso + "T00:00:00")
  return d.toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
}

function formatMoney(n: number | null): string {
  if (n === null || n === undefined) return "—"
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(n)
}

function PilarBadge({ pilar }: { pilar: string | null }) {
  if (!esPilar(pilar)) return null
  return (
    <Badge
      variant="outline"
      className={`mr-2 px-1.5 py-0 text-[11px] font-medium ${PILAR_BADGE[pilar]}`}
    >
      {PILAR_LABELS[pilar]}
    </Badge>
  )
}

function EstadoBadge({ estado }: { estado: EstadoPresupuestoTarea }) {
  if (estado === "completada") {
    return (
      <Badge className="border-emerald-200 bg-emerald-100 text-emerald-700 hover:bg-emerald-100">
        Completada
      </Badge>
    )
  }
  if (estado === "en_progreso") {
    return (
      <Badge className="border-amber-200 bg-amber-100 text-amber-800 hover:bg-amber-100">
        En progreso
      </Badge>
    )
  }
  return (
    <Badge className="border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-100">
      Pendiente
    </Badge>
  )
}

export function PresupuestoClient({
  aniosDisponibles,
  anioActivo,
  anual,
  eerr,
  tareas,
  responsables,
  puedeEditar,
  currentProfileId,
  mostrarIniciativas,
  iniciativas,
  ejecucionRubros,
  kpiPerdidas,
  kpiCombustible,
  costoHl,
  sustentabilidad,
  mostrarPlanesAccion,
  planesAccion,
  mostrarInversiones,
  inversiones,
  capex,
  mantenimientoTipo,
  mantenimientoTipoError = null,
  fotosVencidas = [],
}: Props) {
  const router = useRouter()
  const refrescarConScroll = useRefrescarConScroll()
  const [, startTransition] = useTransition()

  // Lista de años a mostrar en el selector: los que existen en BD + el actual
  // y siguiente, sin duplicados, ordenados desc.
  const aniosSelector = useMemo(() => {
    const y = new Date().getFullYear()
    const set = new Set<number>([...aniosDisponibles, y, y + 1, anioActivo])
    return Array.from(set).sort((a, b) => b - a)
  }, [aniosDisponibles, anioActivo])

  // Diálogos: anual
  const [openAnual, setOpenAnual] = useState(false)
  // Diálogos: EERR anual
  const [openEerr, setOpenEerr] = useState(false)
  // Diálogos: tarea
  const [openTarea, setOpenTarea] = useState(false)
  // Diálogos: generar tareas desde EERR
  const [openGenerar, setOpenGenerar] = useState(false)
  const [tareaEditando, setTareaEditando] =
    useState<PresupuestoTareaConResponsable | null>(null)
  // Diálogos: responder tarea
  const [tareaRespondiendo, setTareaRespondiendo] =
    useState<PresupuestoTareaConResponsable | null>(null)
  // Diálogos: ver detalle de tarea (solo lectura)
  const [tareaViendo, setTareaViendo] =
    useState<PresupuestoTareaConResponsable | null>(null)

  // Mes activo (el de la vista). Default = mes actual. 0 = todos los meses.
  const [mesActivo, setMesActivo] = useState<number>(
    new Date().getMonth() + 1,
  )
  const verTodosLosMeses = mesActivo === 0

  // Filtros adicionales en tabla tareas (mes ya está fijado por mesActivo)
  const [filtroResp, setFiltroResp] = useState<string>("todos")
  const [filtroEstado, setFiltroEstado] = useState<string>("todos")
  // Pilar DPO del gasto: "todos" | "sin" (sin clasificar) | un pilar.
  const [filtroPilar, setFiltroPilar] = useState<string>("todos")
  const [clasificando, setClasificando] = useState(false)

  function refrescar() {
    refrescarConScroll()
  }

  function cambiarAnio(nuevo: string | null) {
    if (!nuevo) return
    router.push(`/presupuesto?anio=${nuevo}`)
  }

  async function abrirArchivo(url: string | null, nombre?: string | null) {
    if (!url) return
    // La pestaña se abre ANTES de pedir la URL firmada: si se abre después del
    // await, el bloqueador de popups la frena y parece que "Ver" no hace nada.
    const ventana = abrirVentanaPrevia()
    const result = await getSignedUrl(url)
    if ("error" in result) {
      cerrarVentanaPrevia(ventana)
      alert(`Error abriendo archivo: ${result.error}`)
      return
    }
    abrirArchivoEn(ventana, result.data.url, nombre ?? undefined)
  }

  async function descargar(url: string | null, nombre?: string | null) {
    if (!url) return
    const result = await getSignedUrlDescarga(url, nombre)
    if ("error" in result) {
      alert(`Error descargando archivo: ${result.error}`)
      return
    }
    descargarArchivo(result.data.url)
  }

  function handleEliminarEerr() {
    if (
      !confirm(
        `¿Eliminar el Estado de Resultado de ${anioActivo}? Se borra el archivo y se podrá subir uno nuevo.`,
      )
    ) {
      return
    }
    startTransition(async () => {
      const result = await eliminarEerrAnual(anioActivo)
      if ("error" in result) {
        alert(`Error: ${result.error}`)
        return
      }
      refrescar()
    })
  }

  function handleEliminarTarea(t: PresupuestoTareaConResponsable) {
    if (
      !confirm(
        `¿Eliminar la tarea "${t.rubro}" de ${MESES[t.mes - 1]}? Esta acción no se puede deshacer.`,
      )
    ) {
      return
    }
    startTransition(async () => {
      const result = await eliminarTarea(t.id)
      if ("error" in result) {
        alert(`Error: ${result.error}`)
        return
      }
      refrescar()
    })
  }

  // Filtrado de tareas — siempre por el mes activo
  const tareasFiltradas = useMemo(() => {
    return tareas.filter((t) => {
      if (!verTodosLosMeses && t.mes !== mesActivo) return false
      if (filtroResp !== "todos") {
        if (filtroResp === "sin" && t.responsable_id) return false
        if (filtroResp !== "sin" && t.responsable_id !== filtroResp)
          return false
      }
      if (filtroEstado !== "todos" && t.estado !== filtroEstado) return false
      if (filtroPilar !== "todos") {
        if (filtroPilar === "sin" && t.pilar) return false
        if (filtroPilar !== "sin" && t.pilar !== filtroPilar) return false
      }
      return true
    })
  }, [
    tareas,
    mesActivo,
    verTodosLosMeses,
    filtroResp,
    filtroEstado,
    filtroPilar,
  ])

  // Totales de lo filtrado: con el filtro en Flota, es «cuánto gasta Flota».
  const totales = useMemo(() => {
    let presup = 0
    let real = 0
    let conPresup = false
    for (const t of tareasFiltradas) {
      if (t.monto_presupuestado != null) {
        presup += t.monto_presupuestado
        conPresup = true
      }
      if (t.monto_real != null) real += t.monto_real
    }
    const desvio = conPresup && presup !== 0 ? ((real - presup) / presup) * 100 : null
    return { presup, real, desvio }
  }, [tareasFiltradas])

  // Tareas del año sin pilar: habilita el botón «Clasificar por pilar».
  const sinPilar = useMemo(() => tareas.filter((t) => !t.pilar).length, [tareas])

  async function handleClasificarPilar() {
    setClasificando(true)
    try {
      const result = await clasificarTareasPorPilar(anioActivo)
      if ("error" in result) {
        alert(`Error: ${result.error}`)
        return
      }
      const { clasificadas, sinPilar: quedaron } = result.data
      if (quedaron > 0) {
        alert(
          `Se clasificaron ${clasificadas} tareas. ${quedaron} quedaron sin pilar: ningún criterio reconoció el rubro, asignalo desde Editar.`,
        )
      }
      refrescar()
    } finally {
      setClasificando(false)
    }
  }

  const tareasDelMes = useMemo(
    () =>
      verTodosLosMeses ? tareas : tareas.filter((t) => t.mes === mesActivo),
    [tareas, mesActivo, verTodosLosMeses],
  )

  function puedeResponder(t: PresupuestoTareaConResponsable): boolean {
    // Los editores (admin/supervisor) pueden reabrir/modificar incluso una
    // tarea ya completada; el responsable no puede tocarla una vez cerrada.
    if (puedeEditar) return true
    if (t.estado === "completada") return false
    if (currentProfileId && t.responsable_id === currentProfileId) return true
    return false
  }

  return (
    <div className="space-y-6">
      {/* Fotos vencidas (cuadro mensual, KPI combustible): se recalculan en
          segundo plano y la página se refresca sola. */}
      <RefrescoFotos claves={fotosVencidas} />

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <Wallet className="size-6 text-slate-700" />
            Presupuesto
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Carga del presupuesto anual, Estado de Resultado del año y tareas
            mensuales de análisis de desvíos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!mostrarIniciativas ? null : (
            <Link
              href="/presupuesto/formulacion"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-sm font-medium hover:bg-slate-50"
            >
              <ClipboardList className="size-4" />
              Formulación por paquete
            </Link>
          )}
          <div className="w-36">
            <Select value={String(anioActivo)} onValueChange={cambiarAnio}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {aniosSelector.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    Año {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <Tabs defaultValue="presupuesto" className="w-full">
        <TabsList variant="line">
          <TabsTrigger value="presupuesto">Presupuesto</TabsTrigger>
          {mostrarIniciativas && (
            <TabsTrigger value="iniciativas">Iniciativas de Ahorro</TabsTrigger>
          )}
          {mostrarPlanesAccion && (
            <TabsTrigger value="planes-accion">Plan de Acción</TabsTrigger>
          )}
          {mostrarInversiones && (
            <TabsTrigger value="inversiones">Inversiones</TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="presupuesto" className="mt-4 space-y-6">
      {/* Sección 1 — Presupuesto anual */}
      <section>
        <h2 className="mb-3 text-sm font-semibold text-slate-700">
          Presupuesto anual {anioActivo}
        </h2>
        <Card>
          <CardContent className="pt-2">
            {anual && anual.archivo_url ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
                    <FileText className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">
                      {anual.archivo_nombre ?? "Presupuesto"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Subido el {formatDateTime(anual.created_at)}
                      {anual.updated_at &&
                        anual.updated_at !== anual.created_at &&
                        ` · Actualizado el ${formatDateTime(anual.updated_at)}`}
                    </p>
                    {anual.observaciones && (
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                        {anual.observaciones}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      abrirArchivo(anual.archivo_url, anual.archivo_nombre)
                    }
                  >
                    <Eye className="mr-2 size-4" />
                    Ver
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      descargar(anual.archivo_url, anual.archivo_nombre)
                    }
                  >
                    <FileDown className="mr-2 size-4" />
                    Descargar
                  </Button>
                  {puedeEditar && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setOpenAnual(true)}
                    >
                      <Upload className="mr-2 size-4" />
                      Reemplazar
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
                    <FileText className="size-5" />
                  </div>
                  <span>Sin presupuesto cargado para {anioActivo}</span>
                </div>
                {puedeEditar && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setOpenAnual(true)}
                  >
                    <Upload className="mr-2 size-4" />
                    Subir presupuesto
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Sección 2 — Estado de Resultado anual (un archivo, se va pisando) */}
      <section>
        <h2 className="mb-3 text-sm font-semibold text-slate-700">
          Estado de Resultado {anioActivo}
        </h2>
        <Card>
          <CardContent className="pt-2">
            {eerr && eerr.archivo_url ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <CheckCircle2 className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">
                      {eerr.archivo_nombre ?? "Estado de Resultado"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Subido el {formatDateTime(eerr.created_at)}
                      {eerr.updated_at &&
                        eerr.updated_at !== eerr.created_at &&
                        ` · Actualizado el ${formatDateTime(eerr.updated_at)}`}
                    </p>
                    {eerr.observaciones && (
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                        {eerr.observaciones}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      abrirArchivo(eerr.archivo_url, eerr.archivo_nombre)
                    }
                  >
                    <Eye className="mr-2 size-4" />
                    Ver
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      descargar(eerr.archivo_url, eerr.archivo_nombre)
                    }
                  >
                    <FileDown className="mr-2 size-4" />
                    Descargar
                  </Button>
                  {puedeEditar && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setOpenEerr(true)}
                      >
                        <Upload className="mr-2 size-4" />
                        Reemplazar
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-red-600 hover:text-red-700"
                        onClick={handleEliminarEerr}
                        title="Eliminar"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
                    <FileText className="size-5" />
                  </div>
                  <span>
                    Sin Estado de Resultado cargado para {anioActivo}
                  </span>
                </div>
                {puedeEditar && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setOpenEerr(true)}
                  >
                    <Upload className="mr-2 size-4" />
                    Subir Estado de Resultado
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
        <p className="mt-2 text-xs text-muted-foreground">
          Se sube un único archivo por año que se va pisando mes a mes (contiene
          todos los meses adentro).
        </p>
      </section>

      {/* Presupuesto y sustentabilidad: ¿el presupuesto mejora el FGLI? */}
      <SustentabilidadSection data={sustentabilidad} anio={anioActivo} />

      {/* Criterio de análisis de desvíos */}
      <section>
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
          <div className="flex gap-3">
            <Info className="size-5 shrink-0 text-blue-600" />
            <div className="space-y-2 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">
                Criterio de análisis de desvíos
              </p>
              <div>
                <p className="font-medium text-slate-800">Costos fijos</p>
                <ul className="ml-4 list-disc space-y-0.5">
                  <li>
                    Desvío mayor a <strong>±15%</strong> → se analiza{" "}
                    <strong>mensualmente</strong>.
                  </li>
                  <li>
                    Desvío dentro de <strong>±15%</strong> → se analiza{" "}
                    <strong>trimestralmente</strong> (Q1, Q2, Q3, Q4).
                  </li>
                </ul>
              </div>
              <div>
                <p className="font-medium text-slate-800">Costos variables</p>
                <p className="ml-4">
                  Se analiza cuando el desvío supera <strong>±15%</strong>{" "}
                  <em>o</em> <strong>±$250.000</strong>.
                </p>
              </div>
              <p className="text-slate-600">
                Además, todo desvío en rubros <strong>no presupuestados</strong>{" "}
                debe analizarse.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Sección 3 — Tareas de análisis */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-700">
            Tareas de análisis —{" "}
            {verTodosLosMeses ? "Todos los meses" : MESES[mesActivo - 1]}{" "}
            {anioActivo}
            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
              {tareasDelMes.length}
            </span>
          </h2>
          {puedeEditar && (
            <div className="flex gap-2">
              {sinPilar > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleClasificarPilar}
                  disabled={clasificando}
                  title="Asigna el pilar a las tareas que no lo tienen, según el rubro"
                >
                  <Layers className="mr-2 size-4" />
                  {clasificando
                    ? "Clasificando…"
                    : `Clasificar por pilar (${sinPilar})`}
                </Button>
              )}
              {eerr && eerr.archivo_url && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setOpenGenerar(true)}
                >
                  <Sparkles className="mr-2 size-4" />
                  Generar tareas sugeridas
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setTareaEditando(null)
                  setOpenTarea(true)
                }}
              >
                <Plus className="mr-2 size-4" />
                Nueva tarea
              </Button>
            </div>
          )}
        </div>

        {/* Filtros */}
        <div className="mb-3 flex flex-wrap gap-2">
          <Select
            value={String(mesActivo)}
            onValueChange={(v: string | null) => {
              if (v !== null) setMesActivo(Number(v))
            }}
          >
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Todos los meses</SelectItem>
              {MESES.map((nom, i) => (
                <SelectItem key={i + 1} value={String(i + 1)}>
                  {nom}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filtroResp}
            onValueChange={(v: string | null) => setFiltroResp(v ?? "todos")}
          >
            <SelectTrigger className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos los responsables</SelectItem>
              <SelectItem value="sin">Sin asignar</SelectItem>
              {responsables.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.nombre}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filtroEstado}
            onValueChange={(v: string | null) => setFiltroEstado(v ?? "todos")}
          >
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos los estados</SelectItem>
              <SelectItem value="pendiente">Pendiente</SelectItem>
              <SelectItem value="en_progreso">En progreso</SelectItem>
              <SelectItem value="completada">Completada</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={filtroPilar}
            onValueChange={(v: string | null) => setFiltroPilar(v ?? "todos")}
          >
            <SelectTrigger className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos los pilares</SelectItem>
              {PILARES.map((p) => (
                <SelectItem key={p} value={p}>
                  {PILAR_LABELS[p]}
                </SelectItem>
              ))}
              <SelectItem value="sin">Sin pilar</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Flota 3.2 (R3.2.2): con el filtro en Flota, el gasto de mantenimiento
            segregado en preventivo / correctivo / proactivo, que sale de las OT. */}
        {filtroPilar === "flota" && (
          <div className="mb-4">
            <MantenimientoTipoSection
              data={mantenimientoTipo}
              error={mantenimientoTipoError}
              anio={anioActivo}
              mes={mesActivo}
              ejecucionRubros={ejecucionRubros}
            />
          </div>
        )}

        {/* Tabla */}
        <div className="rounded-lg border bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rubro</TableHead>
                <TableHead className="text-right">Presupuestado</TableHead>
                <TableHead className="text-right">Real</TableHead>
                <TableHead>Desvío</TableHead>
                <TableHead>Responsable</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Vencimiento</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tareasFiltradas.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {tareasDelMes.length === 0
                      ? `Sin tareas para ${verTodosLosMeses ? "el año" : MESES[mesActivo - 1]} ${anioActivo}.`
                      : "Sin tareas que coincidan con los filtros."}
                    {puedeEditar && tareasDelMes.length === 0 && (
                      <>
                        {" "}
                        <button
                          className="font-medium text-blue-600 hover:underline"
                          onClick={() => {
                            setTareaEditando(null)
                            setOpenTarea(true)
                          }}
                        >
                          Agregar la primera
                        </button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              )}
              {tareasFiltradas.map((t) => {
                const mostrarResponder = puedeResponder(t)
                return (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">
                      {verTodosLosMeses && (
                        <span className="mr-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-normal text-slate-600">
                          {MESES[t.mes - 1]}
                        </span>
                      )}
                      <PilarBadge pilar={t.pilar} />
                      {t.rubro}
                      {t.descripcion && (
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                          {t.descripcion}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right text-sm">
                      {formatMoney(t.monto_presupuestado)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right text-sm">
                      {formatMoney(t.monto_real)}
                    </TableCell>
                    <TableCell>
                      <DesvioBadge pct={t.desvio_pct} />
                    </TableCell>
                    <TableCell>
                      {t.responsable_nombre ?? (
                        <span className="italic text-muted-foreground">
                          Sin asignar
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <EstadoBadge estado={t.estado} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {formatDate(t.fecha_limite)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setTareaViendo(t)}
                          title="Ver detalle"
                        >
                          <Eye className="size-3.5" />
                        </Button>
                        {t.evidencia_url && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => abrirArchivo(t.evidencia_url)}
                            title={`Ver evidencia${t.evidencia_nombre ? `: ${t.evidencia_nombre}` : ""}`}
                          >
                            <FileDown className="size-3.5" />
                          </Button>
                        )}
                        {mostrarResponder && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setTareaRespondiendo(t)}
                            title="Responder"
                          >
                            <Send className="size-3.5" />
                          </Button>
                        )}
                        {puedeEditar && (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setTareaEditando(t)
                                setOpenTarea(true)
                              }}
                              title="Editar"
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleEliminarTarea(t)}
                              title="Eliminar"
                              className="text-red-600 hover:text-red-700"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
            {tareasFiltradas.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell className="text-sm font-semibold">
                    Total
                    {filtroPilar !== "todos" && esPilar(filtroPilar)
                      ? ` ${PILAR_LABELS[filtroPilar]}`
                      : ""}
                    <span className="ml-2 font-normal text-muted-foreground">
                      {tareasFiltradas.length}{" "}
                      {tareasFiltradas.length === 1 ? "tarea" : "tareas"}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right text-sm font-semibold">
                    {formatMoney(totales.presup)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right text-sm font-semibold">
                    {formatMoney(totales.real)}
                  </TableCell>
                  <TableCell>
                    <DesvioBadge pct={totales.desvio} />
                  </TableCell>
                  <TableCell colSpan={4} />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </div>
      </section>
        </TabsContent>

        {mostrarIniciativas && (
          <TabsContent value="iniciativas" className="mt-4">
            <IniciativasAhorroSection
              anio={anioActivo}
              iniciativas={iniciativas}
              ejecucionRubros={ejecucionRubros}
              kpiPerdidas={kpiPerdidas}
              kpiCombustible={kpiCombustible}
              costoHl={costoHl}
              responsables={responsables}
              puedeEditar={puedeEditar}
            />
          </TabsContent>
        )}

        {mostrarPlanesAccion && (
          <TabsContent value="planes-accion" className="mt-4">
            <PlanesAccionSection
              anio={anioActivo}
              planes={planesAccion}
              responsables={responsables}
              tareas={tareas}
              puedeEditar={puedeEditar}
            />
          </TabsContent>
        )}

        {mostrarInversiones && (
          <TabsContent value="inversiones" className="mt-4">
            <InversionesSection
              anio={anioActivo}
              inversiones={inversiones}
              responsables={responsables}
              puedeEditar={puedeEditar}
              capex={capex}
            />
          </TabsContent>
        )}
      </Tabs>

      {/* Diálogos */}
      {puedeEditar && (
        <>
          <SubirPresupuestoAnualDialog
            open={openAnual}
            onOpenChange={setOpenAnual}
            anio={anioActivo}
            tieneArchivo={!!(anual && anual.archivo_url)}
            onSaved={refrescar}
          />
          <SubirEerrAnualDialog
            open={openEerr}
            onOpenChange={setOpenEerr}
            anio={anioActivo}
            tieneArchivo={!!(eerr && eerr.archivo_url)}
            defaultObservaciones={eerr?.observaciones ?? ""}
            onSaved={refrescar}
          />
          <TareaFormDialog
            open={openTarea}
            onOpenChange={setOpenTarea}
            anio={anioActivo}
            defaultMes={verTodosLosMeses ? new Date().getMonth() + 1 : mesActivo}
            tarea={tareaEditando}
            responsables={responsables}
            onSaved={refrescar}
          />
          <GenerarTareasDialog
            open={openGenerar}
            onOpenChange={setOpenGenerar}
            anio={anioActivo}
            defaultMes={verTodosLosMeses ? new Date().getMonth() + 1 : mesActivo}
            responsables={responsables}
            onSaved={refrescar}
          />
        </>
      )}

      {/* Responder tarea (puede abrirlo el responsable aunque no sea editor) */}
      {tareaRespondiendo && (
        <ResponderTareaDialog
          open={true}
          onOpenChange={(o) => {
            if (!o) setTareaRespondiendo(null)
          }}
          tarea={tareaRespondiendo}
          onSaved={refrescar}
        />
      )}

      {/* Ver detalle de tarea (solo lectura, disponible para cualquiera) */}
      {tareaViendo && (
        <VerTareaDialog
          open={true}
          onOpenChange={(o) => {
            if (!o) setTareaViendo(null)
          }}
          tarea={tareaViendo}
          onAbrirArchivo={abrirArchivo}
        />
      )}

    </div>
  )
}
