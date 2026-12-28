"use client"

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRefrescarConScroll } from "@/lib/use-refrescar-con-scroll"
import {
  ArrowLeft,
  BarChart3,
  Calendar,
  CheckCircle2,
  Eye,
  FileDown,
  Gauge,
  Hand,
  History,
  ListTodo,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Star,
  Trash2,
  UserPlus,
  X,
} from "lucide-react"
import { HerramientasChip } from "@/components/reuniones/herramientas-chip"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import {
  actualizarActividad,
  agregarAsistente,
  eliminarActividad,
  eliminarReunion,
  getIndicadoresMes,
  getSignedUrl,
  marcarMiAsistencia,
  quitarAsistente,
  refreshIndicadoresLogistica,
  setIndicadorValor,
} from "@/actions/reuniones"
import { IS_MISIONES } from "@/lib/empresa"
import { hoyArgentina, ultimaFechaVisible } from "@/lib/reuniones/fecha-visible"
import { ActividadFormDialog } from "@/components/reuniones/actividad-form-dialog"
import { ConfigurarIndicadoresDialog } from "@/components/reuniones/configurar-indicadores-dialog"
import {
  SECCION_TABLERO,
  TableroObservaciones,
} from "@/components/reuniones/tablero-observaciones"
import {
  IndicadorHistorialDialog,
  type IndicadorHistorialRef,
} from "@/components/reuniones/indicador-historial-dialog"
import type { IndicadorHistorialResumen } from "@/actions/reuniones-indicadores-observaciones"
import { DetalleActividadDialog } from "@/components/reuniones/detalle-actividad-dialog"
import { EtapaSeguridad } from "@/components/reuniones/etapa-seguridad"
import { ContadorReunion } from "@/components/reuniones/contador-reunion"
import { SeccionRoturasCalle } from "@/components/reuniones/seccion-roturas-calle"
import { SeccionFeedbackEmpleados } from "@/components/reuniones/seccion-feedback-empleados"
import { SeccionRechazos } from "@/components/reuniones/seccion-rechazos"
import { TareasOperariosBloque } from "@/components/reuniones/tareas-operarios-bloque"
import { ArbolFueraDeGatilloBloque } from "@/components/reuniones/arbol-fuera-de-gatillo-bloque"
import { SeccionAvanceVenta } from "@/components/reuniones/seccion-avance-venta"
import { SeccionSci, SECCION_SCI } from "@/components/reuniones/seccion-sci"
import { SeccionFrescura } from "@/components/reuniones/seccion-frescura"
import { SeccionSobrestock } from "@/components/reuniones/seccion-sobrestock"
import {
  SeccionSla,
  SLA_CODIGOS_REUNION_OPERATIVA,
  SLA_CODIGOS_REUNION_VENTAS_LOGISTICA,
  SLA_CODIGOS_REUNION_WAREHOUSE,
} from "@/components/reuniones/seccion-sla"
import { TlpDetalleDiaDialog } from "@/components/reuniones/tlp-detalle-dia-dialog"
import { WnpDetalleDiaDialog } from "@/components/reuniones/wnp-detalle-dia-dialog"
import { PrecisionPickingDetalleDiaDialog } from "@/components/reuniones/precision-picking-detalle-dia-dialog"
import {
  ShoDetalleDiaDialog,
  type ShoDetalleRango,
} from "@/components/reuniones/sho-detalle-dia-dialog"
import { SeccionAccionesComerciales } from "@/components/reuniones/seccion-acciones-comerciales"
import {
  SeccionFlotaRuteo,
  SECCION_FLOTA_RUTEO,
} from "@/components/reuniones/seccion-flota-ruteo"
import {
  SeccionPedidosProblemas,
  SECCION_PEDIDOS_PROBLEMAS,
} from "@/components/reuniones/seccion-pedidos-problemas"
import { SeccionDesviosPresupuesto } from "@/components/reuniones/seccion-desvios-presupuesto"
import {
  SeccionIniciativasAhorro,
  SECCION_INICIATIVAS_AHORRO,
} from "@/components/reuniones/seccion-iniciativas-ahorro"
import { SeccionCostoLogistico } from "@/components/reuniones/seccion-costo-logistico"
import { SeccionInversionesCapex } from "@/components/reuniones/seccion-inversiones-capex"
import type { InversionesCapexReunionData } from "@/lib/reuniones-inversiones-capex"
import { RefrescoFotos } from "@/components/fotos/refresco-fotos"
import type { CostoLogisticoReunionData } from "@/actions/reuniones-costo-logistico"
import type { IniciativasAhorroReunionData } from "@/lib/reuniones-iniciativas-ahorro"
import { SeccionInspeccionEdilicia } from "@/components/reuniones/seccion-inspeccion-edilicia"
import { SeccionArchivosReunion } from "@/components/reuniones/seccion-archivos-reunion"
import { SeccionParticipacionCruzada } from "@/components/reuniones/seccion-participacion-cruzada"
import { SeccionGaleriaFotos } from "@/components/reuniones/seccion-galeria-fotos"
import {
  SeccionPeriodosCriticos,
  SECCION_PERIODOS_CRITICOS,
} from "@/components/reuniones/seccion-periodos-criticos"
import {
  SeccionDimensionamiento,
  SECCION_DIMENSIONAMIENTO,
} from "@/components/reuniones/seccion-dimensionamiento"
import { esFeriado } from "@/lib/feriados-ar"
import { RechazosDetalleDiaDialog } from "@/components/reuniones/rechazos-detalle-dia-dialog"
import { VentasDetalleDiaDialog } from "@/components/reuniones/ventas-detalle-dia-dialog"
import { TmlDetalleDiaDialog } from "@/components/reuniones/tml-detalle-dia-dialog"
import { OcupacionBodegaDetalleDiaDialog } from "@/components/reuniones/ocupacion-bodega-detalle-dia-dialog"
import { AperturaPickingDetalleDiaDialog } from "@/components/reuniones/apertura-picking-detalle-dia-dialog"
import { MaquinistasMinutosDetalleDiaDialog } from "@/components/reuniones/maquinistas-minutos-detalle-dia-dialog"
import type { MaquinistasTramo } from "@/lib/warehouse/auto-indicadores"
import { AusentismoDetalleDiaDialog } from "@/components/reuniones/ausentismo-detalle-dia-dialog"
import { ChecklistDetalleDiaDialog } from "@/components/reuniones/checklist-detalle-dia-dialog"
import { KmRecorridosDetalleDiaDialog } from "@/components/reuniones/km-recorridos-detalle-dia-dialog"
import { DqiPatentesDialog } from "@/components/reuniones/dqi-patentes-dialog"
import { FoxtrotKpiDetalleDiaDialog } from "@/components/reuniones/foxtrot-kpi-detalle-dia-dialog"
import type { FoxtrotKpiId } from "@/lib/foxtrot/matinal-kpi-types"
import {
  ModulacionDetalleDiaDialog,
  type FiltroModulacion,
} from "@/components/reuniones/modulacion-detalle-dia-dialog"
import { HorasCalleDetalleDiaDialog } from "@/components/reuniones/horas-calle-detalle-dia-dialog"
import {
  WarehousePerdidasDetalleDiaDialog,
  type PerdidasDetalleTipo,
} from "@/components/reuniones/warehouse-perdidas-detalle-dia-dialog"
import type {
  EstadoReunionActividad,
  ReunionIndicadorObservacionConAutor,
  ReunionActividadConResponsable,
  ReunionAsistenteConProfile,
  ReunionDetalle,
  TipoReunion,
  UserRole,
} from "@/types/database"

interface ResponsableOpt {
  id: string
  nombre: string
  email: string
}

type AgregacionIndicador = "suma" | "promedio"

interface IndicadorMesCellData {
  reunion_id: string
  valor: number | null
  observacion: string | null
  texto?: string | null
  detalle_precision?: {
    bultos: number
    errados: number
    errores: number
    precision: number
  } | null
}

interface IndicadorMesItem {
  id: string
  nombre: string
  unidad: string | null
  meta: number | null
  gatillo?: number | null
  orden: number
  agregacion: AgregacionIndicador
  valores: Record<string, IndicadorMesCellData | null>
  mtd: number | null
  mtd_texto?: string | null
  auto?: boolean
  mostrar_cero?: boolean
  mejor_si?: "menor" | "mayor"
  metas_dia?: Record<string, { meta: number; gatillo: number }>
  meta_mtd?: number | null
  gatillo_mtd?: number | null
}

interface IndicadoresMesData {
  anio: number
  mes: number
  fechas: string[]
  reuniones_por_fecha: Record<string, string | null>
  indicadores: IndicadorMesItem[]
}

interface SectorOpt {
  numero: number
  nombre: string
  updated_at: string
  updated_by: string | null
}

interface VehiculoOpt {
  id: string
  dominio: string
}

interface RubroOpt {
  id: string
  nombre: string
}

interface Props {
  detalle: ReunionDetalle & { actividades?: ReunionActividadConResponsable[] }
  indicadoresMes: IndicadoresMesData | null
  responsables: ResponsableOpt[]
  sectoresAlmacen: SectorOpt[]
  vehiculos: VehiculoOpt[]
  rubrosMantenimiento: RubroOpt[]
  /** Sólo en la reunión de Iniciativas de Ahorro; null en el resto. */
  iniciativasAhorro?: IniciativasAhorroReunionData | null
  /** Sólo en la 1ª Reunión de Presupuesto del mes; null en el resto. */
  costoLogistico?: CostoLogisticoReunionData | null
  /** Reunión de Presupuesto (ambas del mes): Inversiones / CAPEX del año del cierre. */
  inversionesCapex?: InversionesCapexReunionData | null
  /** Fotos (cuadro mensual, KPI combustible) vencidas: se recalculan en segundo plano. */
  fotosVencidas?: string[]
  /** Etapa 3: observaciones del tablero cargadas en ESTA reunión. */
  observacionesTablero?: ReunionIndicadorObservacionConAutor[]
  /** Etapa 3: cuántas observaciones/acciones tiene cada indicador (todas las reuniones del tipo). */
  historialIndicadores?: Record<string, IndicadorHistorialResumen>
  puedeEditar: boolean
  currentProfileId: string | null
  currentRole: UserRole
}

const TIPO_LABELS: Record<TipoReunion, string> = {
  logistica: "Logística",
  "logistica-ventas": "Logística + Ventas",
  "matinal-distribucion": "Matinal Distribución",
  warehouse: "Warehouse",
  presupuesto: "Presupuesto",
  mantenimiento: "Mantenimiento",
  "iniciativas-ahorro": "Iniciativas de Ahorro",
}

function formatFechaLarga(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso + "T00:00:00")
  return d.toLocaleDateString("es-AR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  })
}

function formatFechaCorta(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso + "T00:00:00")
  return d.toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
}

function formatFechaHoraCorta(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  return d.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  })
}

const NOMBRE_MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
]
const DIAS_SEM_LABEL = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]

function nombreMes(m: number): string {
  return NOMBRE_MESES[m - 1] ?? ""
}

function diaDelMes(iso: string): string {
  return iso.slice(8, 10)
}

function diaSem(iso: string): string {
  const d = new Date(iso + "T12:00:00")
  return DIAS_SEM_LABEL[d.getDay()] ?? ""
}

function esFinDeSemana(iso: string): boolean {
  const d = new Date(iso + "T12:00:00")
  const g = d.getDay()
  return g === 0 || g === 6
}

function esLunes(iso: string): boolean {
  return new Date(iso + "T12:00:00").getDay() === 1
}

/**
 * Último martes del mes: la reunión Ventas-Logística es semanal (todos los
 * martes), y la del último martes es además la revisión MENSUAL de períodos
 * críticos que pide el manual DPO (R3.4.2). No es una reunión aparte: es la
 * misma, con un bloque más.
 *
 * Se resuelve por fecha y no por configuración porque el tipo de reunión ya se
 * crea todos los martes; lo único que cambia es qué se muestra ese día.
 */
function esUltimoDiaHabilDelMes(iso: string): boolean {
  const d = new Date(iso + "T12:00:00")
  const dow = d.getDay()
  if (dow === 0 || dow === 6) return false
  if (esFeriado(iso)) return false
  // Es el último hábil si no queda ningún otro día hábil por delante en el mes.
  const anio = d.getFullYear()
  const mes = d.getMonth()
  const ultimoDia = new Date(anio, mes + 1, 0).getDate()
  for (let dia = d.getDate() + 1; dia <= ultimoDia; dia++) {
    const w = new Date(anio, mes, dia).getDay()
    if (w === 0 || w === 6) continue
    const isoDia = `${anio}-${String(mes + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`
    if (esFeriado(isoDia)) continue
    return false
  }
  return true
}

