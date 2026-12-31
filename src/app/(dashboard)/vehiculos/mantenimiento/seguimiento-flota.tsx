"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Gauge,
  Plus,
  Trash2,
  Wrench,
} from "lucide-react"
import { KpiCard, type EstadoKpi } from "./_components/kpi-card"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts"
import { DpoSeccionCinta } from "./_components/dpo-badge"
import { usePaletaViz } from "./_components/paleta-viz"
import { TooltipBarras } from "./_components/tooltip-barras"
import {
  registrarIndisponibilidad,
  eliminarIndisponibilidad,
} from "@/actions/mantenimiento-vehiculos"
import type {
  DiaRuteo,
  FlotaIndisponibilidad,
  MantenimientoRealizado,
} from "@/types/database"
import {
  MANTENIMIENTO_ESTADO_LABELS,
  MANTENIMIENTO_SISTEMA_LABELS,
} from "@/types/database"
import {
  TARGET_DISP,
  calcularDisponibilidadMes,
  calcularDisponibilidadPeriodo,
  calcularDisponibilidadRango,
  etiquetaOt,
  flotaDeRuta,
  ruteoSetDe,
  type EstadoDiaFlota as Estado,
  type ParadaFlota,
  type ParadaPeriodo,
  type UnidadFlota,
} from "@/lib/vehiculos/disponibilidad-flota"

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
]
const fmtMesLargo = (ym: string) => {
  const [y, m] = ym.split("-")
  return `${MESES[Number(m) - 1] ?? m} ${y}`
}
/** Un período es un año entero ("2026") o un mes ("2026-10"). */
const esAnio = (periodo: string) => periodo.length === 4
const fmtPeriodo = (periodo: string) =>
  esAnio(periodo) ? `año ${periodo}` : fmtMesLargo(periodo)
/** Valor del item que abre los dos campos de fecha. No es un periodo real. */
const OPCION_RANGO = "__rango"
const pad = (n: number) => String(n).padStart(2, "0")
const hoyISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const fmtFecha = (f: string | null) =>
  !f ? "—" : f.slice(0, 10).split("-").reverse().join("/")
/** Fecha+hora de entrada/salida de taller (ISO). */
const fmtFechaHora = (f: string | null) =>
  !f ? "—" : `${fmtFecha(f.slice(0, 10))} ${f.slice(11, 16)}`
const fmtMoney = (v: number) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(v)

const TIPO_OT_LABEL: Record<"preventivo" | "correctivo" | "proactivo", string> = {
  preventivo: "Preventivo",
  correctivo: "Correctivo",
  proactivo: "Proactivo",
}

const CAUSA_LABEL: Record<ParadaFlota["causa"], string> = {
  PMC: "Parado por correctivo",
  PMP: "Parado por preventivo",
  IND: "Indisponible (no mantenimiento)",
}
const CAUSA_BADGE: Record<ParadaFlota["causa"], string> = {
  PMC: "border-destructive/30 bg-destructive/10 text-destructive",
  PMP: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400",
  IND: "border-border bg-muted text-muted-foreground",
}

/**
 * Lo que se está mirando en el detalle de una parada: de qué unidad es y, si se
 * entró por el calendario, qué día se clickeó.
 */
type DetalleParada = {
  dominio: string
  modelo: string | null
  parada: ParadaFlota
  /** Día del calendario. null = se abrió desde la tabla de paradas. */
  dia: string | null
}

/**
 * Los trabajos de una OT, en texto. La tarea del plan se nombra con el catálogo
 * (`tareasById`); sin catálogo —la pantalla de Vehículos no lo trae— se la
 * saltea en vez de poner "Tarea del plan", así el lugar lo ocupa la observación
 * de la OT, que sí dice algo.
 */
function trabajosDeOt(
  ot: NonNullable<ParadaFlota["ot"]>,
  tareasById?: Map<string, { nombre: string }>
): string[] {
  return ot.tareas
    .map((t) => (t.tareaId ? tareasById?.get(t.tareaId)?.nombre ?? null : t.descripcion))
    .filter((x): x is string => Boolean(x && x.trim()))
}

interface Props {
  mantenimientos: MantenimientoRealizado[]
  unidades: UnidadFlota[]
  diasRuteo: DiaRuteo[]
  indisponibilidades: FlotaIndisponibilidad[]
  puedeEditar: boolean
  /** Catálogo de tareas del plan: para nombrar los trabajos de la OT. */
  tareasById?: Map<string, { nombre: string }>
  /**
   * Abre la OT completa (la ficha con repuestos, facturas y evidencia). Lo pasa
   * la pantalla de Mantenimiento, que tiene ese diálogo; sin él el detalle de la
   * parada igual muestra la OT, pero sin el botón para abrirla entera.
   */
  onVerOt?: (otId: string) => void
}

