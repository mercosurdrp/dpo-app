"use client"

import { useEffect, useMemo, useState } from "react"
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts"
import { CheckCircle2, Info, Truck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { RmdCliente, RmdDashboardData } from "@/actions/rmd"
import type { RmdCoberturaData } from "@/actions/rmd-cobertura"
import type { RmdPlan } from "@/actions/rmd-planes"
import type {
  GanadorSorteoRmd,
  ResumenSorteoRmd,
} from "@/actions/rmd-sorteo"
import { SyncAviso } from "@/components/sync-aviso"
import { SelectorAnio } from "@/components/selector-anio"
import { ComparativoYtd } from "@/components/comparativo-ytd"
import { metricasRmd, type ComparativoYtd as ComparativoYtdData, type RmdYtdFila } from "@/lib/ytd"
import {
  planesPorClienteFoco,
  type PlanMarcable,
} from "@/components/plan-badge"
import { ClienteModal, ClientesExplorador } from "./clientes-explorador"
import { CoberturaBloque, TASA_FOCO } from "./cobertura-bloque"
import { PlanesAccionBloque } from "./planes/planes-accion-bloque"
import { CruceNpsBloque } from "./cruce-nps-bloque"
import type { RmdCruceNpsData } from "@/actions/rmd-cruce-nps"

const MESES = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
]

const FMT_DIA = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "America/Argentina/Buenos_Aires",
})

const FMT_DIA_HORA = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Argentina/Buenos_Aires",
})

// Color del puntaje 1-5 para la distribución.
// Colores por CATEGORÍA: detractora (1-3) roja, pasiva (4) ámbar, promotora (5) verde.
const COLOR_PUNT: Record<number, string> = {
  1: "bg-red-600",
  2: "bg-red-500",
  3: "bg-red-400",
  4: "bg-amber-400",
  5: "bg-emerald-600",
}

function rmdColor(rmd: number): string {
  if (rmd >= 4.5) return "text-emerald-600"
  if (rmd >= 4) return "text-amber-600"
  return "text-red-600"
}

interface Props {
  data: RmdDashboardData
  planesIniciales: RmdPlan[]
  /** Encuestadas vs calificadas (solapa Cobertura). Null si falló la consulta. */
  cobertura: RmdCoberturaData | null
  /** Conteos y ganadores del sorteo del folleto (QR). Null si fallo la consulta. */
  resumenSorteo: ResumenSorteoRmd | null
  ganadoresSorteo: GanadorSorteoRmd[] | null
  /** Acumulado del año vs el mismo período del anterior. Null si no se pudo leer. */
  ytd: ComparativoYtdData<RmdYtdFila> | null
  /** Cruce RMD bajo × motivo logístico en NPS. Null si falló la consulta. */
  cruceNps: RmdCruceNpsData | null
}