function esUltimoMartesDelMes(iso: string): boolean {
  const d = new Date(iso + "T12:00:00")
  if (d.getDay() !== 2) return false
  // Si sumarle una semana cae en otro mes, es el último martes.
  const masUnaSemana = new Date(d)
  masUnaSemana.setDate(d.getDate() + 7)
  return masUnaSemana.getMonth() !== d.getMonth()
}

function formatearValor(n: number): string {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(n)
}

// Indicadores que usan semáforo de 3 zonas en las celdas diarias
// (verde mejor que target · amarillo entre target y gatillo · rojo peor que
// gatillo). El resto de indicadores conserva su coloreo histórico de 2 zonas.
const SEMAFORO_3_ZONAS = new Set([
  "auto_wqi",
  "auto_wnp",
  "auto_productividad_picking",
  "auto_errores_picking",
  "auto_ausentismo",
  // Tiempo en ruta (Matinal de Distribución): target y gatillo se cargan
  // desde el diálogo de configuración de indicadores.
  "auto_fx_tiempo_ruta",
  // Desvío s/ tiempo planificado (Matinal de Distribución): ídem, target y
  // gatillo configurables (mejor_si = menor).
  "auto_fx_desvio_plan",
  // TLP: target y gatillo salen del nodo del Árbol del Sueño.
  "auto_tlp",
])

// Indicadores cuyo target y gatillo son MENSUALES: el semáforo se lee sobre el
// acumulado del mes (columna MTD) y no sobre la celda del día. Hoy sólo SHO,
// que mide cuántas condiciones y comportamientos inseguros se reportaron en el
// mes (20 target / 15 gatillo).
const SEMAFORO_MENSUAL = new Set(["auto_sho"])

/**
 * Clase del MTD para los indicadores de umbral mensual. Devuelve null cuando el
 * indicador no es de ese tipo o le faltan umbrales, y en ese caso el MTD
 * conserva el formato neutro de siempre.
 */
function semaforoMensualMtd(ind: {
  id: string
  mtd: number | null
  meta: number | null
  gatillo?: number | null
  mejor_si?: "menor" | "mayor"
}): string | null {
  if (!SEMAFORO_MENSUAL.has(ind.id)) return null
  if (ind.mtd == null || ind.meta == null || !ind.mejor_si) return null
  const cumpleTarget =
    ind.mejor_si === "menor" ? ind.mtd <= ind.meta : ind.mtd >= ind.meta
  if (cumpleTarget) return "bg-emerald-50 text-emerald-700"
  if (ind.gatillo == null) return "bg-amber-50 text-amber-700"
  const peorQueGatillo =
    ind.mejor_si === "menor" ? ind.mtd > ind.gatillo : ind.mtd < ind.gatillo
  return peorQueGatillo ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"
}

const CLASE_ZONA = {
  verde: "bg-emerald-50 font-semibold text-emerald-700",
  amarillo: "bg-amber-50 font-semibold text-amber-700",
  rojo: "bg-red-50 font-semibold text-red-700",
} as const

/**
 * Semáforo de la Matinal de Distribución: amarillo ENTRE la meta y el gatillo,
 * verde del lado bueno, rojo del lado malo. No importa cuál de los dos números
 * es el mayor — en los "menos es mejor" la operación carga el gatillo como
 * aviso antes de la meta (Rechazos 1,7 meta / 1,5 gatillo) y en los "más es
 * mejor" por debajo (OB 45 / 40); en ambos casos la franja del medio avisa.
 * Sin gatillo: verde o rojo contra la meta. Sin meta o sin polaridad: null.
 */
function zonaMatinal(
  valor: number | null,
  meta: number | null,
  gatillo: number | null | undefined,
  mejorSi: "menor" | "mayor" | undefined,
): keyof typeof CLASE_ZONA | null {
  if (valor == null || !Number.isFinite(valor) || meta == null || !mejorSi) return null
  const g = gatillo ?? meta
  const menor = mejorSi === "menor"
  const bueno = menor ? Math.min(meta, g) : Math.max(meta, g)
  const malo = menor ? Math.max(meta, g) : Math.min(meta, g)
  if (menor ? valor <= bueno : valor >= bueno) return "verde"
  if (menor ? valor > malo : valor < malo) return "rojo"
  return "amarillo"
}

/** "8/10" → 80. Para las filas que guardan el conteo y muestran X/Y. */
function pctDeTexto(texto: string | null | undefined): number | null {
  const m = (texto ?? "").match(/^(\d+)\/(\d+)$/)
  if (!m || Number(m[2]) === 0) return null
  return (100 * Number(m[1])) / Number(m[2])
}

// Filas de la Matinal que guardan un conteo y se comparan en % (meta 100 /
// gatillo 90 = 100% / 90% de aprobados o de camiones con salida + retorno).
const MATINAL_PCT_DE_TEXTO = new Set([
  "auto_checklist",
  "auto_checklist_ae",
  "auto_adherencia_checklist",
])

function EstadoActividadBadge({
  estado,
}: {
  estado: EstadoReunionActividad
}) {
  if (estado === "cerrada") {
    return (
      <Badge className="border-emerald-200 bg-emerald-100 text-emerald-700 hover:bg-emerald-100">
        Cerrada
      </Badge>
    )
  }
  if (estado === "en_curso") {
    return (
      <Badge className="border-amber-200 bg-amber-100 text-amber-800 hover:bg-amber-100">
        En curso
      </Badge>
    )
  }
  return (
    <Badge className="border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-100">
      No comenzada
    </Badge>
  )
}