export function SeguimientoFlota({
  mantenimientos,
  unidades,
  diasRuteo,
  indisponibilidades,
  puedeEditar,
  tareasById,
  onVerOt,
}: Props) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const refresh = () => startTransition(() => router.refresh())
  /**
   * Abre en "Por día": el calendario pinta cada día de cada unidad con su color
   * (ruteó, correctivo, preventivo, indisponible) y se lee de un vistazo —qué
   * día paró cada camión—, mientras que "Por mes" son totales que hay que
   * interpretar. Los cuatro KPI están arriba de las dos vistas, así que el
   * porcentaje del mes se sigue viendo igual.
   */
  const [vista, setVista] = useState<"mes" | "dia">("dia")
  /** Parada abierta en el detalle (click en un día parado o en la tabla). */
  const [detalle, setDetalle] = useState<DetalleParada | null>(null)

  const flota = useMemo(() => flotaDeRuta(unidades), [unidades])

  /**
   * Meses que ofrece el filtro: TODOS los del historial, del más viejo con dato
   * hasta el actual, sin huecos.
   *
   * Antes la lista eran los meses que tenían OT o indisponibilidad cargada, y un
   * mes sin ninguna de las dos quedaba afuera del selector: justamente el mes en
   * que la flota no paró nunca —el 100 % de disponibilidad— no se podía mirar.
   */
  const meses = useMemo(() => {
    const conDato: string[] = [hoyISO().slice(0, 7)]
    for (const m of mantenimientos) {
      if (m.fecha) conDato.push(m.fecha.slice(0, 7))
      if (m.fuera_servicio_desde) conDato.push(m.fuera_servicio_desde.slice(0, 7))
    }
    for (const i of indisponibilidades) conDato.push(i.fecha_desde.slice(0, 7))

    const desde = conDato.reduce((a, b) => (b < a ? b : a))
    const hasta = conDato.reduce((a, b) => (b > a ? b : a)) // una OT programada puede caer el mes que viene
    const out: string[] = []
    let y = Number(desde.slice(0, 4))
    let m = Number(desde.slice(5, 7))
    for (let i = 0; i < 600; i++) {
      const ym = `${y}-${pad(m)}`
      out.push(ym)
      if (ym >= hasta) break
      m++
      if (m > 12) { m = 1; y++ }
    }
    return out.reverse()
  }, [mantenimientos, indisponibilidades])

  /**
   * Lo que ofrece el filtro: cada año entero y abajo sus meses, del más nuevo
   * al más viejo. El año estaba faltando y era la pregunta más natural —"¿cómo
   * venimos en 2026?"—: había que ir mes por mes y sumar a mano.
   *
   * 🚨 Un año se ofrece SÓLO si hay días ruteados para todos sus meses. El
   * ruteo es la base del cálculo —define los días laborales y gana sobre
   * cualquier parada— y la página lo trae desde enero del año anterior
   * (`ventanaRuteoDesde`), así que un año más viejo mostraría una utilización
   * casi en cero por falta de dato, no porque los camiones no hayan salido. Un
   * acumulado que miente es peor que no tenerlo.
   */
  const primerMesConRuteo = useMemo(() => {
    let min: string | null = null
    for (const d of diasRuteo) {
      const ym = d.fecha.slice(0, 7)
      if (min == null || ym < min) min = ym
    }
    return min
  }, [diasRuteo])

  const opciones = useMemo(() => {
    const out: string[] = []
    let anioPrevio = ""
    for (const ym of meses) {
      const anio = ym.slice(0, 4)
      if (anio !== anioPrevio) {
        anioPrevio = anio
        if (primerMesConRuteo && `${anio}-01` >= primerMesConRuteo) out.push(anio)
      }
      out.push(ym)
    }
    return out
  }, [meses, primerMesConRuteo])

  /**
   * Rango libre de fechas. Cuando está puesto manda sobre el mes/año elegido:
   * es el período que se está mirando. `null` = se está mirando un mes o un año.
   */
  const [rango, setRango] = useState<{ desde: string; hasta: string } | null>(null)
  /** Primer día con ruteo cargado: el `min` de los dos campos de fecha. */
  const primerDiaConRuteo = useMemo(() => {
    let min: string | null = null
    for (const d of diasRuteo) if (min == null || d.fecha < min) min = d.fecha
    return min
  }, [diasRuteo])

  const [mesSel, setMesSel] = useState<string>(meses[0] ?? hoyISO().slice(0, 7))
  // `opciones` está ordenado del más nuevo al más viejo: el anterior es el que sigue.
  const iMes = opciones.indexOf(mesSel)
  const mesAnterior = iMes >= 0 ? opciones[iMes + 1] : undefined
  const mesSiguiente = iMes > 0 ? opciones[iMes - 1] : undefined
  /** Meses que entran en el período elegido (uno, o los del año). */
  const mesesDelPeriodo = useMemo(
    () => (esAnio(mesSel) ? meses.filter((ym) => ym.startsWith(mesSel)) : [mesSel]),
    [mesSel, meses]
  )
  const paleta = usePaletaViz()

  /**
   * El calendario día a día no existe para un año ni para un rango de varios
   * meses: sus columnas son los días del mes. En esos casos se pasa solo a
   * "Por mes" —totales, que sí se pueden acumular— en vez de una grilla vacía.
   */
  const elegirPeriodo = (p: string) => {
    if (p === OPCION_RANGO) {
      // Arranca en el mes en curso: es el rango que casi siempre se quiere
      // ajustar, y deja los dos campos con algo válido desde el primer click.
      setRango({ desde: `${hoyISO().slice(0, 7)}-01`, hasta: hoyISO() })
      setVista("mes")
      return
    }
    setRango(null)
    setMesSel(p)
    if (esAnio(p)) setVista("mes")
  }

  /**
   * Mueve un extremo del rango sin dejar que se cruce con el otro: al correr el
   * "desde" más allá del "hasta", el otro extremo lo sigue en vez de rechazar la
   * fecha. Un rango invertido daría cero días sin decir por qué.
   */
  const moverRango = (extremo: "desde" | "hasta", valor: string) => {
    if (!valor) return
    const base = rango ?? { desde: valor, hasta: valor }
    const next = { ...base, [extremo]: valor }
    if (next.desde > next.hasta) {
      if (extremo === "desde") next.hasta = valor
      else next.desde = valor
    }
    setRango(next)
    // Estirar el rango a dos meses deja el calendario sin grilla posible: se
    // pasa a "Por mes" acá, porque la pestaña deshabilitada no se cierra sola y
    // quedaba mostrando la grilla de otro período.
    if (next.desde.slice(0, 7) !== next.hasta.slice(0, 7)) setVista("mes")
  }

  const periodoLabel = rango
    ? `del ${fmtFecha(rango.desde)} al ${fmtFecha(rango.hasta)}`
    : fmtPeriodo(mesSel)
  /** El calendario sólo se puede dibujar sobre un mes. */
  const sinCalendario = rango
    ? rango.desde.slice(0, 7) !== rango.hasta.slice(0, 7)
    : esAnio(mesSel)

  // Set de días ruteados: "DOMINIO|YYYY-MM-DD"
  const ruteoSet = useMemo(() => ruteoSetDe(diasRuteo), [diasRuteo])

  const calc = useMemo(
    () =>
      rango
        ? calcularDisponibilidadRango(
            rango.desde,
            rango.hasta,
            flota,
            mantenimientos,
            indisponibilidades,
            ruteoSet,
            hoyISO()
          )
        : esAnio(mesSel)
          ? calcularDisponibilidadPeriodo(
              mesesDelPeriodo,
              flota,
              mantenimientos,
              indisponibilidades,
              ruteoSet,
              hoyISO()
            )
          : calcularDisponibilidadMes(
              mesSel,
              flota,
              mantenimientos,
              indisponibilidades,
              ruteoSet,
              hoyISO()
            ),
    [rango, mesSel, mesesDelPeriodo, mantenimientos, indisponibilidades, flota, ruteoSet]
  )

  /** Mes que dibuja el calendario: con él, el número de columna es una fecha. */
  const mesDelCalendario = rango ? rango.desde.slice(0, 7) : mesSel

  const colorPct = (pct: number | null, target = TARGET_DISP) =>
    pct == null
      ? "text-muted-foreground"
      : pct >= target
        ? "text-emerald-600 dark:text-emerald-400"
        : pct >= 90
          ? "text-amber-600 dark:text-amber-400"
          : "text-destructive"

  // Pastilla de color para el % (disponibilidad).
  const pillDisp = (pct: number | null) =>
    pct == null
      ? "bg-muted text-muted-foreground"
      : pct >= TARGET_DISP
        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        : pct >= 90
          ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
          : "bg-destructive/10 text-destructive"

  // Estado del KPI de disponibilidad: el target es el del cálculo (TARGET_DISP).
  const estadoDisp: EstadoKpi =
    calc.flotaDisp == null
      ? "neutro"
      : calc.flotaDisp >= TARGET_DISP
        ? "ok"
        : calc.flotaDisp >= 95
          ? "alerta"
          : "critico"

  // Los cuadraditos del calendario son una leyenda cromática deliberada: los
  // colores del semáforo se mantienen; el resto va a tokens.
  const claseDia = (est: Estado | undefined, fueraPeriodo: boolean) =>
    fueraPeriodo
      ? "bg-muted"
      : est === "PMC"
        ? "bg-red-500"
        : est === "PMP"
          ? "bg-amber-400"
          : est === "IND"
            ? "bg-slate-500"
            : est === "DRT"
              ? "bg-emerald-500"
              : est === "DSP"
                ? "bg-sky-300"
                : "border border-dashed border-border bg-card" // LIB (no laboral)

  // Sólo las unidades que estuvieron paradas: una barra en cero por camión sano
  // llena el gráfico de filas vacías y esconde a los tres que importan.
  const paradasPorUnidad = useMemo(
    () =>
      calc.filas
        .filter((f) => f.pmc + f.pmp + f.ind > 0)
        .map((f) => ({
          dominio: f.dominio,
          pmc: f.pmc,
          pmp: f.pmp,
          ind: f.ind,
          parado: f.parado,
        }))
        .sort((a, b) => b.parado - a.parado || a.dominio.localeCompare(b.dominio)),
    [calc.filas]
  )

  /**
   * Los cuatro KPI de arriba eran tarjetas mudas. Ahora cada una abre la vista
   * donde ese número se ve unidad por unidad y baja hasta el cuadro: el detalle
   * puede estar en la otra solapa, por eso el scroll espera al render.
   */
  const irA = (v: "mes" | "dia", anclaId: string) => {
    setVista(v)
    requestAnimationFrame(() => {
      document.getElementById(anclaId)?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
  }

  // 🚨 Con un rango puesto se filtra por el rango, no por `mesSel`: el mes
  // seguía siendo el último elegido en el desplegable, así que el cuadro de
  // abajo listaba las indisponibilidades de un mes que no se estaba mirando.
  // Alcanza con que la indisponibilidad PISE el período: una parada del 28/09
  // al 03/10 es parte de lo que explica octubre.
  const indDelMes = useMemo(
    () =>
      indisponibilidades
        .filter((i) =>
          rango
            ? i.fecha_desde <= rango.hasta && i.fecha_hasta >= rango.desde
            : i.fecha_desde.startsWith(mesSel) || i.fecha_hasta.startsWith(mesSel)
        )
        .sort((a, b) => b.fecha_desde.localeCompare(a.fecha_desde)),
    [indisponibilidades, mesSel, rango]
  )

  return (
    <Tabs
      value={vista}
      onValueChange={(v) => setVista(v as "mes" | "dia")}
      className="gap-6"
    >
      <DpoSeccionCinta seccionId="seguimiento" />

      {/* Controles.
          El mes se cambia con las flechas o con la lista. Las flechas no son un
          adorno: la lista se abre con el mes elegido encima del botón, y más de
          una vez el click volvió a caer sobre ese mismo mes —se elegía de nuevo
          el mes que ya estaba y parecía que el filtro no hacía nada—. Con «/» un
          click es un mes, sin ambigüedad. */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">Período</p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => mesAnterior && elegirPeriodo(mesAnterior)}
              disabled={!!rango || !mesAnterior}
              title={rango ? "Elegí un mes para volver a moverte de a uno" : "Mes anterior"}
              aria-label="Mes anterior"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Select
              value={rango ? OPCION_RANGO : mesSel}
              onValueChange={(v) => v && elegirPeriodo(v)}
            >
              <SelectTrigger className="w-44 capitalize">
                <SelectValue />
              </SelectTrigger>
              {/* alignItemWithTrigger=false: la lista baja debajo del botón como
                  un desplegable normal, en vez de abrirse encima con el mes
                  actual tapando el botón. */}
              <SelectContent alignItemWithTrigger={false}>
                {opciones.map((p) =>
                  esAnio(p) ? (
                    <SelectItem key={p} value={p} className="font-medium">
                      Todo {p}
                    </SelectItem>
                  ) : (
                    <SelectItem key={p} value={p} className="capitalize">
                      {fmtMesLargo(p)}
                    </SelectItem>
                  )
                )}
                {/* Último de la lista: es la opción que se usa de a ratos, y
                    arriba taparía los meses, que son el caso normal. */}
                <SelectItem value={OPCION_RANGO}>Rango de fechas…</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => mesSiguiente && elegirPeriodo(mesSiguiente)}
              disabled={!!rango || !mesSiguiente}
              title={rango ? "Elegí un mes para volver a moverte de a uno" : "Mes siguiente"}
              aria-label="Mes siguiente"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>

          {/* Los dos campos aparecen sólo con el rango puesto: ocupan lugar y el
              90 % de las veces lo que se mira es un mes. El tope es hoy —el
              futuro no se puede exigir— y el piso, el primer día con ruteo
              cargado: antes de eso no hay con qué calcular. */}
          {rango && (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="disp-desde" className="text-xs text-muted-foreground">
                  Desde
                </Label>
                <Input
                  id="disp-desde"
                  type="date"
                  className="h-8 w-[9.5rem]"
                  value={rango.desde}
                  min={primerDiaConRuteo ?? undefined}
                  max={hoyISO()}
                  onChange={(e) => moverRango("desde", e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="disp-hasta" className="text-xs text-muted-foreground">
                  Hasta
                </Label>
                <Input
                  id="disp-hasta"
                  type="date"
                  className="h-8 w-[9.5rem]"
                  value={rango.hasta}
                  min={primerDiaConRuteo ?? undefined}
                  max={hoyISO()}
                  onChange={(e) => moverRango("hasta", e.target.value)}
                />
              </div>
              <p className="pb-1.5 text-xs text-muted-foreground">
                {calc.diasPeriodo} {calc.diasPeriodo === 1 ? "día" : "días"} ·{" "}
                {calc.diasLaborales} laborales
              </p>
            </div>
          )}
        </div>
        <TabsList>
          {/* El calendario es por día del mes: con un año elegido —o un rango
              que cruza meses— no hay grilla posible, así que la pestaña queda
              deshabilitada y dice por qué. */}
          <TabsTrigger
            value="dia"
            disabled={sinCalendario}
            title={sinCalendario ? "El calendario se mira de a un mes" : undefined}
          >
            <CalendarDays aria-hidden /> Por día
          </TabsTrigger>
          <TabsTrigger value="mes">
            <Gauge aria-hidden /> Por mes
          </TabsTrigger>
        </TabsList>
      </div>

      {/* KPIs — cada uno lleva al cuadro donde ese número se abre por unidad */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard
          label="Disponibilidad de flota"
          valor={calc.flotaDisp == null ? null : `${calc.flotaDisp.toFixed(1)}%`}
          sub={`${periodoLabel} · objetivo ${TARGET_DISP}% · click para verla por unidad`}
          estado={estadoDisp}
          dpo="2.1"
          onClick={() => irA("mes", "tabla-disp-unidad")}
        />
        <KpiCard
          label="Utilización de flota"
          valor={calc.flotaUtil == null ? null : `${calc.flotaUtil.toFixed(1)}%`}
          sub={`${periodoLabel} · ruteados ÷ días laborales disp. · click para verla por unidad`}
          dpo="2.1"
          onClick={() => irA("mes", "tabla-disp-unidad")}
        />
        <KpiCard
          label="Camiones con paradas"
          valor={calc.camionesConParada}
          sub={`de ${calc.filas.length} unidades · click para ver cuáles`}
          onClick={() =>
            irA("mes", paradasPorUnidad.length > 0 ? "paradas-por-unidad" : "tabla-disp-unidad")
          }
        />
        <KpiCard
          label="Días laborales"
          valor={calc.diasLaborales}
          sub={`de ${calc.diasPeriodo} del período · click para ver el calendario`}
          onClick={() => irA("dia", "calendario-disp")}
        />
      </div>

      <TabsContent value="mes" className="space-y-6">
        {paradasPorUnidad.length > 0 && (
          <Card id="paradas-por-unidad">
            <CardHeader className="pb-3">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                Días fuera de servicio por unidad
                <span className="text-sm font-normal capitalize text-muted-foreground">
                  · {periodoLabel}
                </span>
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                El largo de la barra es el total de días parado y cada tramo
                dice por qué: el preventivo es parada planificada y no se lee
                igual que la rotura.
              </p>
            </CardHeader>
            <CardContent>
              <div
                style={{
                  height: Math.max(200, paradasPorUnidad.length * 38 + 60),
                }}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={paradasPorUnidad}
                    layout="vertical"
                    margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
                    barCategoryGap="28%"
                  >
                    <CartesianGrid
                      horizontal={false}
                      className="stroke-border"
                      strokeOpacity={0.5}
                    />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fontSize: 11 }}
                      className="fill-muted-foreground"
                    />
                    <YAxis
                      type="category"
                      dataKey="dominio"
                      width={84}
                      tick={{ fontSize: 11 }}
                      className="fill-muted-foreground"
                    />
                    <RTooltip
                      cursor={{ className: "fill-muted", opacity: 0.4 }}
                      content={<TooltipBarras totalLabel="Días parado" sufijo=" d" />}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      dataKey="pmc"
                      stackId="dias"
                      name="Correctivo"
                      fill={paleta.paradas.correctivo}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="pmp"
                      stackId="dias"
                      name="Preventivo"
                      fill={paleta.paradas.preventivo}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="ind"
                      stackId="dias"
                      name="Indisponible"
                      fill={paleta.paradas.indisponible}
                      radius={[0, 4, 4, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        )}

        <Card id="tabla-disp-unidad">
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              Disponibilidad y utilización por unidad
              <span className="text-sm font-normal capitalize text-muted-foreground">
                · {periodoLabel}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="rounded-l-md px-3 py-2">Unidad</th>
                  <th className="px-2">Modelo</th>
                  <th className="px-2 text-center">Año</th>
                  <th className="px-2 text-right">Días</th>
                  <th className="px-2 text-right text-destructive">Correctivo</th>
                  <th className="px-2 text-right text-amber-600 dark:text-amber-400">Preventivo</th>
                  <th className="px-2 text-right">Indisp.</th>
                  <th className="px-2 text-right text-emerald-600 dark:text-emerald-400">Ruteó</th>
                  <th className="px-2 text-right">% Disp.</th>
                  <th className="rounded-r-md px-3 text-right">% Util.</th>
                </tr>
              </thead>
              <tbody>
                {calc.filas.map((f, i) => (
                  <tr
                    key={f.dominio}
                    className={cn("border-b last:border-0", i % 2 === 1 && "bg-muted/40")}
                  >
                    <td className="px-3 py-2 font-semibold text-foreground">{f.dominio}</td>
                    <td className="px-2 text-muted-foreground">{f.modelo || "—"}</td>
                    <td className="px-2 text-center tabular-nums text-muted-foreground">{f.anio ?? "—"}</td>
                    <td className="px-2 text-right tabular-nums text-muted-foreground">{f.diasPeriodo}</td>
                    <td className="px-2 text-right tabular-nums text-destructive">{f.pmc || "—"}</td>
                    <td className="px-2 text-right tabular-nums text-amber-600 dark:text-amber-400">{f.pmp || "—"}</td>
                    <td className="px-2 text-right tabular-nums text-muted-foreground">{f.ind || "—"}</td>
                    <td className="px-2 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{f.drt || "—"}</td>
                    <td className="px-2 text-right">
                      <span
                        className={cn(
                          "inline-block rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                          pillDisp(f.pctDisp)
                        )}
                      >
                        {f.pctDisp == null ? "—" : `${f.pctDisp.toFixed(1)}%`}
                      </span>
                    </td>
                    <td className="px-3 text-right font-medium tabular-nums text-foreground">
                      {f.pctUtil == null ? "—" : `${f.pctUtil.toFixed(0)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Leyendas />
          </CardContent>
        </Card>

        <ParadasConOt
          paradas={calc.paradas}
          periodoLabel={periodoLabel}
          tareasById={tareasById}
          onVer={setDetalle}
        />
      </TabsContent>

      <TabsContent value="dia">
        <Card id="calendario-disp">
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              Calendario de disponibilidad
              <span className="text-sm font-normal capitalize text-muted-foreground">
                · {periodoLabel}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="text-xs">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="sticky left-0 bg-card px-2 py-1 text-left">Unidad</th>
                  {Array.from({ length: calc.diasDelMes }, (_, i) => i + 1).map((d) => (
                    <th key={d} className="w-6 px-0 text-center font-normal">{d}</th>
                  ))}
                  <th className="px-2 text-right">% Disp.</th>
                </tr>
              </thead>
              <tbody>
                {calc.filas.map((f) => (
                  <tr key={f.dominio}>
                    <td
                      className="sticky left-0 bg-card px-2 py-0.5 font-medium whitespace-nowrap"
                      title={[f.modelo, f.anio].filter(Boolean).join(" · ")}
                    >
                      {f.dominio}
                      {(f.modelo || f.anio) && (
                        <span className="ml-1 font-normal text-muted-foreground">
                          {f.modelo ?? ""}{f.anio ? ` ${f.anio}` : ""}
                        </span>
                      )}
                    </td>
                    {Array.from({ length: calc.diasDelMes }, (_, i) => i + 1).map((d) => {
                      const est = f.porDia.get(d)
                      // Fuera del período = el día no tiene estado. Sirve igual
                      // para el mes en curso (los días que no pasaron) y para un
                      // rango que arranca a mitad de mes, donde "d > diasPeriodo"
                      // pintaba los días equivocados.
                      const fuera = !f.porDia.has(d)
                      const txt =
                        fuera ? "—"
                          : est === "PMC" ? "parado (correctivo)"
                            : est === "PMP" ? "parado (preventivo)"
                              : est === "IND" ? "indisponible"
                                : est === "DRT" ? "disponible y ruteó"
                                  : est === "DSP" ? "disponible sin uso"
                                    : "día no laboral"
                      // La parada que dejó la unidad fuera ese día, con su OT:
                      // es lo que hace demostrable el cuadradito rojo.
                      const parada = f.paradaPorDia.get(d)
                      const detalleTxt = parada
                        ? `${parada.ot ? ` · ${etiquetaOt(parada.ot)}` : ""}` +
                          `${parada.ot?.taller ? ` · ${parada.ot.taller}` : ""}` +
                          `${parada.motivo ? ` · ${parada.motivo.slice(0, 90)}` : ""}` +
                          " — click para ver la OT"
                        : ""
                      const titulo = `${f.dominio} · día ${d}: ${txt}${detalleTxt}`
                      return (
                        <td key={d} className="p-px">
                          {parada ? (
                            <button
                              type="button"
                              title={titulo}
                              aria-label={titulo}
                              onClick={() =>
                                setDetalle({
                                  dominio: f.dominio,
                                  modelo: f.modelo,
                                  parada,
                                  dia: `${mesDelCalendario}-${pad(d)}`,
                                })
                              }
                              className={cn(
                                "block h-5 w-6 cursor-pointer rounded-sm ring-offset-1 ring-offset-card transition hover:ring-2 hover:ring-foreground/50 focus-visible:ring-2 focus-visible:ring-foreground/50 focus-visible:outline-none",
                                claseDia(est, fuera)
                              )}
                            />
                          ) : (
                            <div className={cn("h-5 w-6 rounded-sm", claseDia(est, fuera))}
                              title={titulo} />
                          )}
                        </td>
                      )
                    })}
                    <td className={cn("px-2 text-right font-semibold tabular-nums", colorPct(f.pctDisp))}>
                      {f.pctDisp == null ? "—" : `${Math.round(f.pctDisp)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Leyendas />
          </CardContent>
        </Card>

        <ParadasConOt
          paradas={calc.paradas}
          periodoLabel={periodoLabel}
          tareasById={tareasById}
          onVer={setDetalle}
        />
      </TabsContent>

      {/* Indisponibilidades (no mantenimiento) */}
      <IndisponibilidadSection
        unidades={flota}
        items={indDelMes}
        puedeEditar={puedeEditar}
        onChange={refresh}
      />

      {detalle && (
        <DetalleParadaDialog
          detalle={detalle}
          tareasById={tareasById}
          onVerOt={onVerOt}
          onClose={() => setDetalle(null)}
        />
      )}
    </Tabs>
  )
}

/**
 * Las paradas del período con la OT que las respalda. Es la evidencia del
 * calendario puesta en filas: cada cuadradito rojo o ámbar tiene acá su N° de
 * OT, su taller y el trabajo que se hizo, así la parada se puede demostrar sin
 * salir de la pantalla. Las IND no tienen OT —no son de mantenimiento— y van
 * con el motivo que se cargó a mano.
 */
function ParadasConOt({
  paradas,
  periodoLabel,
  tareasById,
  onVer,
}: {
  paradas: ParadaPeriodo[]
  periodoLabel: string
  tareasById?: Map<string, { nombre: string }>
  onVer: (d: DetalleParada) => void
}) {
  if (paradas.length === 0) return null
  const dias = paradas.reduce((a, p) => a + p.dias, 0)
  const sinOt = paradas.filter((p) => p.causa !== "IND" && !p.ot).length
  return (
    <Card id="paradas-con-ot">
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <FileText className="size-4 text-muted-foreground" aria-hidden />
          Paradas del período y su OT
          <span className="text-sm font-normal capitalize text-muted-foreground">
            · {periodoLabel}
          </span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Una fila por parada que descontó días de disponibilidad, con la orden
          de trabajo que la explica. Los días son los que el calendario pintó: si
          la unidad ruteó igual, ese día no figura.
          {sinOt > 0 && ` ${sinOt} parada${sinOt === 1 ? "" : "s"} sin N° de OT cargado.`}
        </p>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-3 py-2">Unidad</th>
              <th className="px-2 py-2">Causa</th>
              <th className="px-2 py-2">Desde</th>
              <th className="px-2 py-2">Hasta</th>
              <th className="px-2 py-2 text-right">Días</th>
              <th className="px-2 py-2">OT</th>
              <th className="px-2 py-2">Taller</th>
              <th className="px-3 py-2">Trabajo / motivo</th>
            </tr>
          </thead>
          <tbody>
            {paradas.map((pa, i) => {
              const trabajos = pa.ot ? trabajosDeOt(pa.ot, tareasById) : []
              const detalleTxt =
                trabajos.join(" · ") || pa.ot?.observaciones || pa.motivo || "—"
              return (
                <tr
                  key={`${pa.dominio}-${pa.causa}-${pa.desde}-${pa.ot?.id ?? i}`}
                  className={cn(
                    "cursor-pointer border-b border-border/50 hover:bg-muted/50",
                    i % 2 === 1 && "bg-muted/20"
                  )}
                  onClick={() =>
                    onVer({
                      dominio: pa.dominio,
                      modelo: pa.modelo,
                      parada: pa,
                      dia: null,
                    })
                  }
                  title="Ver el detalle de la parada y su OT"
                >
                  <td className="px-3 py-2 font-semibold whitespace-nowrap text-foreground">
                    {pa.dominio}
                    {pa.modelo && (
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        {pa.modelo}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <Badge variant="outline" className={cn("text-xs", CAUSA_BADGE[pa.causa])}>
                      {pa.causa}
                    </Badge>
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap tabular-nums text-muted-foreground">
                    {fmtFecha(pa.desde)}
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap tabular-nums text-muted-foreground">
                    {pa.abierta ? "sin retorno" : fmtFecha(pa.hasta)}
                  </td>
                  <td className="px-2 py-2 text-right font-medium tabular-nums">{pa.dias}</td>
                  <td className="px-2 py-2 whitespace-nowrap font-medium tabular-nums">
                    {pa.causa === "IND" ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      etiquetaOt(pa.ot)
                    )}
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap text-muted-foreground">
                    {pa.ot?.taller || "—"}
                  </td>
                  <td className="max-w-80 px-3 py-2 text-xs text-muted-foreground">
                    <span className="line-clamp-2">{detalleTxt}</span>
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="text-xs text-muted-foreground">
              <td className="px-3 py-2" colSpan={4}>
                {paradas.length} {paradas.length === 1 ? "parada" : "paradas"}
              </td>
              <td className="px-2 py-2 text-right font-semibold tabular-nums">{dias}</td>
              <td colSpan={3} className="px-2 py-2">
                días fuera de servicio en el período
              </td>
            </tr>
          </tfoot>
        </table>
      </CardContent>
    </Card>
  )
}

/** La parada de un día con su OT: lo que se muestra para justificarla. */
function DetalleParadaDialog({
  detalle,
  tareasById,
  onVerOt,
  onClose,
}: {
  detalle: DetalleParada
  tareasById?: Map<string, { nombre: string }>
  onVerOt?: (otId: string) => void
  onClose: () => void
}) {
  const { dominio, modelo, parada, dia } = detalle
  const ot = parada.ot
  const trabajos = ot ? trabajosDeOt(ot, tareasById) : []
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {dominio}
            {modelo && (
              <span className="text-sm font-normal text-muted-foreground">{modelo}</span>
            )}
            <Badge variant="outline" className={cn("text-xs", CAUSA_BADGE[parada.causa])}>
              {CAUSA_LABEL[parada.causa]}
            </Badge>
          </DialogTitle>
          <DialogDescription>
            {dia ? `${fmtFecha(dia)} · ` : ""}
            parada del {fmtFecha(parada.desde)}{" "}
            {parada.abierta
              ? "— sin fecha de retorno (la OT sigue abierta)"
              : `al ${fmtFecha(parada.hasta)}`}
          </DialogDescription>
        </DialogHeader>

        {ot ? (
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Wrench className="size-4 text-muted-foreground" aria-hidden />
                <span className="text-base font-semibold tabular-nums">{etiquetaOt(ot)}</span>
                <Badge variant="outline" className="text-xs">
                  {TIPO_OT_LABEL[ot.tipo]}
                </Badge>
                <Badge variant="outline" className="text-xs">
                  {MANTENIMIENTO_ESTADO_LABELS[ot.estado]}
                </Badge>
                {ot.esServiceGeneral && (
                  <Badge variant="outline" className="text-xs">
                    Service general
                  </Badge>
                )}
                {ot.auxilioRuta && (
                  <Badge variant="outline" className={cn("text-xs", CAUSA_BADGE.PMC)}>
                    Auxilio en ruta
                  </Badge>
                )}
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <Dato k="Fecha de la OT" v={fmtFecha(ot.fecha)} />
                <Dato k="Taller" v={ot.taller || "—"} />
                <Dato
                  k="Sistema"
                  v={ot.sistema ? MANTENIMIENTO_SISTEMA_LABELS[ot.sistema] : "—"}
                />
                <Dato k="Costo" v={ot.costo == null ? "—" : fmtMoney(ot.costo)} />
                <Dato k="Entrada al taller" v={fmtFechaHora(ot.entradaTaller)} />
                <Dato k="Salida del taller" v={fmtFechaHora(ot.salidaTaller)} />
                {ot.numeroFactura && <Dato k="Factura" v={ot.numeroFactura} />}
              </dl>
            </div>

            <div>
              <p className="text-xs font-semibold text-muted-foreground">Trabajo realizado</p>
              {trabajos.length > 0 ? (
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                  {trabajos.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              ) : ot.tareas.length > 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  {ot.tareas.length}{" "}
                  {ot.tareas.length === 1 ? "tarea del plan" : "tareas del plan"} de
                  mantenimiento (se listan en la ficha de la OT).
                </p>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">
                  Sin tareas cargadas en la OT.
                </p>
              )}
              {ot.observaciones && (
                <p className="mt-2 text-sm whitespace-pre-wrap text-muted-foreground">
                  {ot.observaciones}
                </p>
              )}
            </div>

            {ot.evidenciaUrls.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground">Evidencia</p>
                <div className="mt-1 flex flex-wrap gap-3">
                  {ot.evidenciaUrls.map((url, i) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sm text-sky-600 hover:underline dark:text-sky-400"
                    >
                      <ExternalLink className="size-3.5" aria-hidden /> Archivo {i + 1}
                    </a>
                  ))}
                </div>
              </div>
            )}

            {onVerOt && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onVerOt(ot.id)
                  onClose()
                }}
              >
                <FileText aria-hidden /> Ver la OT completa
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm">
              Parada que <strong>no es de mantenimiento</strong>: se cargó a mano
              en «Indisponibilidades», así que no tiene OT.
            </p>
            <p className="text-sm text-muted-foreground">
              Motivo: {parada.motivo || "sin motivo cargado"}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Dato({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className="font-medium text-foreground">{v}</dd>
    </div>
  )
}

function Leyendas() {
  return (
    <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
      <Leyenda clase="bg-emerald-500" txt="Disponible y ruteó (DRT)" />
      <Leyenda clase="bg-sky-300" txt="Disponible sin uso (DSP)" />
      <Leyenda clase="bg-red-500" txt="Parado correctivo (PMC)" />
      <Leyenda clase="bg-amber-400" txt="Parado preventivo (PMP)" />
      <Leyenda clase="bg-slate-500" txt="Indisponible (IND)" />
      <Leyenda clase="border border-dashed border-border bg-card" txt="Día no laboral (no cuenta utilización)" />
      <Leyenda clase="bg-muted" txt="Fuera del período" />
      <span className="text-muted-foreground/80">
        Los días parados (rojo, ámbar y gris) se pueden clickear: abren la OT que
        dejó la unidad fuera de servicio.
      </span>
    </div>
  )
}

function Leyenda({ clase, txt }: { clase: string; txt: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn("size-3 rounded-sm", clase)} />
      <span>{txt}</span>
    </span>
  )
}

function IndisponibilidadSection({
  unidades, items, puedeEditar, onChange,
}: {
  unidades: UnidadFlota[]
  items: FlotaIndisponibilidad[]
  puedeEditar: boolean
  onChange: () => void
}) {
  const [abrir, setAbrir] = useState(false)
  const [dominio, setDominio] = useState("")
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")
  const [motivo, setMotivo] = useState("")
  const [saving, setSaving] = useState(false)

  const guardar = async () => {
    setSaving(true)
    const res = await registrarIndisponibilidad({
      dominio, fecha_desde: desde, fecha_hasta: hasta, motivo,
    })
    setSaving(false)
    if ("error" in res) { toast.error(res.error); return }
    toast.success("Indisponibilidad registrada")
    setDominio(""); setDesde(""); setHasta(""); setMotivo(""); setAbrir(false)
    onChange()
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 pb-3">
        <CardTitle className="text-base">
          Indisponibilidades sin mantenimiento (IND)
        </CardTitle>
        {puedeEditar && (
          <Button variant="outline" size="sm" onClick={() => setAbrir((v) => !v)}>
            <Plus className="mr-1 size-4" /> Registrar
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Paradas que NO son de mantenimiento (sin chofer, siniestro, documentación, etc.).
          Cuentan como no disponible, aparte de las órdenes de trabajo.
        </p>

        {abrir && puedeEditar && (
          <div className="grid grid-cols-2 gap-3 rounded-md border border-border bg-muted p-3 sm:grid-cols-4">
            <div className="sm:col-span-1">
              <Label className="text-xs text-muted-foreground">Unidad</Label>
              <Select value={dominio} onValueChange={(v) => v && setDominio(v)}>
                <SelectTrigger><SelectValue placeholder="Dominio" /></SelectTrigger>
                <SelectContent>
                  {unidades.map((u) => (
                    <SelectItem key={u.dominio} value={u.dominio}>{u.dominio}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Desde</Label>
              <Input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Hasta</Label>
              <Input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Motivo</Label>
              <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="ej. sin chofer" />
            </div>
            <div className="sm:col-span-4 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setAbrir(false)}>Cancelar</Button>
              <Button size="sm" onClick={guardar} disabled={saving || !dominio || !desde || !hasta}>
                {saving ? "Guardando…" : "Guardar"}
              </Button>
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin indisponibilidades registradas en el mes.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2">Unidad</th>
                <th>Desde</th>
                <th>Hasta</th>
                <th>Motivo</th>
                {puedeEditar && <th className="w-10" />}
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="border-b last:border-0">
                  <td className="py-2 font-medium">{i.dominio}</td>
                  <td className="text-muted-foreground">{fmtFecha(i.fecha_desde)}</td>
                  <td className="text-muted-foreground">{fmtFecha(i.fecha_hasta)}</td>
                  <td className="text-muted-foreground">{i.motivo || "—"}</td>
                  {puedeEditar && (
                    <td className="text-right">
                      <Button
                        variant="ghost" size="icon"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        onClick={async () => {
                          const res = await eliminarIndisponibilidad({ id: i.id })
                          if ("error" in res) toast.error(res.error)
                          else { toast.success("Eliminada"); onChange() }
                        }}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  )
}