export function RmdClient({
  data,
  planesIniciales,
  cobertura,
  resumenSorteo,
  ganadoresSorteo,
  ytd,
  cruceNps,
}: Props) {
  const { resumen, por_mes, distribucion, motivos, clientes, recuperados } =
    data

  const [tab, setTab] = useState("panel")

  // Lista viva de planes: el bloque de abajo la refresca al crear o editar uno,
  // y el explorador la usa para marcar qué clientes ya tienen plan.
  const [planes, setPlanes] = useState<RmdPlan[]>(planesIniciales)
  useEffect(() => setPlanes(planesIniciales), [planesIniciales])
  const planesPorCliente = useMemo(() => planesPorClienteFoco(planes), [planes])

  // Foco prellenado al crear un plan desde la tabla de clientes.
  const [focoPlan, setFocoPlan] = useState<{
    foco_cliente_id?: number
    foco_cliente_nombre?: string
    foco_motivo?: string
    foco_chofer?: string
  } | null>(null)
  const [abrirPlanNonce, setAbrirPlanNonce] = useState(0)

  // Clic en "Con plan" del explorador → abrir ese plan en el bloque de abajo.
  const [verPlanId, setVerPlanId] = useState<string | null>(null)
  const [verPlanNonce, setVerPlanNonce] = useState(0)

  function verPlan(plan: PlanMarcable) {
    setVerPlanId(plan.id)
    setVerPlanNonce((n) => n + 1)
  }
  // Cliente abierto en el modal de detalle desde la vitrina de recuperados.
  const [recupModal, setRecupModal] = useState<RmdCliente | null>(null)

  function planParaCliente(c: RmdCliente) {
    setFocoPlan({
      foco_cliente_id: c.cod_cliente,
      foco_cliente_nombre: c.nombre_cliente,
      foco_chofer: c.chofer ?? undefined,
    })
    setAbrirPlanNonce((n) => n + 1)
  }

  // Opciones del formulario de plan, compartidas por el panel y por la solapa
  // Cobertura (que crea y abre planes sin salir de ahí).
  // Sólo Cobertura ofrece el foco «Tasa de respuesta»: ese plan es de
  // cobertura y no entra en el tablero de planes por cliente de abajo.
  const motivosPanel = useMemo(
    () => [...new Set(motivos.map((m) => m.motivo))],
    [motivos],
  )
  const motivosPlan = useMemo(
    () => [...new Set([...motivos.map((m) => m.motivo), TASA_FOCO])],
    [motivos],
  )
  const clientesPlan = useMemo(
    () =>
      clientes.map((c) => ({
        cod_cliente: c.cod_cliente,
        nombre_cliente: c.nombre_cliente,
      })),
    [clientes],
  )
  const choferesPlan = useMemo(
    () =>
      [...new Set(clientes.map((c) => c.chofer).filter(Boolean))].sort() as string[],
    [clientes],
  )

  function abrirDetalleRecuperado(codCliente: number) {
    const c = clientes.find((x) => x.cod_cliente === codCliente)
    if (c) setRecupModal(c)
  }

  const mesesConDatos = por_mes.filter(
    (m) => m.puntuadas > 0 || m.otif_interno != null,
  )
  const chartEvolucion = mesesConDatos.map((m) => ({
    mes: MESES[m.mes - 1],
    "RMD (1-5)": m.rmd,
    Puntuadas: m.puntuadas,
    Bajas: m.detractores,
  }))
  const chartCruce = mesesConDatos.map((m) => ({
    mes: MESES[m.mes - 1],
    "RMD (1-5)": m.rmd,
    "OTIF interno %": m.otif_interno,
  }))

  const maxDist = Math.max(...distribucion.map((d) => d.cantidad), 1)
  const maxMotivo = motivos[0]?.cantidad ?? 1

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <div className="float-right ml-4">
          <SelectorAnio anio={resumen.anio} />
        </div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
          <Truck className="h-6 w-6 text-slate-500" />
          RMD — Rate My Delivery (calidad de entrega)
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Puntuación 1-5 que el cliente le pone a cada entrega (Power BI
          Quilmes), cruzada con el promotor de preventa de Chess. Toda la base
          del año {resumen.anio}.
          {resumen.actualizado_en && (
            <span className="ml-1 text-slate-400">
              Datos actualizados el{" "}
              {FMT_DIA_HORA.format(new Date(resumen.actualizado_en))} hs
              (sincronización automática todos los lunes).
            </span>
          )}
        </p>
      </div>

      <SyncAviso
        actualizadoEn={resumen.actualizado_en}
        diasSinSync={resumen.dias_sin_sync}
        fallaEn={resumen.sync_falla_en}
        fallaMotivo={resumen.sync_falla_motivo}
      />

      {ytd && (
        <ComparativoYtd
          titulo="Acumulado del año vs el año pasado"
          metricas={metricasRmd(ytd)}
          anioActual={ytd.actual.anio}
          anioAnterior={ytd.anterior.anio}
          hasta={ytd.hasta}
          sinDatos={ytd.sinDatos}
        />
      )}

      <Tabs value={tab} onValueChange={(v) => v && setTab(v)}>
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          <TabsTrigger value="panel">🚚 Panel RMD</TabsTrigger>
          <TabsTrigger value="cobertura">📨 Cobertura de encuestas</TabsTrigger>
          <TabsTrigger value="cruce-nps">🔗 Cruce con NPS</TabsTrigger>
        </TabsList>

        <TabsContent value="cruce-nps" className="mt-4">
          {cruceNps ? (
            <CruceNpsBloque data={cruceNps} />
          ) : (
            <p className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              No se pudo armar el cruce con NPS.
            </p>
          )}
        </TabsContent>

        <TabsContent value="cobertura" className="mt-4">
          {cobertura ? (
            <CoberturaBloque
              data={cobertura}
              planes={planes}
              onPlanesChange={setPlanes}
              motivos={motivosPlan}
              clientes={clientesPlan}
              choferes={choferesPlan}
              resumenSorteo={resumenSorteo}
              ganadoresSorteo={ganadoresSorteo}
            />
          ) : (
            <p className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
              Todavía no hay datos de entregas encuestadas. Se cargan en la
              sincronización de los lunes desde la base «BASE Distribuidores»
              del Power BI.
            </p>
          )}
        </TabsContent>

        <TabsContent value="panel" className="mt-4 space-y-6">

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase text-slate-500">
              RMD acumulado {resumen.anio}
            </p>
            <p
              className={`text-3xl font-bold ${
                resumen.rmd != null ? rmdColor(resumen.rmd) : "text-slate-900"
              }`}
            >
              {resumen.rmd != null ? resumen.rmd.toFixed(2) : "—"}
              <span className="text-base font-normal text-slate-400"> /5</span>
            </p>
            <p className="mt-1 text-xs text-slate-500">
              promedio de todas las entregas
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase text-slate-500">
              Entregas puntuadas
            </p>
            <p className="text-3xl font-bold text-slate-900">
              {resumen.rmd_respuestas.toLocaleString("es-AR")}
            </p>
            <p className="mt-1 text-xs text-slate-500">en el año</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase text-slate-500">
              Detractoras · Pasivas · Promotoras
            </p>
            <div className="mt-1 space-y-0.5 text-sm">
              <p className="flex items-baseline justify-between">
                <span className="text-slate-500">Detractoras (1-3)</span>
                <span className="font-bold text-red-600">
                  {resumen.detractores.toLocaleString("es-AR")}
                  <span className="ml-1 text-xs font-normal text-slate-400">
                    {resumen.pct_detractores != null
                      ? `${resumen.pct_detractores.toFixed(1)}%`
                      : ""}
                  </span>
                </span>
              </p>
              <p className="flex items-baseline justify-between">
                <span className="text-slate-500">Pasivas (4)</span>
                <span className="font-bold text-amber-600">
                  {resumen.pasivos.toLocaleString("es-AR")}
                  <span className="ml-1 text-xs font-normal text-slate-400">
                    {resumen.pct_pasivos != null
                      ? `${resumen.pct_pasivos.toFixed(1)}%`
                      : ""}
                  </span>
                </span>
              </p>
              <p className="flex items-baseline justify-between">
                <span className="text-slate-500">Promotoras (5)</span>
                <span className="font-bold text-emerald-600">
                  {resumen.promotores.toLocaleString("es-AR")}
                  <span className="ml-1 text-xs font-normal text-slate-400">
                    {resumen.pct_promotores != null
                      ? `${resumen.pct_promotores.toFixed(1)}%`
                      : ""}
                  </span>
                </span>
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase text-slate-500">
              Clientes que puntuaron
            </p>
            <p className="text-3xl font-bold text-slate-900">
              {resumen.clientes.toLocaleString("es-AR")}
            </p>
            <p className="mt-1 text-xs text-slate-500">distintos en el año</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs font-medium uppercase text-slate-500">
              Última puntuación
            </p>
            <p className="text-xl font-bold text-slate-900">
              {resumen.ultima_puntuacion
                ? FMT_DIA.format(new Date(resumen.ultima_puntuacion))
                : "—"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              señal temprana entre encuestas NPS
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Evolución mensual + Cruce */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Evolución mensual del RMD
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartEvolucion}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="mes" tick={{ fontSize: 12 }} />
                  <YAxis
                    yAxisId="cant"
                    orientation="right"
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis
                    yAxisId="rmd"
                    domain={[1, 5]}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip />
                  <Legend />
                  <Bar
                    yAxisId="cant"
                    dataKey="Puntuadas"
                    fill="#cbd5e1"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    yAxisId="cant"
                    dataKey="Bajas"
                    fill="#ef4444"
                    radius={[3, 3, 0, 0]}
                  />
                  <Line
                    yAxisId="rmd"
                    type="monotone"
                    dataKey="RMD (1-5)"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Cruce RMD × OTIF interno
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartCruce}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="mes" tick={{ fontSize: 12 }} />
                  <YAxis
                    yAxisId="pct"
                    domain={[0, 100]}
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis
                    yAxisId="rmd"
                    orientation="right"
                    domain={[1, 5]}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip />
                  <Legend />
                  <Line
                    yAxisId="pct"
                    type="monotone"
                    dataKey="OTIF interno %"
                    stroke="#0ea5e9"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                  <Line
                    yAxisId="rmd"
                    type="monotone"
                    dataKey="RMD (1-5)"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              RMD = Rate My Delivery (Power BI Quilmes). OTIF interno = 1 −
              bultos rechazados ÷ bultos entregados (tabla de rechazos propia).
              Cuando el RMD baja con el OTIF, la brecha es de nivel de servicio
              en la entrega.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Distribución 1-5 + Motivos */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Distribución de puntuaciones
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {[...distribucion].reverse().map((d) => (
              <div key={d.puntuacion} className="flex items-center gap-2">
                <div className="w-28 shrink-0 text-right text-sm font-semibold text-slate-700">
                  {d.puntuacion}
                  <span className="ml-1 text-xs font-normal text-slate-400">
                    {d.puntuacion === 5
                      ? "Promotora"
                      : d.puntuacion === 4
                        ? "Pasiva"
                        : "Detractora"}
                  </span>
                </div>
                <div className="h-6 flex-1 rounded bg-slate-100">
                  <div
                    className={`flex h-6 items-center rounded ${
                      COLOR_PUNT[d.puntuacion]
                    } px-1.5 text-[11px] font-medium text-white`}
                    style={{
                      width: `${Math.max((d.cantidad / maxDist) * 100, 3)}%`,
                    }}
                  >
                    {d.cantidad > 0 ? d.cantidad.toLocaleString("es-AR") : ""}
                  </div>
                </div>
                <div className="w-12 shrink-0 text-right text-xs text-slate-500">
                  {d.pct.toFixed(1)}%
                </div>
              </div>
            ))}
            <p className="pt-2 text-xs text-slate-500">
              Cantidad de entregas por cada puntuación (1 = peor, 5 = mejor).
              Detractora = 1-3 · Pasiva = 4 · Promotora = 5.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Motivos de baja puntuación
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {motivos.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">
                Sin motivos registrados.
              </p>
            ) : (
              motivos.map((m) => (
                <div key={m.motivo} className="flex items-center gap-2">
                  <div className="w-48 truncate text-sm font-medium text-slate-700">
                    {m.motivo}
                  </div>
                  <div className="h-5 flex-1 rounded bg-slate-100">
                    <div
                      className="flex h-5 items-center rounded bg-red-400/80 px-1.5 text-[11px] font-medium text-white"
                      style={{
                        width: `${Math.max(
                          (m.cantidad / maxMotivo) * 100,
                          8,
                        )}%`,
                      }}
                    >
                      {m.cantidad.toLocaleString("es-AR")}
                    </div>
                  </div>
                </div>
              ))
            )}
            <p className="pt-2 text-xs text-slate-500">
              Motivos que el cliente marcó al puntuar bajo una entrega (texto del
              Power BI de Quilmes).
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Explorador de toda la base */}
      <ClientesExplorador
        anio={resumen.anio}
        clientes={clientes}
        planes={planes}
        onCrearPlan={planParaCliente}
        onVerPlan={verPlan}
      />

      {/* Clientes recuperados: puntuaron bajo (1-3) y volvieron al máximo (5) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            Clientes que se recuperaron
            <Badge
              variant="outline"
              className="border-emerald-200 bg-emerald-100 text-emerald-800"
            >
              {recuperados.length}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="border-t pt-4">
          <p className="mb-3 text-xs text-slate-500">
            Tuvieron una puntuación baja (1-3) y en una entrega posterior
            volvieron a puntuar 5. Su última puntuación es la máxima. Clic en un
            cliente para ver todo su historial de puntuaciones.
          </p>
          {recuperados.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">
              Todavía no hay clientes recuperados.
            </p>
          ) : (
            <div className="space-y-1">
              <div className="grid grid-cols-12 items-center gap-2 px-2 pb-1 text-xs font-medium uppercase text-slate-500">
                <span className="col-span-5">Cliente</span>
                <span className="col-span-3">Chofer</span>
                <span className="col-span-2 text-center">Antes</span>
                <span className="col-span-2 text-center">Ahora</span>
              </div>
              {recuperados.map((r) => (
                <div
                  key={r.cod_cliente}
                  role="button"
                  tabIndex={0}
                  onClick={() => abrirDetalleRecuperado(r.cod_cliente)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ")
                      abrirDetalleRecuperado(r.cod_cliente)
                  }}
                  className="grid cursor-pointer grid-cols-12 items-start gap-2 rounded-md border border-emerald-100 bg-emerald-50/40 px-2 py-1.5 text-left text-sm transition-colors hover:border-emerald-300 hover:bg-emerald-50"
                >
                  <span className="col-span-5 min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-slate-800">
                        {r.nombre_cliente}
                      </span>
                      {r.tuvo_plan && (
                        <Badge
                          variant="outline"
                          className="shrink-0 border-blue-200 bg-blue-100 text-[10px] text-blue-800"
                        >
                          Con plan
                        </Badge>
                      )}
                    </span>
                    <span className="block truncate text-xs text-slate-400">
                      #{r.cod_cliente} · {r.localidad ?? "—"}
                    </span>
                  </span>
                  <span className="col-span-3 min-w-0 truncate text-xs text-slate-700">
                    {r.chofer ?? "—"}
                  </span>
                  <span className="col-span-2 text-center">
                    <Badge
                      variant="outline"
                      className="border-red-200 bg-red-100 text-red-800"
                    >
                      {r.punt_antes}
                    </Badge>
                    <span className="mt-0.5 block text-[10px] text-slate-400">
                      {FMT_DIA.format(new Date(r.fecha_antes))}
                    </span>
                    {r.motivo_antes && (
                      <span className="mt-0.5 block text-[10px] leading-tight text-slate-500">
                        {r.motivo_antes}
                      </span>
                    )}
                  </span>
                  <span className="col-span-2 text-center">
                    <Badge
                      variant="outline"
                      className="border-emerald-200 bg-emerald-100 text-emerald-800"
                    >
                      {r.punt_ahora}
                    </Badge>
                    <span className="mt-0.5 block text-[10px] text-slate-400">
                      {FMT_DIA.format(new Date(r.fecha_ahora))}
                    </span>
                    {r.motivo_ahora && (
                      <span className="mt-0.5 block text-[10px] leading-tight text-slate-500">
                        {r.motivo_ahora}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Planes de acción sobre RMD */}
      <PlanesAccionBloque
        planesIniciales={planes}
        onPlanesChange={setPlanes}
        verPlanId={verPlanId}
        verPlanNonce={verPlanNonce}
        motivos={motivosPanel}
        clientes={clientesPlan}
        choferes={choferesPlan}
        focoInicial={focoPlan}
        abrirNonce={abrirPlanNonce}
      />

      {/* Nota */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
            Sobre el RMD
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-slate-700">
          <p>
            El <span className="font-semibold">RMD (Rate My Delivery)</span> es
            la puntuación 1-5 que el cliente le pone a cada entrega vía BEES. Es
            la <span className="font-semibold">señal más temprana</span> de la
            experiencia de entrega: llega entrega por entrega, sin esperar la
            encuesta NPS trimestral.
          </p>
          <p>
            Acá se ve <span className="font-semibold">toda la base</span>:
            distribución de puntuaciones, motivos de las bajas, evolución
            mensual, cruce con el OTIF interno y el explorador cliente por
            cliente. Para cada cliente con RMD bajo se
            puede abrir un{" "}
            <span className="font-semibold">plan de acción</span> con
            responsable, seguimiento y evidencia, y medir si el RMD mejora.
          </p>
        </CardContent>
      </Card>
        </TabsContent>
      </Tabs>

      {/* Detalle del cliente abierto desde la vitrina de recuperados */}
      {recupModal && (
        <ClienteModal
          anio={resumen.anio}
          cliente={recupModal}
          planesCliente={planesPorCliente.get(recupModal.cod_cliente) ?? []}
          onClose={() => setRecupModal(null)}
          onVerPlan={verPlan}
          onCrearPlan={(c) => {
            setRecupModal(null)
            planParaCliente(c)
          }}
        />
      )}
    </div>
  )
}