// =============================================
// Asistente row
// =============================================
function AsistenteCard({
  asistente,
  puedeEditar,
  onChanged,
}: {
  asistente: ReunionAsistenteConProfile
  puedeEditar: boolean
  onChanged: () => void
}) {
  const [pending, startTransition] = useTransition()

  function handleQuitar() {
    if (!confirm(`¿Quitar a ${asistente.profile_nombre} de la lista?`)) return
    startTransition(async () => {
      const result = await quitarAsistente(asistente.id)
      if ("error" in result) {
        alert(`Error: ${result.error}`)
        return
      }
      onChanged()
    })
  }

  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 ${
        asistente.presente
          ? "border-emerald-200 bg-emerald-50/50"
          : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {asistente.presente ? (
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
        ) : (
          <span className="inline-block size-3.5 shrink-0 rounded-full border border-slate-300 bg-white" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <p
              className={`truncate text-sm ${
                asistente.presente
                  ? "font-medium text-slate-900"
                  : "text-slate-600"
              }`}
            >
              {asistente.profile_nombre}
            </p>
            {asistente.origen === "preruta" && (
              <span
                className="shrink-0 rounded-sm bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium leading-none text-sky-700"
                title="Registrado automáticamente desde el check-in de Reunión Pre-Ruta"
              >
                Pre-Ruta
              </span>
            )}
          </div>
          {!asistente.presente && asistente.justificacion && (
            <p
              className="truncate text-xs text-muted-foreground"
              title={asistente.justificacion}
            >
              {asistente.justificacion}
            </p>
          )}
        </div>
      </div>
      {puedeEditar && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-red-600 hover:text-red-700"
          onClick={handleQuitar}
          disabled={pending}
          title="Quitar"
        >
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  )
}

function AgregarAsistenteAdHoc({
  reunionId,
  responsables,
  yaAgregados,
  onAdded,
}: {
  reunionId: string
  responsables: ResponsableOpt[]
  yaAgregados: Set<string>
  onAdded: () => void
}) {
  const [seleccionado, setSeleccionado] = useState<string>("")
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const disponibles = useMemo(
    () => responsables.filter((r) => !yaAgregados.has(r.id)),
    [responsables, yaAgregados],
  )

  function handleAdd() {
    if (!seleccionado) return
    setError(null)
    startTransition(async () => {
      const result = await agregarAsistente(reunionId, seleccionado)
      if ("error" in result) {
        setError(result.error)
        return
      }
      setSeleccionado("")
      onAdded()
    })
  }

  return (
    <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-700">
          Agregar asistente:
        </span>
        <div className="min-w-[200px] flex-1">
          <Select
            value={seleccionado}
            onValueChange={(v: string | null) => setSeleccionado(v ?? "")}
          >
            <SelectTrigger className="h-8 w-full">
              <SelectValue placeholder="Seleccionar usuario…" />
            </SelectTrigger>
            <SelectContent>
              {disponibles.length === 0 ? (
                <div className="px-2 py-2 text-xs text-muted-foreground">
                  Todos los usuarios ya son asistentes.
                </div>
              ) : (
                disponibles.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.nombre}
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={handleAdd}
          disabled={pending || !seleccionado}
        >
          <UserPlus className="mr-2 size-4" />
          Agregar
        </Button>
      </div>
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  )
}

// =============================================
// ValorInput (input editable inline con auto-save debounced)
// =============================================
function ValorInput({
  indicadorId,
  initial,
  reunionId,
  puedeEditar,
  onChanged,
}: {
  indicadorId: string
  initial: number | null
  reunionId: string
  puedeEditar: boolean
  onChanged: () => void
}) {
  const [val, setVal] = useState<string>(
    initial !== null && initial !== undefined ? String(initial) : "",
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastPersistedRef = useRef<string>(
    initial !== null && initial !== undefined ? String(initial) : "",
  )

  useEffect(() => {
    const next =
      initial !== null && initial !== undefined ? String(initial) : ""
    setVal(next)
    lastPersistedRef.current = next
  }, [initial])

  const persist = useCallback(
    (nuevo: string) => {
      if (nuevo === lastPersistedRef.current) return
      const trimmed = nuevo.trim()
      const numero = trimmed === "" ? null : Number(trimmed)
      if (numero !== null && Number.isNaN(numero)) {
        setError("Inválido")
        return
      }
      setError(null)
      setSaving(true)
      void setIndicadorValor(reunionId, indicadorId, numero, null).then(
        (res) => {
          setSaving(false)
          if ("error" in res) {
            setError(res.error)
            return
          }
          lastPersistedRef.current = nuevo
          onChanged()
        },
      )
    },
    [reunionId, indicadorId, onChanged],
  )

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = e.target.value
    setVal(next)
    if (!puedeEditar) return
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => persist(next), 600)
  }

  function handleBlur() {
    if (!puedeEditar) return
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    persist(val)
  }

  return (
    <div className="flex flex-col items-center">
      <Input
        type="number"
        step="any"
        value={val}
        onChange={handleChange}
        onBlur={handleBlur}
        disabled={!puedeEditar}
        className={cn(
          "h-8 w-20 text-center text-sm",
          saving && "border-blue-300",
          error && "border-red-400",
        )}
        placeholder="—"
      />
      {error && (
        <span className="mt-0.5 text-[9px] text-red-600">{error}</span>
      )}
    </div>
  )
}

// =============================================
// Actividad row
// =============================================
function ActividadListItem({
  actividad,
  reunionId,
  puedeEditar,
  currentProfileId,
  onEdit,
  onAbrirDetalle,
  onChanged,
  onAbrirArchivo,
}: {
  actividad: ReunionActividadConResponsable
  reunionId: string
  puedeEditar: boolean
  currentProfileId: string | null
  onEdit: () => void
  onAbrirDetalle: (estadoInicial?: EstadoReunionActividad) => void
  onChanged: () => void
  onAbrirArchivo: (url: string | null) => void
}) {
  const [pending, startTransition] = useTransition()

  const arrastrada = actividad.reunion_origen_id !== reunionId
  const cerradaArrastrada = arrastrada && actividad.estado === "cerrada"

  function handleEliminar() {
    if (
      !confirm(
        `¿Eliminar la actividad "${actividad.descripcion.slice(0, 60)}${
          actividad.descripcion.length > 60 ? "…" : ""
        }"?`,
      )
    ) {
      return
    }
    startTransition(async () => {
      const result = await eliminarActividad(actividad.id)
      if ("error" in result) {
        alert(`Error: ${result.error}`)
        return
      }
      onChanged()
    })
  }

  function handleEstadoChange(nuevo: EstadoReunionActividad) {
    startTransition(async () => {
      const formData = new FormData()
      formData.set("descripcion", actividad.descripcion)
      formData.set("motivo", actividad.motivo ?? "")
      if (actividad.responsable_id) {
        formData.set("responsable_id", actividad.responsable_id)
      }
      if (actividad.fecha_compromiso) {
        formData.set("fecha_compromiso", actividad.fecha_compromiso)
      }
      formData.set("observaciones", actividad.observaciones ?? "")
      formData.set("estado", nuevo)
      const result = await actualizarActividad(actividad.id, formData)
      if ("error" in result) {
        alert(`Error: ${result.error}`)
        return
      }
      onChanged()
    })
  }

  const puedeResponder =
    actividad.estado !== "cerrada" &&
    (puedeEditar ||
      (currentProfileId !== null &&
        actividad.responsable_id === currentProfileId))

  return (
    <li className="border-b px-4 py-3 last:border-0">
      {arrastrada && (
        <p className="mb-1 text-xs text-muted-foreground">
          Arrastrada de {formatFechaCorta(actividad.reunion_origen_fecha)}
          {cerradaArrastrada && actividad.completado_at && (
            <span className="ml-2 text-emerald-700">
              · Cerrada el {formatFechaHoraCorta(actividad.completado_at)}
            </span>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onAbrirDetalle()}
            title="Ver detalle y avances"
            className={`text-left text-sm font-medium hover:underline ${
              actividad.estado === "cerrada"
                ? "text-slate-500 line-through"
                : "text-slate-900"
            }`}
          >
            {actividad.descripcion}
          </button>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            {actividad.responsable_nombre ? (
              <span>Resp: {actividad.responsable_nombre}</span>
            ) : (
              <span className="italic">Sin responsable</span>
            )}
            {actividad.fecha_compromiso && (
              <span>
                Vence: {formatFechaCorta(actividad.fecha_compromiso)}
              </span>
            )}
            {actividad.motivo && <span>Motivo: {actividad.motivo}</span>}
            <HerramientasChip herramientas={actividad.herramientas} />
            {actividad.indicador_nombre && (
              <span
                className="rounded-full border border-blue-200 bg-blue-50 px-1.5 font-medium text-blue-800"
                title="Nació del Tablero de control (Etapa 3)"
              >
                Indicador: {actividad.indicador_nombre}
              </span>
            )}
          </div>
          {actividad.observaciones && (
            <p className="mt-1 text-xs text-slate-600">
              {actividad.observaciones}
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <EstadoActividadBadge estado={actividad.estado} />
          <div className="flex flex-wrap justify-end gap-1">
            {actividad.evidencia_url && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2"
                onClick={() => onAbrirArchivo(actividad.evidencia_url)}
                title={`Ver evidencia${
                  actividad.evidencia_nombre
                    ? `: ${actividad.evidencia_nombre}`
                    : ""
                }`}
              >
                <FileDown className="size-3.5" />
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => onAbrirDetalle()}
              title="Ver detalle y avances"
              disabled={pending}
            >
              <Eye className="size-3.5" />
              {puedeResponder ? "Ver / responder" : "Ver"}
            </Button>
            {puedeEditar && (
              <>
                <Select
                  value={actividad.estado}
                  onValueChange={(v: string | null) => {
                    if (!v) return
                    if (
                      v !== "no_comenzada" &&
                      v !== "en_curso" &&
                      v !== "cerrada"
                    )
                      return
                    // Cerrar exige comentario: se hace desde el popup.
                    if (v === "cerrada") {
                      onAbrirDetalle("cerrada")
                      return
                    }
                    handleEstadoChange(v as EstadoReunionActividad)
                  }}
                >
                  <SelectTrigger className="h-7 w-[140px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="no_comenzada">No comenzada</SelectItem>
                    <SelectItem value="en_curso">En curso</SelectItem>
                    <SelectItem value="cerrada">Cerrada</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2"
                  onClick={onEdit}
                  title="Editar"
                  disabled={pending}
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-red-600 hover:text-red-700"
                  onClick={handleEliminar}
                  title="Eliminar"
                  disabled={pending}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </li>
  )
}

// =============================================
// Main page client
// =============================================
export function ReunionDetallePageClient({
  detalle,
  indicadoresMes: indicadoresMesInicial,
  responsables,
  sectoresAlmacen,
  vehiculos,
  rubrosMantenimiento,
  iniciativasAhorro = null,
  costoLogistico = null,
  inversionesCapex = null,
  fotosVencidas = [],
  observacionesTablero = [],
  historialIndicadores = {},
  puedeEditar,
  currentProfileId,
  currentRole,
}: Props) {
  const router = useRouter()
  const refrescarConScroll = useRefrescarConScroll()
  const [, startTransition] = useTransition()

  // Indicadores como state — se refetchan al cambiar el filtro de sucursal
  // (sólo aplica en reuniones de logística en Misiones).
  const [indicadoresMes, setIndicadoresMes] = useState<IndicadoresMesData | null>(
    indicadoresMesInicial,
  )
  const muestraToggleSucursal = IS_MISIONES && detalle.tipo === "logistica"
  const [sucursalSel, setSucursalSel] = useState<
    "todo" | "eldorado" | "iguazu"
  >("todo")
  const [cargandoIndicadores, startCargaIndicadores] = useTransition()

  const cambiarSucursal = (s: "todo" | "eldorado" | "iguazu") => {
    if (s === sucursalSel) return
    setSucursalSel(s)
    startCargaIndicadores(async () => {
      const res = await getIndicadoresMes(detalle.id, { sucursal: s })
      if ("data" in res) setIndicadoresMes(res.data)
    })
  }

  // Sincronización manual de Foxtrot (últimos 4 días) — solo Misiones/logística.
  const [sincronizando, setSincronizando] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const sincronizarReciente = async () => {
    if (sincronizando) return
    setSincronizando(true)
    setSyncMsg(null)
    try {
      const res = await fetch("/api/foxtrot/sync-manual?dias=4", {
        method: "POST",
      })
      const json = await res.json()
      if (!res.ok) {
        setSyncMsg(`Error: ${json.error ?? res.statusText}`)
        return
      }
      setSyncMsg(
        `Sincronizados ${json.dias} días · ${json.rutas} rutas` +
          (json.errores ? ` · ${json.errores} errores` : ""),
      )
      // Refrescar el tablero con la sucursal actual.
      const ind = await getIndicadoresMes(detalle.id, { sucursal: sucursalSel })
      if ("data" in ind) setIndicadoresMes(ind.data)
      refrescarConScroll()
    } catch (e) {
      setSyncMsg(
        `Error: ${e instanceof Error ? e.message : "no se pudo sincronizar"}`,
      )
    } finally {
      setSincronizando(false)
    }
  }

  // Actualización manual de la serie diaria del depósito — solo Pampeana/
  // logística. Fuerza el recálculo en deposito-esteban (roturas, faltantes y
  // errores de picking cargados después de que el cache quedó armado).
  const muestraActualizarDatos = !IS_MISIONES && detalle.tipo === "logistica"
  // Matinal de Distribución y Logística (Pampeana): semáforo de 3 zonas con
  // los umbrales de la config. En Logística el SHO tiene meta MENSUAL (20/15):
  // se compara el acumulado y los días quedan neutros.
  const esMatinalPampeana =
    !IS_MISIONES &&
    (detalle.tipo === "matinal-distribucion" || detalle.tipo === "logistica")
  const shoMensual = detalle.tipo === "logistica"
  // MTD: sólo las filas que se promedian (o que muestran X/Y) se comparan
  // contra la meta; las que suman el mes (bultos, HL, SHO de la Matinal)
  // tienen meta diaria y su acumulado no es comparable.
  const mtdMatinalClase = (ind: {
    id: string
    mtd: number | null
    mtd_texto?: string | null
    meta: number | null
    gatillo?: number | null
    mejor_si?: "menor" | "mayor"
    agregacion?: string
    meta_mtd?: number | null
    gatillo_mtd?: number | null
  }): string | null => {
    // Bultos/HL con target por día: el acumulado se compara contra la suma de
    // los targets de los días transcurridos.
    if (ind.meta_mtd != null) {
      const zona = zonaMatinal(ind.mtd, ind.meta_mtd, ind.gatillo_mtd, ind.mejor_si)
      return zona ? CLASE_ZONA[zona] : null
    }
    const comparable = MATINAL_PCT_DE_TEXTO.has(ind.id)
      ? pctDeTexto(ind.mtd_texto)
      : ind.agregacion === "promedio" || (shoMensual && ind.id === "auto_sho")
        ? ind.mtd
        : null
    const zona = zonaMatinal(comparable, ind.meta, ind.gatillo, ind.mejor_si)
    return zona ? CLASE_ZONA[zona] : null
  }
  const [actualizandoDatos, setActualizandoDatos] = useState(false)
  const [actualizarMsg, setActualizarMsg] = useState<string | null>(null)
  const actualizarDatosDeposito = async () => {
    if (actualizandoDatos) return
    setActualizandoDatos(true)
    setActualizarMsg(null)
    try {
      const res = await refreshIndicadoresLogistica(detalle.id)
      if ("data" in res) {
        setIndicadoresMes(res.data)
        refrescarConScroll()
      } else {
        setActualizarMsg(`Error: ${res.error}`)
      }
    } catch (e) {
      setActualizarMsg(
        `Error: ${e instanceof Error ? e.message : "no se pudo actualizar"}`,
      )
    } finally {
      setActualizandoDatos(false)
    }
  }

  const [openConfigInd, setOpenConfigInd] = useState(false)
  // Etapa 3: historial de un indicador (clic en su nombre en el cuadro).
  const [indicadorHistorial, setIndicadorHistorial] =
    useState<IndicadorHistorialRef | null>(null)
  const [openActForm, setOpenActForm] = useState(false)
  const [actividadEditando, setActividadEditando] =
    useState<ReunionActividadConResponsable | null>(null)
  // Actividad abierta en el popup de detalle. estadoInicial preselecciona el
  // estado del formulario (ej. al elegir "Cerrada" en el Select de la fila).
  const [actividadDetalle, setActividadDetalle] = useState<{
    actividad: ReunionActividadConResponsable
    estadoInicial?: EstadoReunionActividad
  } | null>(null)

  // Vista del tablero: "hasta_hoy" | "semana_<N>" | "mes_completo"
  const [vistaTablero, setVistaTablero] = useState<string>("hasta_hoy")

  // Detalle del día seleccionado al hacer click en celda Rechazos %
  const [rechazosDetalleFecha, setRechazosDetalleFecha] = useState<string | null>(
    null,
  )
  // Detalle del día seleccionado al hacer click en celda Bultos vendidos
  const [ventasBultosFecha, setVentasBultosFecha] = useState<string | null>(
    null,
  )
  // Detalle del día seleccionado al hacer click en celda HL vendidos
  const [ventasHlFecha, setVentasHlFecha] = useState<string | null>(null)
  // Detalle del día al hacer click en celda WQI / Roturas / Faltantes (warehouse):
  // popover con bultos vendidos + pérdidas del día (blob precocido warehouse-dia-detalle).
  // El popover de pérdidas sirve a dos indicadores distintos: hay que llevar
  // cuál se clickeó, si no Faltantes termina mostrando roturas.
  const [wqiDetalle, setWqiDetalle] = useState<{
    fecha: string
    tipo: PerdidasDetalleTipo
  } | null>(null)
  // Detalle del día seleccionado al hacer click en celda TML
  const [tmlDetalleFecha, setTmlDetalleFecha] = useState<string | null>(null)
  const [obDetalleFecha, setObDetalleFecha] = useState<string | null>(null)
  const [tlpDetalleFecha, setTlpDetalleFecha] = useState<string | null>(null)
  const [wnpDetalleFecha, setWnpDetalleFecha] = useState<string | null>(null)
  // SHO: qué se reportó. Desde la celda abre el día; desde el MTD, el mes
  // hasta la fecha de la reunión (mismo corte que usa el acumulado).
  const [shoDetalleRango, setShoDetalleRango] =
    useState<ShoDetalleRango | null>(null)
  // Detalle del día al hacer click en la celda Productividad de picking:
  // abre el sub-cuadro con los 3 operadores Troli/Galvez/Ovejero. La fila
  // Precisión de picking NO abre este detalle (es un valor global del día).
  const [aperturaPickingFecha, setAperturaPickingFecha] = useState<string | null>(
    null,
  )
  // Precisión de picking: popover propio con bultos pickeados / errados y la
  // cuenta del día. No repite la apertura por operador (ya se ve desde
  // "Errores de picking").
  const [precisionDetalle, setPrecisionDetalle] = useState<{
    fecha: string
    detalle: IndicadorMesCellData["detalle_precision"] | null
  } | null>(null)

  // Detalle del día al hacer click en las celdas de minutos por camión (solo
  // warehouse): abre el sub-cuadro por maquinista del tramo clickeado —
  // despacho del camión de reparto o descarga del de acarreo.
  const [maqMinutosDetalle, setMaqMinutosDetalle] = useState<{
    fecha: string
    tramo: MaquinistasTramo
  } | null>(null)

  // Detalle del día al hacer click en la celda Ausentismo: lista de personas
  // ausentes / con licencia médica de los sectores Depósito + Distribución.
  const [ausentismoFecha, setAusentismoFecha] = useState<string | null>(null)

  // Detalle del día al hacer click en la celda del indicador Checklist:
  // unidades liberadas con sus ítems en falla + las que salieron sin checklist.
  const [checklistDetalleFecha, setChecklistDetalleFecha] = useState<
    string | null
  >(null)
  // Qué grupo abrió el detalle: la grilla tiene una fila por tipo de unidad.
  const [checklistDetalleGrupo, setChecklistDetalleGrupo] = useState<
    "camiones" | "autoelevadores"
  >("camiones")

  // Detalle del día al hacer click en la celda del indicador Km recorridos:
  // km por camión (odómetro de retorno − odómetro de liberación).
  const [kmDetalleFecha, setKmDetalleFecha] = useState<string | null>(null)
  const [openDqiPatentes, setOpenDqiPatentes] = useState(false)

  // Detalle del día de un KPI de Foxtrot (matinal Pampeana): valor del día +
  // desglose por patente (cruce chofer↔egreso TML).
  const [fxKpiDetalle, setFxKpiDetalle] = useState<{
    fecha: string
    kpiId: FoxtrotKpiId
  } | null>(null)

  // Detalle del día de la modulación de rechazos (matinal Pampeana): clientes
  // que rechazaron, qué respondió el vendedor y si se entregó ese día.
  const [modulacionDetalle, setModulacionDetalle] = useState<{
    fecha: string
    filtro: FiltroModulacion
  } | null>(null)

  // Detalle del día al hacer click en la celda del indicador Horas en la
  // calle: horas por camión (hora de retorno − hora de liberación).
  const [horasCalleFecha, setHorasCalleFecha] = useState<string | null>(null)

  // Filtro Action Log por estado
  const [filtroEstado, setFiltroEstado] = useState<
    "todas" | "no_comenzada" | "en_curso" | "cerrada"
  >("todas")

  const tipoLabel = TIPO_LABELS[detalle.tipo] ?? detalle.tipo

  // Calcular semanas ISO ya iniciadas dentro del mes (solo las que tienen al
  // menos un día <= fecha de la reunión actual)
  // Última columna con dato: la fecha de la reunión, salvo en la reunión de
  // cierre del mes (último hábil), que ya pasada muestra también la cola del
  // mes (sábado 31, domingo, feriado). Misma regla que el server (`diaCerrado`).
  const fechaHasta = useMemo(
    () => ultimaFechaVisible(detalle.fecha, hoyArgentina()),
    [detalle.fecha],
  )

  const semanasDelMes = useMemo(() => {
    if (!indicadoresMes) return [] as Array<{ key: string; label: string; fechas: string[] }>
    const map = new Map<string, string[]>()
    for (const f of indicadoresMes.fechas) {
      if (f > fechaHasta) continue // solo semanas iniciadas
      const d = new Date(f + "T12:00:00")
      // Lunes de esa semana ISO
      const dow = d.getDay() || 7 // 1..7
      const lunes = new Date(d)
      lunes.setDate(d.getDate() - (dow - 1))
      const lunesIso = [
        lunes.getFullYear(),
        String(lunes.getMonth() + 1).padStart(2, "0"),
        String(lunes.getDate()).padStart(2, "0"),
      ].join("-")
      const arr = map.get(lunesIso) ?? []
      arr.push(f)
      map.set(lunesIso, arr)
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([lunesIso, fechas], idx) => {
        const ini = fechas[0]
        const fin = fechas[fechas.length - 1]
        const labelRange =
          ini === fin ? diaDelMes(ini) : `${diaDelMes(ini)}–${diaDelMes(fin)}`
        return {
          key: `semana_${idx + 1}`,
          label: `Sem ${idx + 1} (${labelRange})`,
          fechas,
          lunesIso,
        }
      })
  }, [indicadoresMes, fechaHasta])

  const fechasFiltradas = useMemo(() => {
    if (!indicadoresMes) return [] as string[]
    if (vistaTablero === "mes_completo") return indicadoresMes.fechas
    if (vistaTablero === "hasta_hoy") {
      return indicadoresMes.fechas.filter((f) => f <= fechaHasta)
    }
    // semana_X
    const sem = semanasDelMes.find((s) => s.key === vistaTablero)
    return sem ? sem.fechas : indicadoresMes.fechas.filter((f) => f <= fechaHasta)
  }, [indicadoresMes, vistaTablero, fechaHasta, semanasDelMes])

  // Reuniones diarias de Pampeana: columnas del tablero de la fecha nueva a la
  // vieja, para ver lo reciente sin scrollear. El resto va en orden normal.
  const fechasColumnas = useMemo(() => {
    const recientesPrimero =
      !IS_MISIONES &&
      (detalle.tipo === "matinal-distribucion" ||
        detalle.tipo === "logistica" ||
        detalle.tipo === "warehouse")
    return recientesPrimero ? [...fechasFiltradas].reverse() : fechasFiltradas
  }, [fechasFiltradas, detalle.tipo])

  // Fuente de actividades (defensiva: actividades nuevo, compromisos legacy)
  const actividadesAll: ReunionActividadConResponsable[] = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = detalle as any
    if (Array.isArray(d.actividades)) return d.actividades
    if (Array.isArray(d.compromisos)) {
      return (d.compromisos as Array<Record<string, unknown>>).map((c) => {
        const estadoLegacy = (c.estado as string) ?? "pendiente"
        const estadoNuevo: EstadoReunionActividad =
          estadoLegacy === "completado"
            ? "cerrada"
            : estadoLegacy === "en_progreso"
              ? "en_curso"
              : "no_comenzada"
        return {
          ...(c as object),
          motivo: (c.motivo as string) ?? null,
          estado: estadoNuevo,
          reunion_origen_id: (c.reunion_origen_id as string) ?? detalle.id,
          reunion_origen_fecha:
            (c.reunion_origen_fecha as string) ?? detalle.fecha,
        } as ReunionActividadConResponsable
      })
    }
    return []
  }, [detalle])

  // Action Log general (Etapa 2) = actividades sin sección. Las de cada sección
  // (ej. Rechazos) se muestran dentro de su propia sección.
  // Los compromisos de dimensionamiento y de períodos críticos van en AMBAS: en
  // el action log general (para no perderlos: esas secciones aparecen una sola
  // vez al mes, el último día hábil y el último martes) y en su sección.
  const actividades = useMemo(
    () =>
      actividadesAll.filter(
        (a) =>
          !a.seccion ||
          a.seccion === SECCION_DIMENSIONAMIENTO ||
          a.seccion === SECCION_PERIODOS_CRITICOS ||
          // Iniciativas de Ahorro no tiene Action Log propio: las acciones
          // creadas desde sus observaciones van al general.
          a.seccion === SECCION_INICIATIVAS_AHORRO,
      ),
    [actividadesAll],
  )
  const actividadesAvanceVenta = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "avance_venta"),
    [actividadesAll],
  )
  const actividadesRechazos = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "rechazos"),
    [actividadesAll],
  )
  const actividadesSci = useMemo(
    () => actividadesAll.filter((a) => a.seccion === SECCION_SCI),
    [actividadesAll],
  )
  const actividadesFrescura = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "frescura"),
    [actividadesAll],
  )
  const actividadesSobrestock = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "sobrestock"),
    [actividadesAll],
  )
  const actividadesSla = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "sla"),
    [actividadesAll],
  )
  // Etapa 3: acciones que nacieron del Tablero de control (sección propia).
  const actividadesTablero = useMemo(
    () => actividadesAll.filter((a) => a.seccion === SECCION_TABLERO),
    [actividadesAll],
  )
  const actividadesAccCom = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "acciones_comerciales"),
    [actividadesAll],
  )
  const actividadesFlotaRuteo = useMemo(
    () => actividadesAll.filter((a) => a.seccion === SECCION_FLOTA_RUTEO),
    [actividadesAll],
  )
  const actividadesPedidosProblemas = useMemo(
    () => actividadesAll.filter((a) => a.seccion === SECCION_PEDIDOS_PROBLEMAS),
    [actividadesAll],
  )
  const actividadesRmd = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "rmd"),
    [actividadesAll],
  )
  const actividadesNps = useMemo(
    () => actividadesAll.filter((a) => a.seccion === "nps"),
    [actividadesAll],
  )
  const actividadesPeriodosCriticos = useMemo(
    () => actividadesAll.filter((a) => a.seccion === SECCION_PERIODOS_CRITICOS),
    [actividadesAll],
  )
  const actividadesDimensionamiento = useMemo(
    () => actividadesAll.filter((a) => a.seccion === SECCION_DIMENSIONAMIENTO),
    [actividadesAll],
  )

  const conteosActividades = useMemo(() => {
    const c = { no_comenzada: 0, en_curso: 0, cerrada: 0 }
    for (const a of actividades) {
      if (a.estado === "no_comenzada") c.no_comenzada++
      else if (a.estado === "en_curso") c.en_curso++
      else if (a.estado === "cerrada") c.cerrada++
    }
    return c
  }, [actividades])

  const actividadesFiltradas = useMemo(() => {
    if (filtroEstado === "todas") return actividades
    return actividades.filter((a) => a.estado === filtroEstado)
  }, [actividades, filtroEstado])

  const yaAgregadosSet = useMemo(
    () => new Set(detalle.asistentes.map((a) => a.profile_id)),
    [detalle.asistentes],
  )

  /** id de profile → nombre, para mostrar quién subió cada archivo. */
  const nombrePorProfile = useMemo(() => {
    const out: Record<string, string> = {}
    for (const r of responsables) out[r.id] = r.nombre
    for (const a of detalle.asistentes) {
      if (a.profile_nombre) out[a.profile_id] = a.profile_nombre
    }
    return out
  }, [responsables, detalle.asistentes])

  const miAsistente = useMemo(() => {
    if (!currentProfileId) return null
    return (
      detalle.asistentes.find((a) => a.profile_id === currentProfileId) ?? null
    )
  }, [detalle.asistentes, currentProfileId])

  const yaMarque = miAsistente?.presente === true
  const esAsistenteActivo = miAsistente !== null && yaMarque
  const puedeEditarTablero = puedeEditar || esAsistenteActivo

  const totalPresentes = detalle.asistentes.filter((a) => a.presente).length
  const totalAsistentes = detalle.asistentes.length

  function refrescar() {
    // Re-fetch del server component (todo el árbol de la página)
    refrescarConScroll()
  }

  async function abrirArchivo(url: string | null) {
    if (!url) return
    const result = await getSignedUrl(url)
    if ("error" in result) {
      alert(`Error abriendo archivo: ${result.error}`)
      return
    }
    window.open(result.data.url, "_blank", "noopener,noreferrer")
  }

  function handleEliminarReunion() {
    if (
      !confirm(
        `¿Eliminar la reunión del ${formatFechaCorta(
          detalle.fecha,
        )}? Esta acción no se puede deshacer.`,
      )
    ) {
      return
    }
    startTransition(async () => {
      const result = await eliminarReunion(detalle.id)
      if ("error" in result) {
        alert(`Error: ${result.error}`)
        return
      }
      router.push("/reuniones")
    })
  }

  async function handleMarcarMiAsistencia() {
    const result = await marcarMiAsistencia(detalle.id)
    if ("error" in result) {
      alert(`Error: ${result.error}`)
      return
    }
    refrescar()
  }

  return (
    <div className="space-y-5">
      <RefrescoFotos claves={fotosVencidas} />

      {/* Breadcrumb */}
      <div>
        <Link
          href="/reuniones"
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="size-4" />
          Volver a Reuniones · {tipoLabel}
        </Link>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-slate-50 p-4">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-600">
            {tipoLabel}
          </p>
          <h1 className="flex items-center gap-2 text-2xl font-bold capitalize text-slate-900">
            <Calendar className="size-6 text-slate-600" />
            {formatFechaLarga(detalle.fecha)}
          </h1>
        </div>
        {puedeEditar && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-red-600 hover:text-red-700"
            onClick={handleEliminarReunion}
          >
            <Trash2 className="mr-2 size-4" />
            Eliminar reunión
          </Button>
        )}
      </div>

      {/* ASISTENCIA — sticky en pantallas grandes */}
      <Card className="lg:sticky lg:top-2 lg:z-10">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            Asistencia
            <Badge className="border-slate-200 bg-slate-100 text-base font-semibold text-slate-800 hover:bg-slate-100">
              {totalPresentes} / {totalAsistentes} presentes
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {miAsistente && yaMarque && (
            <div className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3">
              <CheckCircle2 className="size-5 text-emerald-600" />
              <p className="text-sm font-medium text-emerald-800">
                Marcaste asistencia
              </p>
            </div>
          )}
          {miAsistente && !yaMarque && (
            <Button
              type="button"
              size="lg"
              onClick={handleMarcarMiAsistencia}
              className="w-full bg-emerald-600 text-base hover:bg-emerald-700"
            >
              <Hand className="mr-2 size-5" />
              Marcar mi asistencia
            </Button>
          )}

          {detalle.asistentes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sin asistentes registrados.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {detalle.asistentes.map((a) => (
                <AsistenteCard
                  key={a.id}
                  asistente={a}
                  puedeEditar={puedeEditar}
                  onChanged={refrescar}
                />
              ))}
            </div>
          )}

          {puedeEditar && (
            <AgregarAsistenteAdHoc
              reunionId={detalle.id}
              responsables={responsables}
              yaAgregados={yaAgregadosSet}
              onAdded={refrescar}
            />
          )}
        </CardContent>
      </Card>

      {/* Contador de 30 min para acotar la duración de la reunión de Logística
          (solo Pampeana). Estado COMPARTIDO en la DB: un editor inicia y luego
          finaliza la reunión; al finalizar queda cerrada con el tiempo final y
          nadie puede volver a iniciarlo. */}
      {!IS_MISIONES && detalle.tipo === "logistica" && (
        <ContadorReunion
          minutos={30}
          reunionId={detalle.id}
          puedeEditar={puedeEditar}
        />
      )}

      {/* ETAPA 1: SEGURIDAD — no aplica a Ventas-Logística (todo por secciones)
          ni a Presupuesto, que sólo revisa desvíos y compromisos. */}
      {detalle.tipo !== "logistica-ventas" &&
        detalle.tipo !== "presupuesto" &&
        detalle.tipo !== "iniciativas-ahorro" && (
        <EtapaSeguridad
          fechaReunion={detalle.fecha}
          currentProfileId={currentProfileId}
          currentRole={currentRole}
          puedeEditar={puedeEditar}
          // Cada reunión de área mira su propia pirámide y el total al lado;
          // Logística y Mantenimiento siguen con el total solo.
          areaFoco={
            detalle.tipo === "warehouse"
              ? "deposito"
              : detalle.tipo === "matinal-distribucion"
                ? "distribucion"
                : undefined
          }
        />
      )}

      {/* Reunión de Presupuesto: los desvíos cargados en el mes. Va arriba del
          Action Log porque es el temario: se miran los desvíos y de ahí salen
          los compromisos. */}
      {detalle.tipo === "presupuesto" && (
        <SeccionDesviosPresupuesto fechaReunion={detalle.fecha} />
      )}

      {/* 1ª Reunión de Presupuesto: costo logístico del mes cerrado ($/HL) y
          peso por ciudad. Contexto para leer los desvíos de Distribución y
          Almacén. La página no lo carga en la reunión de seguimiento. */}
      {detalle.tipo === "presupuesto" && costoLogistico && (
        <SeccionCostoLogistico data={costoLogistico} />
      )}

      {/* Reunión de Presupuesto (las dos del mes): seguimiento mensual de
          Inversiones / CAPEX. Es la rutina del DPO 5.3: qué estaba programado
          para el mes cerrado, qué se hizo y con qué desvío, qué venció y qué
          viene. Los compromisos salen al Action Log. */}
      {detalle.tipo === "presupuesto" && inversionesCapex && (
        <SeccionInversionesCapex data={inversionesCapex} />
      )}

      {/* Reunión de Iniciativas de Ahorro: las iniciativas del año con su
          ahorro y KPI. Es el temario, igual que los desvíos en Presupuesto. */}
      {detalle.tipo === "iniciativas-ahorro" && iniciativasAhorro && (
        <SeccionIniciativasAhorro
          reunionId={detalle.id}
          data={iniciativasAhorro}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* INSPECCIÓN EDILICIA — reunión mensual de Mantenimiento. La recorrida se
          completa en la app de mantenimiento; acá queda el registro de que se
          hizo, que es lo que pide el punto 1.7 del DPO. */}
      {detalle.tipo === "mantenimiento" && (
        <SeccionInspeccionEdilicia
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          puedeEditar={puedeEditar}
          responsables={responsables}
          onCompromisoCreado={refrescar}
        />
      )}

      {/* PARTICIPACIÓN CRUZADA (pilar Planeamiento: conectar Ventas y
          Operaciones). Va en todas las reuniones salvo Mantenimiento, que se
          reduce a seguridad, inspección edilicia y action log. */}
      {detalle.tipo !== "mantenimiento" && (
        <SeccionParticipacionCruzada
          reunionId={detalle.id}
          fechaReunion={detalle.fecha}
          tipoLabel={tipoLabel}
          puedeEditar={puedeEditar}
        />
      )}

      {/* Minuta y adjuntos — por ahora sólo en Presupuesto, que es la reunión
          que se arma por un tema puntual y deja un documento de lo hablado. */}
      {(detalle.tipo === "presupuesto" ||
        detalle.tipo === "iniciativas-ahorro") && (
        <SeccionArchivosReunion
          reunionId={detalle.id}
          archivos={detalle.archivos}
          puedeEditar={puedeEditar}
          nombrePorProfile={nombrePorProfile}
          onCambio={refrescar}
        />
      )}

      {/* ROTURAS EN LA CALLE — reunión Matinal Distribución (Pampeana). Lista las
          roturas reportadas por choferes y permite desarrollar un plan de acción. */}
      {!IS_MISIONES && detalle.tipo === "matinal-distribucion" && (
        <SeccionRoturasCalle
          fechaReunion={detalle.fecha}
          currentRole={currentRole}
        />
      )}

      {/* FEEDBACK DE LA GENTE — Matinal Distribución (Pampeana). Trae lo que
          cargaron los empleados desde /mi-feedback y no se trató todavía, más lo
          tratado en esta misma reunión. Cubre el punto DPO Entrega 2.2: el
          feedback tiene que TRATARSE y responderse, no sólo recibirse. */}
      {!IS_MISIONES && detalle.tipo === "matinal-distribucion" && (
        <SeccionFeedbackEmpleados
          reunionId={detalle.id}
          currentRole={currentRole}
        />
      )}

      {/* Reunión Ventas-Logística: secciones de análisis por indicador.
          Plantilla inicial: Rechazos (datos reales del día, filtrable) + su
          propio Action Log acotado a la sección. */}
      {/* Sección Avance de Venta — acumulado empresa (HL) vs objetivo del mes,
          tendencia y % avance. Trae los datos del dashboard Mercosur y los congela. */}
      {detalle.tipo === "logistica-ventas" && (
        <SeccionAvanceVenta
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          actividades={actividadesAvanceVenta}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Curva de ventas (SCI) — etapa propia: KPI 2 del TOR, evidencia de
          Planeamiento 4.3 R4.3.3 (revisar la curva de ventas / paradas todos
          los meses) y Entrega 3.1 KPI 7. Sólo Pampeana (Misiones no carga
          ventas_diarias). */}
      {!IS_MISIONES && detalle.tipo === "logistica-ventas" && (
        <SeccionSci
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          actividades={actividadesSci}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {detalle.tipo === "logistica-ventas" && (
        <SeccionRechazos
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          actividades={actividadesRechazos}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Sección Pedidos con problemas (VRL + VRC de la semana previa) */}
      {!IS_MISIONES && detalle.tipo === "logistica-ventas" && (
        <SeccionPedidosProblemas
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          reunionTipo="logistica-ventas"
          actividades={actividadesPedidosProblemas}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Sección Frescura – Vencimiento (snapshot + comparación + action log) */}
      {detalle.tipo === "logistica-ventas" && (
        <SeccionFrescura
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          actividades={actividadesFrescura}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Sección Sobrestock (snapshot + comparación + action log) */}
      {detalle.tipo === "logistica-ventas" && (
        <SeccionSobrestock
          reunionId={detalle.id}
          actividades={actividadesSobrestock}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Sección Cumplimiento de SLA (cumplimiento día a día por rango) */}
      {detalle.tipo === "logistica-ventas" && (
        <SeccionSla
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          reunionTipo="logistica-ventas"
          codigos={SLA_CODIGOS_REUNION_VENTAS_LOGISTICA}
          actividades={actividadesSla}
          responsables={responsables}
          sectoresAlmacen={sectoresAlmacen}
          vehiculos={vehiculos}
          rubrosMantenimiento={rubrosMantenimiento}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Sección Acciones comerciales (slides que pasa Ventas) */}
      {detalle.tipo === "logistica-ventas" && (
        <SeccionAccionesComerciales
          reunionId={detalle.id}
          actividades={actividadesAccCom}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Sección RMD (Rate my Delivery) — subir fotos para analizar + action log */}
      {detalle.tipo === "logistica-ventas" && (
        <SeccionGaleriaFotos
          reunionId={detalle.id}
          seccion="rmd"
          titulo="RMD (Rate my Delivery)"
          icono={Star}
          tema="violet"
          emptyHint="Sin fotos cargadas. Subí las capturas de Rate my Delivery (RMD) para analizarlas acá."
          actividades={actividadesRmd}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
          verMasHref={IS_MISIONES ? undefined : "/rmd"}
          verMasLabel="Ver RMD completo"
          capturaDia={
            IS_MISIONES ? undefined : { seccion: "rmd", fecha: detalle.fecha }
          }
        />
      )}

      {/* Sección NPS — subir fotos para analizar + action log */}
      {detalle.tipo === "logistica-ventas" && (
        <SeccionGaleriaFotos
          reunionId={detalle.id}
          seccion="nps"
          titulo="NPS"
          icono={Gauge}
          tema="sky"
          emptyHint="Sin fotos cargadas. Subí las capturas de NPS para analizarlas acá."
          actividades={actividadesNps}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
          verMasHref={IS_MISIONES ? undefined : "/nps"}
          verMasLabel="Ver NPS completo"
          capturaDia={
            IS_MISIONES ? undefined : { seccion: "nps", fecha: detalle.fecha }
          }
        />
      )}

      {/* Períodos críticos — sólo en la reunión del ÚLTIMO MARTES del mes, que
          es la revisión mensual que pide el manual DPO (R3.4.2). */}
      {detalle.tipo === "logistica-ventas" &&
        esUltimoMartesDelMes(detalle.fecha) && (
          <SeccionPeriodosCriticos
            reunionId={detalle.id}
            reunionTipo={detalle.tipo}
            fecha={detalle.fecha}
            actividades={actividadesPeriodosCriticos}
            responsables={responsables}
            puedeEditar={puedeEditar}
            onActividadesChanged={refrescar}
          />
        )}

      {/* ETAPA 2: ACTION LOG (en Ventas-Logística es el Action Log general) */}
      <Card className="border-emerald-200 bg-emerald-50/30">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="flex items-center gap-2 text-lg font-bold text-emerald-900">
            <ListTodo className="size-5 text-emerald-600" />
            {detalle.tipo === "logistica-ventas"
              ? "Action Log general"
              : "Etapa 2 — Action Log"}{" "}
            ({actividades.length})
          </CardTitle>
          {puedeEditar && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setActividadEditando(null)
                setOpenActForm(true)
              }}
            >
              <Plus className="mr-2 size-4" />
              Nueva actividad
            </Button>
          )}
        </CardHeader>
        <CardContent className="px-0">
          {actividades.length === 0 ? (
            <div className="px-4 py-6 text-center">
              <p className="text-sm text-muted-foreground">
                Sin actividades registradas.
              </p>
              {puedeEditar && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    setActividadEditando(null)
                    setOpenActForm(true)
                  }}
                >
                  <Plus className="mr-2 size-4" />
                  Crear primera
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5 border-b px-4 pb-3 text-xs">
                <span className="mr-1 font-medium text-slate-600">Estado:</span>
                <button
                  type="button"
                  onClick={() => setFiltroEstado("todas")}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs transition",
                    filtroEstado === "todas"
                      ? "border-emerald-500 bg-emerald-50 font-semibold text-emerald-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                  )}
                >
                  Todas ({actividades.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFiltroEstado("no_comenzada")}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs transition",
                    filtroEstado === "no_comenzada"
                      ? "border-slate-500 bg-slate-100 font-semibold text-slate-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                  )}
                >
                  No comenzadas ({conteosActividades.no_comenzada})
                </button>
                <button
                  type="button"
                  onClick={() => setFiltroEstado("en_curso")}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs transition",
                    filtroEstado === "en_curso"
                      ? "border-amber-500 bg-amber-50 font-semibold text-amber-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                  )}
                >
                  En curso ({conteosActividades.en_curso})
                </button>
                <button
                  type="button"
                  onClick={() => setFiltroEstado("cerrada")}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs transition",
                    filtroEstado === "cerrada"
                      ? "border-emerald-500 bg-emerald-50 font-semibold text-emerald-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                  )}
                >
                  Cerradas ({conteosActividades.cerrada})
                </button>
              </div>
              {actividadesFiltradas.length === 0 ? (
                <div className="px-4 py-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    Ninguna actividad coincide con este filtro.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => setFiltroEstado("todas")}
                  >
                    Ver todas
                  </Button>
                </div>
              ) : (
                <ul className="border-y bg-white">
                  {actividadesFiltradas.map((act) => (
                    <ActividadListItem
                      key={act.id}
                      actividad={act}
                      reunionId={detalle.id}
                      puedeEditar={puedeEditar}
                      currentProfileId={currentProfileId}
                      onEdit={() => {
                        setActividadEditando(act)
                        setOpenActForm(true)
                      }}
                      onAbrirDetalle={(estadoInicial) =>
                        setActividadDetalle({ actividad: act, estadoInicial })
                      }
                      onChanged={refrescar}
                      onAbrirArchivo={abrirArchivo}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
          {/* Tareas asignadas a operarios (Registro de tareas / Mis tareas) — solo Warehouse */}
          {detalle.tipo === "warehouse" && <TareasOperariosBloque />}
          {/* Indicadores del árbol de KPI del almacén que no llegan al gatillo — solo Warehouse */}
          {detalle.tipo === "warehouse" && <ArbolFueraDeGatilloBloque />}
        </CardContent>
      </Card>

      {/* ETAPA 3: TABLERO DE CONTROL — no aplica a Ventas-Logística (todo por
          secciones) ni a Presupuesto: no tiene indicadores configurados (mostraba
          un tablero vacío) y su temario son los desvíos. Mantenimiento tampoco:
          su temario es la inspección edilicia del mes. */}
      {detalle.tipo !== "logistica-ventas" &&
        detalle.tipo !== "presupuesto" &&
        detalle.tipo !== "iniciativas-ahorro" &&
        detalle.tipo !== "mantenimiento" && (
      <Card className="border-blue-200 bg-blue-50/30">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 text-lg font-bold text-blue-900">
            <BarChart3 className="size-5 text-blue-600" />
            Etapa 3 — Tablero de control
            {indicadoresMes && (
              <span className="text-sm font-normal capitalize text-muted-foreground">
                · {nombreMes(indicadoresMes.mes)} {indicadoresMes.anio}
              </span>
            )}
            {cargandoIndicadores && (
              <span className="text-xs font-normal text-muted-foreground">
                actualizando…
              </span>
            )}
          </CardTitle>
          <div className="flex items-center gap-2">
            {muestraActualizarDatos && puedeEditar && (
              <>
                {actualizarMsg && (
                  <span className="text-xs text-red-600">{actualizarMsg}</span>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={actualizarDatosDeposito}
                  disabled={actualizandoDatos}
                  title="Recalcula roturas, faltantes y errores de picking desde el depósito (~1 min)"
                >
                  <RefreshCw
                    className={cn(
                      "mr-2 size-4",
                      actualizandoDatos && "animate-spin",
                    )}
                  />
                  {actualizandoDatos ? "Actualizando…" : "Actualizar datos"}
                </Button>
              </>
            )}
            {muestraToggleSucursal && puedeEditar && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={sincronizarReciente}
                disabled={sincronizando}
                title="Descarga de Foxtrot los últimos 4 días"
              >
                <RefreshCw
                  className={cn("mr-2 size-4", sincronizando && "animate-spin")}
                />
                {sincronizando ? "Sincronizando…" : "Sincronizar (4 días)"}
              </Button>
            )}
            {puedeEditar && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setOpenConfigInd(true)}
              >
                <Settings className="mr-2 size-4" />
                Configurar indicadores
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="px-0">
          {muestraToggleSucursal && (
            <div className="flex flex-wrap items-center gap-1.5 border-b px-4 pb-3 text-xs">
              <span className="mr-1 font-medium text-slate-600">Sucursal:</span>
              {(
                [
                  { key: "todo", label: "Todas" },
                  { key: "eldorado", label: "Eldorado" },
                  { key: "iguazu", label: "Iguazú" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => cambiarSucursal(opt.key)}
                  disabled={cargandoIndicadores}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs transition disabled:opacity-50",
                    sucursalSel === opt.key
                      ? "border-blue-500 bg-blue-50 font-semibold text-blue-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                  )}
                >
                  {opt.label}
                </button>
              ))}
              {sucursalSel !== "todo" && (
                <span className="ml-2 text-[10px] italic text-slate-500">
                  Ausentismo se muestra siempre total
                </span>
              )}
              {syncMsg && (
                <span
                  className={cn(
                    "ml-auto text-[11px]",
                    syncMsg.startsWith("Error")
                      ? "text-red-600"
                      : "text-emerald-600",
                  )}
                >
                  {syncMsg}
                </span>
              )}
            </div>
          )}
          {indicadoresMes && indicadoresMes.indicadores.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-b px-4 pb-3 text-xs">
              <span className="mr-1 font-medium text-slate-600">Vista:</span>
              <button
                type="button"
                onClick={() => setVistaTablero("hasta_hoy")}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs transition",
                  vistaTablero === "hasta_hoy"
                    ? "border-blue-500 bg-blue-50 font-semibold text-blue-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                )}
              >
                Hasta hoy
              </button>
              {semanasDelMes.length > 1 &&
                semanasDelMes.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setVistaTablero(s.key)}
                    className={cn(
                      "rounded-md border px-2 py-1 text-xs transition",
                      vistaTablero === s.key
                        ? "border-blue-500 bg-blue-50 font-semibold text-blue-700"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              <button
                type="button"
                onClick={() => setVistaTablero("mes_completo")}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs transition",
                  vistaTablero === "mes_completo"
                    ? "border-blue-500 bg-blue-50 font-semibold text-blue-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                )}
              >
                Mes completo
              </button>
            </div>
          )}
          {!indicadoresMes ||
          indicadoresMes.indicadores.length === 0 ||
          indicadoresMes.fechas.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              Sin indicadores configurados.
              {puedeEditar && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="font-medium text-blue-600 hover:underline"
                    onClick={() => setOpenConfigInd(true)}
                  >
                    Configurar el primero
                  </button>
                </>
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-white">
                  <tr className="border-b">
                    <th className="sticky left-0 z-10 w-[160px] min-w-[160px] max-w-[160px] bg-white px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Indicador
                    </th>
                    <th className="sticky left-[160px] z-10 w-[60px] min-w-[60px] max-w-[60px] bg-white px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Unidad
                    </th>
                    <th className="sticky left-[220px] z-10 w-[60px] min-w-[60px] max-w-[60px] bg-white px-2 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Target
                    </th>
                    <th className="sticky left-[280px] z-10 w-[60px] min-w-[60px] max-w-[60px] bg-white px-2 py-2 text-right text-xs font-semibold uppercase tracking-wide text-rose-600">
                      Gatillo
                    </th>
                    <th className="sticky left-[340px] z-10 w-[70px] min-w-[70px] max-w-[70px] border-r bg-white px-2 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">
                      MTD
                    </th>
                    {fechasColumnas.map((f) => {
                      const esHoy = f === detalle.fecha
                      const dom = esFinDeSemana(f)
                      return (
                        <th
                          key={f}
                          className={cn(
                            "px-2 py-1 text-center text-xs font-medium",
                            esHoy && "bg-blue-100",
                            dom && "bg-slate-100 text-slate-400",
                          )}
                        >
                          <div className="font-semibold">{diaDelMes(f)}</div>
                          <div className="text-[9px] font-normal text-muted-foreground">
                            {diaSem(f)}
                          </div>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {indicadoresMes.indicadores.map((ind) => (
                    <tr key={ind.id} className="border-b last:border-0">
                      <td className="sticky left-0 w-[160px] min-w-[160px] max-w-[160px] bg-white px-2 py-2 align-middle text-sm font-medium text-slate-900">
                        {(() => {
                          const h = historialIndicadores[ind.id]
                          const total = h ? h.observaciones + h.acciones : 0
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                setIndicadorHistorial({
                                  id: ind.id,
                                  nombre: ind.nombre,
                                  unidad: ind.unidad,
                                  meta: ind.meta,
                                  gatillo: ind.gatillo ?? null,
                                })
                              }
                              className="flex w-full items-center gap-1 text-left hover:text-blue-700 hover:underline"
                              title={
                                total > 0
                                  ? `Ver historial: ${h!.observaciones} observaciones, ${h!.acciones} acciones${
                                      h!.acciones_abiertas > 0
                                        ? ` (${h!.acciones_abiertas} abiertas)`
                                        : ""
                                    }`
                                  : "Ver historial de observaciones y acciones"
                              }
                            >
                              <span className="min-w-0 flex-1 truncate">{ind.nombre}</span>
                              {total > 0 && (
                                <span
                                  className={cn(
                                    "inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 text-[10px] font-semibold leading-4",
                                    h!.acciones_abiertas > 0
                                      ? "border-amber-200 bg-amber-50 text-amber-800"
                                      : "border-blue-200 bg-blue-50 text-blue-800",
                                  )}
                                >
                                  <History className="size-3" />
                                  {total}
                                </span>
                              )}
                            </button>
                          )
                        })()}
                      </td>
                      <td className="sticky left-[160px] w-[60px] min-w-[60px] max-w-[60px] bg-white px-2 py-2 align-middle text-xs text-muted-foreground">
                        {ind.unidad ?? "—"}
                      </td>
                      <td className="sticky left-[220px] w-[60px] min-w-[60px] max-w-[60px] bg-white px-2 py-2 text-right align-middle text-xs tabular-nums">
                        {ind.meta == null ? "—" : formatearValor(ind.meta)}
                      </td>
                      <td className="sticky left-[280px] w-[60px] min-w-[60px] max-w-[60px] bg-white px-2 py-2 text-right align-middle text-xs tabular-nums text-rose-600">
                        {ind.gatillo == null ? "—" : formatearValor(ind.gatillo)}
                      </td>
                      <td
                        className={cn(
                          "sticky left-[340px] w-[70px] min-w-[70px] max-w-[70px] border-r px-2 py-2 text-right align-middle text-sm font-bold tabular-nums",
                          (esMatinalPampeana ? mtdMatinalClase(ind) : semaforoMensualMtd(ind)) ??
                            "bg-white text-blue-700",
                        )}
                        title={
                          !esMatinalPampeana && semaforoMensualMtd(ind)
                            ? `Acumulado del mes contra el target mensual (${ind.meta}) y el gatillo (${ind.gatillo})`
                            : undefined
                        }
                      >
                        {/* DQI: las celdas del día muestran el PPM diario; el
                            detalle por camión del mes se abre desde el MTD. */}
                        {ind.id === "auto_dqi" && ind.mtd != null ? (
                          <button
                            type="button"
                            onClick={() => setOpenDqiPatentes(true)}
                            className="underline decoration-dotted underline-offset-2 hover:text-blue-900"
                            title="Ver detalle por camión"
                          >
                            {formatearValor(ind.mtd)}
                          </button>
                        ) : ind.id === "auto_sho" && (ind.mtd ?? 0) > 0 ? (
                          /* SHO: desde el acumulado se abren todos los reportes
                             del mes hasta la fecha de la reunión — el mismo
                             corte con el que se calculó el MTD. */
                          <button
                            type="button"
                            onClick={() =>
                              setShoDetalleRango({
                                desde: indicadoresMes.fechas[0],
                                hasta: detalle.fecha,
                              })
                            }
                            className="underline decoration-dotted underline-offset-2 hover:opacity-80"
                            title="Ver los reportes del mes"
                          >
                            {formatearValor(ind.mtd!)}
                          </button>
                        ) : ind.mtd_texto != null ? (
                          ind.mtd_texto
                        ) : ind.mtd == null ? (
                          "—"
                        ) : (
                          formatearValor(ind.mtd)
                        )}
                      </td>
                      {fechasColumnas.map((f) => {
                        const cell = ind.valores[f] ?? null
                        const esHoy = f === detalle.fecha
                        const dom = esFinDeSemana(f)
                        const reunionIdEnFecha =
                          indicadoresMes.reuniones_por_fecha[f] ?? null

                        // Filas AUTO (SHO desde reportes_seguridad, Rechazos %
                        // desde rechazos+ventas_diarias): se muestran como read-only,
                        // independientemente de si hubo reunión. Sólo hasta `f <= fecha`
                        // (no anticipamos futuro).
                        // SHO muestra 0 (día sin reportes). Rechazos % usa
                        // `mostrar_cero` para que los días con 0% también se vean.
                        if (ind.auto) {
                          const valor = cell?.valor ?? null
                          // SHO: su target (20) y su gatillo (15) son MENSUALES, así
                          // que el semáforo va en la columna MTD; el día suelto es
                          // sólo el conteo de ese día y va neutro.
                          const esSho = ind.id === "auto_sho"
                          // Errores de picking: un día con datos y 0 errores
                          // se muestra como 0 (no como "—"). El "—" queda
                          // reservado a los días sin datos (valor null).
                          const esErroresPicking =
                            ind.id === "auto_errores_picking"
                          // WQI / Roturas / Faltantes: un día operativo con 0
                          // (sin roturas/faltantes ese día) se muestra como 0 y es
                          // clickeable, no "—". Así el WQI=0 deja de ser un misterio.
                          const esWqiPerdidasCero =
                            ind.id === "auto_wqi" ||
                            ind.id === "auto_roturas" ||
                            ind.id === "auto_faltantes"
                          const valorValido =
                            valor != null && Number.isFinite(valor) && f <= fechaHasta
                          const muestra =
                            valorValido &&
                            (ind.mostrar_cero || esErroresPicking || esWqiPerdidasCero
                              ? true
                              : valor! > 0)
                          const esPct = ind.unidad === "%"
                          // Color por polaridad de la meta (mejor_si). Sin meta o
                          // sin polaridad no hay contra qué comparar: el valor va
                          // NEUTRO, no rojo — pintarlo de rojo hacía que
                          // indicadores sin meta cargada (tiempo en ruta, tiempo
                          // por PDV, km, paradas no autorizadas, resecuenciado)
                          // se vieran siempre en rojo con cualquier valor.
                          let colorClass = "font-medium text-slate-700"
                          // SHO queda fuera del semáforo diario: comparar 1
                          // reporte del día contra un target de 20 del mes
                          // pintaría de rojo todos los días, incluso un mes que
                          // termina cumpliendo.
                          if (!esSho && ind.mejor_si && ind.meta != null && valor != null) {
                            const cumple =
                              ind.mejor_si === "menor"
                                ? valor <= ind.meta
                                : valor >= ind.meta
                            colorClass = cumple
                              ? "bg-emerald-50 font-semibold text-emerald-700"
                              : "bg-red-50 font-semibold text-red-700"
                          }
                          // Camiones a la calle: es un conteo neutro, no un
                          // accidente — no se pinta de rojo.
                          if (
                            ind.id === "auto_camiones_calle" ||
                            ind.id === "auto_km_recorridos" ||
                            ind.id === "auto_horas_calle"
                          ) {
                            colorClass = "font-medium text-slate-700"
                          }
                          // SHO: un día sin reportes (0) en gris
                          // neutro, para que se lean los días que sí tuvieron.
                          // Errores de picking: ídem, un 0 (día sin errores)
                          // en gris neutro y no en rojo.
                          if ((esSho || esErroresPicking) && valor === 0) {
                            colorClass = "text-slate-300"
                          }
                          // Indicadores de almacén (WQI, WNP, Productividad,
                          // Errores, Ausentismo): semáforo de 3 zonas. Verde si
                          // está mejor que el target, amarillo entre target y
                          // gatillo, rojo SOLO si está peor que el gatillo. Sin
                          // target/gatillo definidos queda neutro (el formato
                          // ya está armado para cuando se carguen los umbrales).
                          if (SEMAFORO_3_ZONAS.has(ind.id)) {
                            if (
                              ind.mejor_si &&
                              ind.meta != null &&
                              valor != null
                            ) {
                              const mejorQueTarget =
                                ind.mejor_si === "menor"
                                  ? valor <= ind.meta
                                  : valor >= ind.meta
                              if (mejorQueTarget) {
                                colorClass =
                                  "bg-emerald-50 font-semibold text-emerald-700"
                              } else if (ind.gatillo != null) {
                                const peorQueGatillo =
                                  ind.mejor_si === "menor"
                                    ? valor > ind.gatillo
                                    : valor < ind.gatillo
                                colorClass = peorQueGatillo
                                  ? "bg-red-50 font-semibold text-red-700"
                                  : "bg-amber-50 font-semibold text-amber-700"
                              } else {
                                // Sin gatillo no hay zona roja: no cumplir el
                                // target queda en amarillo.
                                colorClass =
                                  "bg-amber-50 font-semibold text-amber-700"
                              }
                            } else if (
                              !((esSho || esErroresPicking) && valor === 0)
                            ) {
                              // Sin umbrales usables: neutro (no se pinta rojo
                              // sólo por tener valor). El 0 de errores conserva
                              // su gris muted ya resuelto arriba.
                              colorClass = "font-medium text-slate-700"
                            }
                          }
                          // Checklist "X/Y": verde si todas aprobadas, ámbar
                          // si hubo algún rechazo en las liberaciones del día.
                          // Un día sin checklists (texto null) queda neutro: no
                          // hubo rechazos, simplemente no hubo actividad.
                          if (
                            ind.id === "auto_checklist" ||
                            ind.id === "auto_checklist_ae"
                          ) {
                            const m = (cell?.texto ?? "").match(/^(\d+)\/(\d+)$/)
                            colorClass = !m
                              ? "font-medium text-slate-700"
                              : m[1] === m[2]
                                ? "bg-emerald-50 font-semibold text-emerald-700"
                                : "bg-amber-50 font-semibold text-amber-700"
                          }
                          // Matinal de Distribución (Pampeana): un solo criterio
                          // para todas las filas con meta + polaridad, con la
                          // franja amarilla entre meta y gatillo. SHO va por día
                          // (meta diaria); un domingo sin reportes queda neutro.
                          if (esMatinalPampeana && valor != null) {
                            const domingo = new Date(`${f}T12:00:00Z`).getUTCDay() === 0
                            const neutroSho = esSho && (shoMensual || (valor === 0 && domingo))
                            const comparable = MATINAL_PCT_DE_TEXTO.has(ind.id)
                              ? pctDeTexto(cell?.texto)
                              : valor
                            // Bultos/HL: cada día contra su propio target
                            // (sin target —domingo, feriado— queda neutro).
                            const delDia = ind.metas_dia
                              ? ind.metas_dia[f] ?? { meta: null, gatillo: null }
                              : { meta: ind.meta, gatillo: ind.gatillo }
                            const zona = neutroSho
                              ? null
                              : zonaMatinal(comparable, delDia.meta, delDia.gatillo, ind.mejor_si)
                            if (zona) colorClass = CLASE_ZONA[zona]
                          }
                          const esRechazosPct = ind.id === "auto_rechazos_pct"
                          const esBultosVendidos = ind.id === "auto_bultos_vendidos"
                          const esHlVendidos = ind.id === "auto_hl_vendidos"
                          const esTml = ind.id === "auto_tml"
                          const esChecklist =
                            ind.id === "auto_checklist" ||
                            ind.id === "auto_checklist_ae"
                          const esKm = ind.id === "auto_km_recorridos"
                          const esHorasCalle = ind.id === "auto_horas_calle"
                          const esAperturaPicking =
                            ind.id === "auto_productividad_picking" ||
                            ind.id === "auto_errores_picking"
                          // Precisión: popover propio con los bultos del cálculo.
                          const esPrecisionPicking =
                            ind.id === "auto_precision_picking"
                          const tramoMaquinistas: MaquinistasTramo | null =
                            ind.id === "auto_maquinistas_carga"
                              ? "carga"
                              : ind.id === "auto_maquinistas_descarga"
                                ? "descarga"
                                : null
                          const esAusentismo = ind.id === "auto_ausentismo"
                          const esOB = ind.id === "auto_ocupacion_bodega"
                          const esTlp = ind.id === "auto_tlp"
                          // WQI / Roturas / Faltantes (warehouse): mismo popover de
                          // detalle del día, en dos vistas — Faltantes abre la
                          // suya (HL faltantes + qué faltó), WQI y Roturas abren
                          // la del WQI. Explica también el "WQI = 0" (día sin
                          // roturas o sin venta cargada todavía).
                          const esWqiPerdidas =
                            ind.id === "auto_wqi" ||
                            ind.id === "auto_roturas" ||
                            ind.id === "auto_faltantes"
                          // WNP: drill al detalle del día (HL vendidos, horas y
                          // de dónde salió cada hora). Avisa cuándo el día se
                          // apoyó en jornada teórica por falta de fichaje.
                          const esWnp = ind.id === "auto_wnp"
                          // KPIs de Foxtrot (matinal Pampeana): drill por día con
                          // detalle por patente. Todos los id arrancan con auto_fx_.
                          const esFoxtrotKpi = ind.id.startsWith("auto_fx_")
                          const esModulacion = ind.id.startsWith("auto_rech_modulacion")
                          // SHO: sólo tiene sentido abrir los días con reporte;
                          // el 0 no tiene nada que mostrar.
                          const esShoConReporte = esSho && (valor ?? 0) > 0
                          const clickable =
                            (esRechazosPct ||
                              esBultosVendidos ||
                              esHlVendidos ||
                              esTml ||
                              esChecklist ||
                              esKm ||
                              esHorasCalle ||
                              esAperturaPicking ||
                              esPrecisionPicking ||
                              tramoMaquinistas !== null ||
                              esAusentismo ||
                              esOB ||
                              esTlp ||
                              esWqiPerdidas ||
                              esWnp ||
                              esShoConReporte ||
                              esFoxtrotKpi ||
                              esModulacion) &&
                            muestra
                          const onCellClick = () => {
                            if (esRechazosPct) setRechazosDetalleFecha(f)
                            else if (esBultosVendidos) setVentasBultosFecha(f)
                            else if (esHlVendidos) setVentasHlFecha(f)
                            else if (esTml) setTmlDetalleFecha(f)
                            else if (esChecklist) {
                              setChecklistDetalleGrupo(
                                ind.id === "auto_checklist_ae"
                                  ? "autoelevadores"
                                  : "camiones",
                              )
                              setChecklistDetalleFecha(f)
                            }
                            else if (esKm) setKmDetalleFecha(f)
                            else if (esHorasCalle) setHorasCalleFecha(f)
                            else if (esAperturaPicking) setAperturaPickingFecha(f)
                            else if (esPrecisionPicking)
                              setPrecisionDetalle({
                                fecha: f,
                                detalle: cell?.detalle_precision ?? null,
                              })
                            else if (tramoMaquinistas)
                              setMaqMinutosDetalle({
                                fecha: f,
                                tramo: tramoMaquinistas,
                              })
                            else if (esAusentismo) setAusentismoFecha(f)
                            else if (esOB) setObDetalleFecha(f)
                            else if (esTlp) setTlpDetalleFecha(f)
                            else if (esWqiPerdidas)
                              setWqiDetalle({
                                fecha: f,
                                tipo:
                                  ind.id === "auto_faltantes"
                                    ? "faltantes"
                                    : "wqi",
                              })
                            else if (esWnp) setWnpDetalleFecha(f)
                            else if (esShoConReporte)
                              setShoDetalleRango({ desde: f, hasta: f })
                            else if (esFoxtrotKpi)
                              setFxKpiDetalle({ fecha: f, kpiId: ind.id as FoxtrotKpiId })
                            else if (esModulacion)
                              setModulacionDetalle({
                                fecha: f,
                                filtro: ind.id === "auto_rech_modulacion_exito" ? "modulados" : "todos",
                              })
                          }
                          const contenido = muestra
                            ? cell?.texto != null
                              ? cell.texto
                              : esPct
                                ? `${formatearValor(valor!)}%`
                                : formatearValor(valor!)
                            : "—"
                          // Asterisco discreto cuando el día trae una
                          // observación (ej. WNP apoyado en jornada teórica
                          // porque el reloj no registró a alguien). El texto
                          // completo sale al pasar el mouse y en el popover.
                          const obs = muestra ? (cell?.observacion ?? null) : null
                          // La precisión de picking trae observación TODOS los
                          // días (explica el cálculo): no es un aviso, así que
                          // no lleva asterisco; queda el tooltip y el clic.
                          const esObsInformativa = ind.id === "auto_precision_picking"
                          const marcaObs = obs && !esObsInformativa ? (
                            <span aria-hidden className="ml-0.5 align-super text-[0.7em] font-bold text-amber-500">
                              *
                            </span>
                          ) : null
                          return (
                            <td
                              key={f}
                              className={cn(
                                "px-2 py-1 text-center align-middle text-sm tabular-nums",
                                muestra ? colorClass : "text-slate-300",
                                esHoy && !muestra && "bg-blue-50",
                                dom && !muestra && "bg-slate-50",
                              )}
                            >
                              {clickable ? (
                                <button
                                  type="button"
                                  onClick={onCellClick}
                                  className="w-full cursor-pointer rounded px-1 py-0.5 underline-offset-2 hover:underline focus:outline-none focus:ring-1 focus:ring-blue-400"
                                  title={obs ?? "Ver detalle del día"}
                                >
                                  {contenido}
                                  {marcaObs}
                                </button>
                              ) : obs ? (
                                <span title={obs}>
                                  {contenido}
                                  {marcaObs}
                                </span>
                              ) : (
                                contenido
                              )}
                            </td>
                          )
                        }

                        // Día sin reunión (futuro o no permitido)
                        if (reunionIdEnFecha === null) {
                          return (
                            <td
                              key={f}
                              className={cn(
                                "px-2 py-1 text-center align-middle text-sm text-muted-foreground",
                                esHoy && "bg-blue-50",
                                dom && "bg-slate-50",
                              )}
                            >
                              —
                            </td>
                          )
                        }

                        // Es la reunión actual → editable inline
                        if (reunionIdEnFecha === detalle.id) {
                          return (
                            <td
                              key={f}
                              className={cn(
                                "px-1 py-1 align-middle",
                                esHoy ? "bg-blue-100" : "bg-blue-50",
                              )}
                            >
                              <ValorInput
                                indicadorId={ind.id}
                                initial={cell?.valor ?? null}
                                reunionId={detalle.id}
                                puedeEditar={puedeEditarTablero}
                                onChanged={refrescar}
                              />
                            </td>
                          )
                        }

                        // Otra reunión → read-only
                        return (
                          <td
                            key={f}
                            className={cn(
                              "px-2 py-1 text-center align-middle text-sm tabular-nums text-slate-500",
                              esHoy && "bg-blue-50",
                              dom && "bg-slate-50",
                            )}
                            title={`Cargado en otra reunión (${formatFechaCorta(f)})`}
                          >
                            {cell?.valor == null
                              ? "—"
                              : formatearValor(cell.valor)}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {indicadoresMes && indicadoresMes.indicadores.length > 0 && (
            <TableroObservaciones
              reunionId={detalle.id}
              reunionTipo={detalle.tipo}
              indicadores={indicadoresMes.indicadores.map((i) => ({
                id: i.id,
                nombre: i.nombre,
              }))}
              observaciones={observacionesTablero}
              actividades={actividadesTablero}
              responsables={responsables}
              sectoresAlmacen={sectoresAlmacen}
              vehiculos={vehiculos}
              rubrosMantenimiento={rubrosMantenimiento}
              puedeEditar={puedeEditar}
              onChanged={refrescar}
              onVerHistorial={(id) => {
                const ind = indicadoresMes.indicadores.find((i) => i.id === id)
                const obs = observacionesTablero.find((o) => o.indicador_id === id)
                setIndicadorHistorial({
                  id,
                  nombre: ind?.nombre ?? obs?.indicador_nombre ?? "Indicador",
                  unidad: ind?.unidad ?? null,
                  meta: ind?.meta ?? null,
                  gatillo: ind?.gatillo ?? null,
                })
              }}
            />
          )}
        </CardContent>
      </Card>
      )}

      {/* ETAPA 4: CUMPLIMIENTO DE SLA — los 5 SLA operativos acordados.
          Solo en la reunión de Logística (Ventas-Logística ya tiene su propia
          sección de SLA sin filtrar; Matinal no la lleva). */}
      {detalle.tipo === "logistica" && (
        <SeccionSla
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          reunionTipo={detalle.tipo}
          titulo="Etapa 4 — Cumplimiento de SLA"
          codigos={SLA_CODIGOS_REUNION_OPERATIVA}
          actividades={actividadesSla}
          responsables={responsables}
          sectoresAlmacen={sectoresAlmacen}
          vehiculos={vehiculos}
          rubrosMantenimiento={rubrosMantenimiento}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Warehouse revisa sólo los SLA que ejecuta el almacén: carga de los
          camiones de distribución y descarga de los acarreos. */}
      {!IS_MISIONES && detalle.tipo === "warehouse" && (
        <SeccionSla
          fechaReunion={detalle.fecha}
          reunionId={detalle.id}
          reunionTipo={detalle.tipo}
          titulo="SLA de carga y descarga"
          codigos={SLA_CODIGOS_REUNION_WAREHOUSE}
          actividades={actividadesSla}
          responsables={responsables}
          sectoresAlmacen={sectoresAlmacen}
          vehiculos={vehiculos}
          rubrosMantenimiento={rubrosMantenimiento}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}

      {/* Los lunes la reunión de logística suma los temas de flota y ruteo.
          Sólo Pampeana: el VRL/VRC y el módulo de mantenimiento no existen en
          Misiones, donde la flota se gestiona en Cloudfleet. */}
      {!IS_MISIONES && detalle.tipo === "logistica" && esLunes(detalle.fecha) && (
        <>
          <SeccionFlotaRuteo
            fechaReunion={detalle.fecha}
            reunionId={detalle.id}
            reunionTipo={detalle.tipo}
            actividades={actividadesFlotaRuteo}
            responsables={responsables}
            puedeEditar={puedeEditar}
            onActividadesChanged={refrescar}
          />
          <SeccionPedidosProblemas
            fechaReunion={detalle.fecha}
            reunionId={detalle.id}
            reunionTipo={detalle.tipo}
            actividades={actividadesPedidosProblemas}
            responsables={responsables}
            puedeEditar={puedeEditar}
            onActividadesChanged={refrescar}
          />
        </>
      )}

      {/* Dimensionamiento — sólo en la reunión de Logística del ÚLTIMO DÍA HÁBIL
          del mes. El manual DPO (Planeamiento 2.3, R2.3.4) pide comunicar el
          dimensionamiento a almacén y entrega dentro del mes de la ejecución:
          este es el momento natural, con los dos sectores en la misma mesa.
          Sólo Pampeana: el módulo de dimensionamiento no existe en Misiones. */}
      {!IS_MISIONES && detalle.tipo === "logistica" && esUltimoDiaHabilDelMes(detalle.fecha) && (
        <SeccionDimensionamiento
          reunionId={detalle.id}
          fechaReunion={detalle.fecha}
          actividades={actividadesDimensionamiento}
          responsables={responsables}
          puedeEditar={puedeEditar}
          onActividadesChanged={refrescar}
        />
      )}


      {/* Subdialogs */}
      <IndicadorHistorialDialog
        open={indicadorHistorial !== null}
        onOpenChange={(o) => {
          if (!o) setIndicadorHistorial(null)
        }}
        reunionTipo={detalle.tipo}
        reunionId={detalle.id}
        indicador={indicadorHistorial}
      />

      <ActividadFormDialog
        open={openActForm}
        onOpenChange={(o) => {
          setOpenActForm(o)
          if (!o) setActividadEditando(null)
        }}
        reunionId={detalle.id}
        reunionTipo={detalle.tipo}
        actividad={actividadEditando}
        responsables={responsables}
        sectoresAlmacen={sectoresAlmacen}
        vehiculos={vehiculos}
        rubrosMantenimiento={rubrosMantenimiento}
        onSaved={refrescar}
      />
      <ConfigurarIndicadoresDialog
        open={openConfigInd}
        onOpenChange={setOpenConfigInd}
        tipo={detalle.tipo}
        tipoLabel={tipoLabel}
        onSaved={refrescar}
        reunionId={detalle.id}
      />

      {actividadDetalle && (
        <DetalleActividadDialog
          key={actividadDetalle.actividad.id}
          open={true}
          onOpenChange={(o) => {
            if (!o) setActividadDetalle(null)
          }}
          actividad={actividadDetalle.actividad}
          estadoInicial={actividadDetalle.estadoInicial}
          puedeResponder={
            actividadDetalle.actividad.estado !== "cerrada" &&
            (puedeEditar ||
              (currentProfileId !== null &&
                actividadDetalle.actividad.responsable_id ===
                  currentProfileId))
          }
          onSaved={refrescar}
        />
      )}

      <RechazosDetalleDiaDialog
        open={rechazosDetalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setRechazosDetalleFecha(null)
        }}
        fecha={rechazosDetalleFecha}
      />

      <VentasDetalleDiaDialog
        open={ventasBultosFecha !== null}
        onOpenChange={(o) => {
          if (!o) setVentasBultosFecha(null)
        }}
        fecha={ventasBultosFecha}
        metrica="bultos"
      />

      <VentasDetalleDiaDialog
        open={ventasHlFecha !== null}
        onOpenChange={(o) => {
          if (!o) setVentasHlFecha(null)
        }}
        fecha={ventasHlFecha}
        metrica="hl"
      />

      <TmlDetalleDiaDialog
        open={tmlDetalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setTmlDetalleFecha(null)
        }}
        fecha={tmlDetalleFecha}
      />

      <OcupacionBodegaDetalleDiaDialog
        open={obDetalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setObDetalleFecha(null)
        }}
        fecha={obDetalleFecha}
      />

      <TlpDetalleDiaDialog
        open={tlpDetalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setTlpDetalleFecha(null)
        }}
        fecha={tlpDetalleFecha}
      />

      <ShoDetalleDiaDialog
        open={shoDetalleRango !== null}
        onOpenChange={(o) => {
          if (!o) setShoDetalleRango(null)
        }}
        rango={shoDetalleRango}
      />

      <WnpDetalleDiaDialog
        open={wnpDetalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setWnpDetalleFecha(null)
        }}
        fecha={wnpDetalleFecha}
      />

      <PrecisionPickingDetalleDiaDialog
        open={precisionDetalle !== null}
        onOpenChange={(o) => {
          if (!o) setPrecisionDetalle(null)
        }}
        fecha={precisionDetalle?.fecha ?? null}
        detalle={precisionDetalle?.detalle ?? null}
      />

      <AperturaPickingDetalleDiaDialog
        open={aperturaPickingFecha !== null}
        onOpenChange={(o) => {
          if (!o) setAperturaPickingFecha(null)
        }}
        reunionId={detalle.id}
        fecha={aperturaPickingFecha}
        puedeEditar={puedeEditarTablero}
        onChange={refrescar}
      />

      <MaquinistasMinutosDetalleDiaDialog
        open={maqMinutosDetalle !== null}
        onOpenChange={(o) => {
          if (!o) setMaqMinutosDetalle(null)
        }}
        reunionId={detalle.id}
        fecha={maqMinutosDetalle?.fecha ?? null}
        tramo={maqMinutosDetalle?.tramo ?? "carga"}
      />

      <AusentismoDetalleDiaDialog
        open={ausentismoFecha !== null}
        onOpenChange={(o) => {
          if (!o) setAusentismoFecha(null)
        }}
        fecha={ausentismoFecha}
      />

      <ChecklistDetalleDiaDialog
        open={checklistDetalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setChecklistDetalleFecha(null)
        }}
        fecha={checklistDetalleFecha}
        grupo={checklistDetalleGrupo}
      />

      <KmRecorridosDetalleDiaDialog
        open={kmDetalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setKmDetalleFecha(null)
        }}
        fecha={kmDetalleFecha}
      />

      {indicadoresMes && (
        <DqiPatentesDialog
          open={openDqiPatentes}
          onOpenChange={setOpenDqiPatentes}
          anio={indicadoresMes.anio}
          mes={indicadoresMes.mes}
        />
      )}

      <FoxtrotKpiDetalleDiaDialog
        open={fxKpiDetalle !== null}
        onOpenChange={(o) => {
          if (!o) setFxKpiDetalle(null)
        }}
        fecha={fxKpiDetalle?.fecha ?? null}
        kpiId={fxKpiDetalle?.kpiId ?? null}
      />

      <ModulacionDetalleDiaDialog
        open={modulacionDetalle !== null}
        onOpenChange={(o) => {
          if (!o) setModulacionDetalle(null)
        }}
        fecha={modulacionDetalle?.fecha ?? null}
        filtroInicial={modulacionDetalle?.filtro}
      />

      <HorasCalleDetalleDiaDialog
        open={horasCalleFecha !== null}
        onOpenChange={(o) => {
          if (!o) setHorasCalleFecha(null)
        }}
        fecha={horasCalleFecha}
      />

      <WarehousePerdidasDetalleDiaDialog
        open={wqiDetalle !== null}
        onOpenChange={(o) => {
          if (!o) setWqiDetalle(null)
        }}
        fecha={wqiDetalle?.fecha ?? null}
        tipo={wqiDetalle?.tipo}
      />

    </div>
  )
}
