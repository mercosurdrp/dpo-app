"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button, buttonVariants } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Truck, Scissors, Clock,
  ShieldCheck, PackageX, Info, Eye, Download, Route, Camera,
  Search, X, Copy,
} from "lucide-react"
import { CortesRegistradosPanel } from "./cortes-registrados-panel"
import { toast } from "sonner"
import { registrarCorte, type PriorizacionData, type VrlMes } from "@/actions/priorizacion-entrega"
import type { FueraRutaDia, FueraRutaRegistro } from "@/actions/fuera-ruta"
import type { MarcaAlerta } from "@/actions/alertas-pedidos"
import { CLUSTER_LABELS } from "@/actions/clusterizacion-tipos"
import type { FilaPriorizada } from "@/lib/priorizacion/score"

const pct = (w: number) => `${Math.round(w * 100)}%`

const money = (n: number) =>
  "$" + Math.round(n).toLocaleString("es-AR", { maximumFractionDigits: 0 })

/**
 * Fila ya resuelta (entra/sale) que se muestra en la tabla. `orden_corte` es la
 * posición CONTADA DESDE ABAJO: 1 = el primero a reprogramar. Es sólo para mostrar;
 * a la base va `posicion` (1 = el mejor), que es lo que guarda el histórico de cortes.
 */
type FilaVista = FilaPriorizada & { entra: boolean; cae_por_volumen: boolean; orden_corte: number }

/** Columnas que se pueden ordenar haciendo clic en su encabezado. */
type ColOrden =
  | "posicion" | "nombre" | "cluster" | "bultos" | "hl" | "monto"
  | "comportamiento" | "rmd" | "score" | "estado"
type Dir = "desc" | "asc"

/**
 * Orden de la tabla. UN solo criterio por defecto: el ORDEN DE CORTE, de menor a
 * mayor score —arriba el primero a reprogramar, abajo el mejor— (pedido de Sebastián
 * 22/12/2026; antes había tres vistas armadas y ninguna seguía el score de punta a
 * punta). Clic en una columna ordena por ella sólo para leer; no cambia el corte.
 */
type Orden = { tipo: "corte" } | { tipo: "col"; col: ColOrden; dir: Dir }

/** Valor comparable de la columna. `null` = sin dato: va al fondo en los dos sentidos. */
function valorCol(f: FilaVista, col: ColOrden): number | string | null {
  switch (col) {
    case "posicion": return f.orden_corte
    case "nombre": return f.nombre ?? `Cliente ${f.id_cliente}`
    case "cluster": return f.cluster ? CLUSTER_LABELS[f.cluster] : null
    case "bultos": return f.bultos
    case "hl": return f.hl
    case "monto": return f.monto
    case "comportamiento": return f.comportamiento
    case "rmd": return f.rmd_prom
    case "score": return f.score
    case "estado": return f.entra ? 0 : 1   // de mayor a menor = los que se caen arriba
  }
}

/** Ordena una copia de las filas según el criterio elegido. NO altera el corte. */
function ordenarFilas(filas: FilaVista[], orden: Orden): FilaVista[] {
  const arr = [...filas]
  if (orden.tipo === "col") {
    const signo = orden.dir === "desc" ? -1 : 1
    return arr.sort((a, b) => {
      const va = valorCol(a, orden.col)
      const vb = valorCol(b, orden.col)
      if (va === null || vb === null) {
        if (va === null && vb === null) return 0
        return va === null ? 1 : -1
      }
      if (typeof va === "string" && typeof vb === "string") {
        return signo * va.localeCompare(vb, "es-AR")
      }
      return signo * ((va as number) - (vb as number))
    })
  }
  // Orden de corte: `filas` viene de mayor a menor prioridad (intocables primero),
  // así que invertirla deja arriba al primero a reprogramar y abajo al mejor.
  return arr.reverse()
}

/** Encabezado que ordena la tabla al clic. Primer clic: de mayor a menor. */
function HeadOrden({
  col, orden, onOrden, align = "left", className, children,
}: {
  col: ColOrden
  orden: Orden
  onOrden: (o: Orden) => void
  align?: "left" | "right" | "center"
  className?: string
  children: React.ReactNode
}) {
  const activa = orden.tipo === "col" && orden.col === col
  const dir = activa ? orden.dir : null
  const justify =
    align === "right" ? "w-full justify-end" : align === "center" ? "w-full justify-center" : ""
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onOrden({ tipo: "col", col, dir: dir === "desc" ? "asc" : "desc" })}
        title={dir === "desc" ? "Ordenado de mayor a menor — clic para invertir" : "Ordenar de mayor a menor"}
        className={`group inline-flex items-center gap-1 hover:text-foreground ${justify} ${
          activa ? "font-semibold text-foreground" : ""
        }`}
      >
        {children}
        {dir === "desc" ? (
          <ArrowDown className="h-3.5 w-3.5" />
        ) : dir === "asc" ? (
          <ArrowUp className="h-3.5 w-3.5" />
        ) : (
          <ArrowUpDown className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-40" />
        )}
      </button>
    </TableHead>
  )
}

/** Color del RMD (1-5): verde ok, rojo el que puntúa bajo. null = sin dato. */
function colorRmd(v: number | null): string {
  if (v === null) return "text-muted-foreground"
  if (v >= 4.5) return "text-emerald-700"
  if (v >= 4) return "text-amber-700"
  return "text-red-700 font-semibold"
}

/** Color del comportamiento: verde impecable → rojo el que hace perder el viaje. */
function colorComportamiento(c: number): string {
  if (c >= 95) return "bg-emerald-100 text-emerald-800"
  if (c >= 80) return "bg-lime-100 text-lime-800"
  if (c >= 60) return "bg-amber-100 text-amber-800"
  if (c >= 40) return "bg-orange-100 text-orange-800"
  return "bg-red-100 text-red-800"
}

export function PriorizacionClient({
  data, vrl, fueraRuta, alertas,
}: {
  data: PriorizacionData
  vrl: VrlMes[]
  fueraRuta: FueraRutaDia
  alertas: MarcaAlerta[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  /** Cupo de bultos por ciudad. Vacío = no hay corte: entran todos. */
  const [cupos, setCupos] = useState<Record<string, string>>({})
  /** Clientes que el usuario sacó/rescató a mano (override de la línea). */
  const [forzados, setForzados] = useState<Record<number, "entra" | "sale">>({})
  /** Orden de la tabla dentro de cada ciudad (vista armada o columna clickeada). */
  const [orden, setOrden] = useState<Orden>({ tipo: "corte" })
  /** Vista previa de los reprogramados (modal) antes de bajar el PDF. */
  const [preview, setPreview] = useState(false)
  /** Confirmación del corte, donde se escribe el comentario. */
  const [confirmar, setConfirmar] = useState(false)
  /** Comentario del corte: por qué se cortó así. Va a la base y al PDF. */
  const [nota, setNota] = useState("")
  /** Búsqueda de cliente por nombre o código, CRUZANDO todas las ciudades. */
  const [busqueda, setBusqueda] = useState("")
  /** Solapa abierta. Controlada para poder saltar a la ciudad de un resultado. */
  const [tab, setTab] = useState<string>("")
  /** Cliente al que se saltó desde la búsqueda: se resalta hasta que se toca otra cosa. */
  const [resaltado, setResaltado] = useState<number | null>(null)
  /** Bloque del histórico de cortes, plegado por defecto. */
  const [verCortes, setVerCortes] = useState(false)

  const setCupo = (ciudad: string, v: string) =>
    setCupos((p) => ({ ...p, [ciudad]: v }))

  /** Registro fuera de ruta del día por cliente FACTURADO, para marcar la fila del ranking. */
  const fueraRutaPorCliente = useMemo(() => {
    const m = new Map<number, FueraRutaRegistro>()
    for (const f of fueraRuta.filas) if (f.cod_cliente != null) m.set(f.cod_cliente, f)
    return m
  }, [fueraRuta.filas])

  /** Alertas del pedido (duplicado / cantidad atípica) por cliente: sólo marcan la fila. */
  const alertaPorCliente = useMemo(
    () => new Map(alertas.map((a) => [a.id_cliente, a])),
    [alertas],
  )

  /** Aplica el cupo de cada ciudad + los overrides manuales. */
  const ciudades = useMemo(() => {
    return data.ciudades.map((c) => {
      const cupo = Number(cupos[c.ciudad] ?? "")
      const hayCupo = Number.isFinite(cupo) && cupo > 0
      let acum = 0
      // 🚨 El corte (entra/sale) se resuelve SIEMPRE en orden de prioridad (score),
      //    sin importar cómo después se ordene la tabla en pantalla.
      const filas: FilaVista[] = c.filas.map((f) => {
        const forzado = forzados[f.id_cliente]
        let entra = !hayCupo || f.intocable
        if (hayCupo && !f.intocable) entra = acum + f.bultos <= cupo
        if (forzado) entra = forzado === "entra"
        if (entra) acum += f.bultos
        const cae_por_volumen =
          hayCupo && !entra && !forzado && f.comportamiento >= 80 && f.bultos > cupo * 0.1
        return { ...f, entra, cae_por_volumen, orden_corte: c.filas.length - f.posicion + 1 }
      })
      const dentro = filas.filter((f) => f.entra)
      const fuera = filas.filter((f) => !f.entra)
      return {
        ...c, filas, hayCupo, cupo,
        bultos_dentro: dentro.reduce((a, f) => a + f.bultos, 0),
        cortados: fuera.length,
        bultos_cortados: fuera.reduce((a, f) => a + f.bultos, 0),
        hl_cortados: fuera.reduce((a, f) => a + f.hl, 0),
        monto_cortado: fuera.reduce((a, f) => a + f.monto, 0),
      }
    })
  }, [data.ciudades, cupos, forzados])

  const totalCortados = ciudades.reduce((a, c) => a + c.cortados, 0)
  const hayAlgunCupo = ciudades.some((c) => c.hayCupo)

  /** Reprogramados agrupados por ciudad, para el PDF, en ORDEN DE CORTE (el primero a reprogramar arriba). */
  const grupos = useMemo(
    () =>
      ciudades
        .map((c) => ({
          ciudad: c.ciudad,
          filas: c.filas.filter((f) => !f.entra).sort((a, b) => a.orden_corte - b.orden_corte),
          bultos: c.bultos_cortados,
          hl: c.hl_cortados,
          monto: c.monto_cortado,
        }))
        .filter((g) => g.filas.length),
    [ciudades],
  )

  /** VRL que se generaría con el corte actual (todavía sin registrar). */
  const vrlHoy = useMemo(() => ({
    bultos: ciudades.reduce((a, c) => a + c.bultos_cortados, 0),
    hl: ciudades.reduce((a, c) => a + c.hl_cortados, 0),
    monto: ciudades.reduce((a, c) => a + c.monto_cortado, 0),
  }), [ciudades])

  /** VRL ya registrado del mes de la fecha de entrega (acumulado). */
  const mesActual = data.fecha_entrega.slice(0, 7)
  const vrlMes = vrl.find((v) => v.anio_mes === mesActual) ??
    { anio_mes: mesActual, pedidos_reprogramados: 0, clientes: 0, bultos: 0, hl: 0, monto: 0 }

  const guardar = () => {
    const cortados = ciudades.flatMap((c) =>
      c.filas.filter((f) => !f.entra).map((f) => ({
        id_cliente: f.id_cliente,
        nombre_cliente: f.nombre,
        localidad: f.localidad,
        bultos: f.bultos,
        hl: f.hl,
        monto: f.monto,
        score: f.score,
        posicion: f.posicion,
        comportamiento: f.comportamiento,
        cluster: f.cluster,
        veces_previas: f.veces_pospuesto,
        motivo: forzados[f.id_cliente] === "sale" ? "manual" : f.cae_por_volumen ? "volumen" : "cupo",
      })),
    )
    if (cortados.length === 0) {
      toast.error("No hay clientes cortados para registrar.")
      return
    }
    startTransition(async () => {
      const r = await registrarCorte(data.fecha_entrega, cortados, nota)
      if ("error" in r) toast.error(r.error)
      else {
        toast.success(
          `Corte registrado: ${r.data.registrados} clientes reprogramados. Mañana suben en el ranking.`,
        )
        setConfirmar(false)
        router.refresh()
      }
    })
  }

  const ciudadInicial = ciudades[0]?.ciudad ?? ""
  const tabActiva = tab || ciudadInicial

  /**
   * Resultados de la búsqueda, de TODAS las ciudades juntas: el punto es no tener
   * que abrir solapa por solapa para encontrar a alguien. Matchea por nombre
   * (ignorando acentos y mayúsculas) o por código de cliente.
   */
  const resultados = useMemo(() => {
    const q = busqueda.trim()
    if (q.length < 2) return []
    const norm = (s: string) =>
      s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    const needle = norm(q)
    const out: { ciudad: string; fila: FilaVista }[] = []
    for (const c of ciudades) {
      for (const f of c.filas) {
        const nombre = norm(f.nombre ?? "")
        if (nombre.includes(needle) || String(f.id_cliente).includes(needle)) {
          out.push({ ciudad: c.ciudad, fila: f })
        }
      }
    }
    // Los que se caen primero: es lo que se está por decidir.
    return out.sort((a, b) => Number(a.fila.entra) - Number(b.fila.entra) || b.fila.bultos - a.fila.bultos)
  }, [busqueda, ciudades])

  /** Salta a la solapa de la ciudad del cliente y lo deja resaltado. */
  const irAlCliente = (ciudad: string, idCliente: number) => {
    setTab(ciudad)
    setResaltado(idCliente)
    // El TabsContent recién se monta al cambiar de solapa: se espera un frame.
    requestAnimationFrame(() => {
      document
        .getElementById(`cliente-${idCliente}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" })
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Truck className="h-6 w-6" /> Priorización de Entrega
          </h1>
          <p className="text-sm text-muted-foreground">
            Pedidos a entregar el <strong>{data.fecha_entrega}</strong> — se rutea y prepara hoy.
            Cargá los bultos del camión de cada ciudad: <strong>se reprograma lo de menor prioridad</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="text-xs text-muted-foreground">Fecha de entrega</label>
            <Input
              type="date"
              defaultValue={data.fecha_entrega}
              className="w-40"
              onChange={(e) => e.target.value && router.push(`?fecha=${e.target.value}`)}
            />
          </div>
          <BotonFueraRuta fecha={data.fecha_entrega} n={fueraRuta.filas.length} />
          <BotonAlertas fecha={data.fecha_entrega} n={alertas.length} />
          <Button onClick={() => setConfirmar(true)} disabled={pending || totalCortados === 0}>
            <Scissors className="mr-1 h-4 w-4" />
            {pending ? "Guardando…" : `Registrar corte (${totalCortados})`}
          </Button>
        </div>
      </div>

      {/* Resumen */}
      <div className="grid gap-3 sm:grid-cols-4">
        <Card><CardContent className="pt-4">
          <p className="text-xs text-muted-foreground">Pedidos del día</p>
          <p className="text-2xl font-bold">{data.total_clientes}</p>
          <p className="text-xs text-muted-foreground">{data.total_bultos.toLocaleString("es-AR")} bultos · {money(data.total_monto)}</p>
        </CardContent></Card>
        <Card className={totalCortados ? "border-red-200" : ""}><CardContent className="pt-4">
          <p className="text-xs text-muted-foreground">VRL a reprogramar hoy</p>
          <p className={`text-2xl font-bold ${totalCortados ? "text-red-600" : ""}`}>
            {vrlHoy.bultos.toLocaleString("es-AR")} <span className="text-sm font-normal">bultos</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {totalCortados > 0 || hayAlgunCupo
              ? `${vrlHoy.hl.toFixed(1)} HL · ${totalCortados} clientes · ${money(vrlHoy.monto)}`
              : "cargá el cupo de cada ciudad"}
          </p>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <p className="text-xs text-muted-foreground">Ya venían pospuestos</p>
          <p className="text-2xl font-bold text-amber-600">{data.pospuestos}</p>
          <p className="text-xs text-muted-foreground">suben en el ranking</p>
        </CardContent></Card>
        <Card className="border-slate-300 bg-slate-50"><CardContent className="pt-4">
          <p className="text-xs font-medium text-slate-700">VRL acumulado {mesActual}</p>
          <p className="text-2xl font-bold text-slate-900">
            {vrlMes.bultos.toLocaleString("es-AR")} <span className="text-sm font-normal">bultos</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {vrlMes.hl.toFixed(1)} HL · {vrlMes.pedidos_reprogramados} pedidos · {money(vrlMes.monto)}
          </p>
        </CardContent></Card>
      </div>

      {/* Metodología */}
      <Card className="border-slate-200 bg-slate-50">
        <CardContent className="pt-4 text-xs text-slate-600 space-y-1">
          <p className="flex items-center gap-1 font-medium text-slate-800">
            <Info className="h-3.5 w-3.5" /> Cómo se decide el corte
          </p>
          <p>
            <strong>
              Score = {pct(data.pesos.w_comportamiento)} comportamiento + {pct(data.pesos.w_importancia)}{" "}
              importancia del cliente + {pct(data.pesos.w_valor)} valor del pedido ($/bulto)
            </strong>
            , más {data.pesos.puntos_por_postergacion} puntos por cada vez que ya se le pospuso. La tabla va en{" "}
            <strong>orden de corte</strong>: arriba el primero a reprogramar (menor score), abajo el mejor.
            La columna # cuenta desde arriba: 1 = el primero que se cae.
          </p>
          <p>
            <strong>Comportamiento</strong> = entregas rechazadas <em>por causa del cliente</em> (sin dinero,
            cerrado, sin envases) sobre sus entregas reales de {data.desde} a {data.hasta}. Los rechazos por
            falla nuestra (error de preventa, distribución, sin stock) <strong>no cuentan</strong>.
          </p>
          <p>
            <strong>RMD y NPS no suman puntos</strong> —se midieron y no discriminan: el RMD promedia 4,97
            (0,2% de notas bajas) y el NPS cubre el 17% de los clientes. Se muestran como bandera en la fila.
          </p>
          <p>
            El comportamiento se mide sobre los <strong>últimos 45 días</strong>: lo que el cliente hace
            ahora. <strong>Sin dinero, cerrado y sin envases valen lo mismo</strong> (un rechazo cada uno).
            La bandera <strong>“Rechazó hace poco”</strong> marca esos mismos rechazos.
          </p>
          <p>
            A las <strong>{data.pesos.pospuesto_intocable} postergaciones</strong> el cliente pasa a
            INTOCABLE: entra sí o sí, no compite. Es lo que evita postergar siempre al mismo.
          </p>
        </CardContent>
      </Card>

      {/* Barra de orden + PDF */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {orden.tipo === "corte" ? (
            <span className="text-xs text-muted-foreground">
              <strong className="text-slate-700">Orden de corte:</strong> arriba el primero a reprogramar,
              abajo el mejor
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setOrden({ tipo: "corte" })}
              className="rounded-md border bg-background px-2.5 py-1 text-xs font-medium shadow-sm hover:bg-muted"
            >
              Volver al orden de corte
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar cliente por nombre o código…"
              className="h-8 w-64 pl-7 text-sm"
            />
            {busqueda && (
              <button
                type="button"
                onClick={() => {
                  setBusqueda("")
                  setResaltado(null)
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                title="Limpiar búsqueda"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={totalCortados === 0}
            onClick={() => setPreview(true)}
          >
            <Eye className="mr-1 h-4 w-4" />
            Ver reprogramados ({totalCortados})
          </Button>
        </div>
      </div>

      {/* Resultados de la búsqueda: cruzan TODAS las ciudades, que es el punto. */}
      {busqueda.trim().length >= 2 && (
        <Card className="border-sky-200 bg-sky-50/40">
          <CardContent className="pt-4">
            {resultados.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Ningún cliente con <strong>&ldquo;{busqueda}&rdquo;</strong> tiene pedido
                para esta fecha.
              </p>
            ) : (
              <>
                <p className="mb-2 text-xs text-muted-foreground">
                  {resultados.length} cliente{resultados.length === 1 ? "" : "s"} con
                  pedido para el {data.fecha_entrega} — tocá uno para ir a su ciudad.
                </p>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Cliente</TableHead>
                        <TableHead>Ciudad</TableHead>
                        <TableHead className="text-right">Pos.</TableHead>
                        <TableHead className="text-right">Bultos</TableHead>
                        <TableHead className="text-right">HL</TableHead>
                        <TableHead className="text-right">Monto</TableHead>
                        <TableHead className="text-center">Estado</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {resultados.map(({ ciudad, fila }) => (
                        <TableRow
                          key={`${ciudad}-${fila.id_cliente}`}
                          className="cursor-pointer"
                          onClick={() => irAlCliente(ciudad, fila.id_cliente)}
                        >
                          <TableCell className="font-medium">
                            {fila.nombre ?? `Cliente ${fila.id_cliente}`}
                            <span className="ml-1 text-xs text-muted-foreground">
                              #{fila.id_cliente}
                            </span>
                          </TableCell>
                          <TableCell>{ciudad}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fila.orden_corte}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fila.bultos.toLocaleString("es-AR")}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fila.hl.toFixed(1)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {money(fila.monto)}
                          </TableCell>
                          <TableCell className="text-center">
                            {fila.entra ? (
                              <Badge
                                variant="outline"
                                className="border-emerald-300 bg-emerald-50 text-emerald-700"
                              >
                                Entra
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="border-red-300 bg-red-50 text-red-700"
                              >
                                Fuera
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right text-xs text-muted-foreground">
                            Ir a {ciudad} →
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* El histórico de cortes NO es una ciudad más: va arriba, como bloque
          propio. Arranca plegado porque la pantalla se abre todos los días para
          rutear y esto es consulta ocasional. */}
      <Card>
        <CardContent className="pt-4">
          <button
            type="button"
            onClick={() => setVerCortes((v) => !v)}
            className="flex w-full items-center gap-2 text-left text-sm font-semibold text-slate-900"
          >
            <Camera className="h-4 w-4" />
            Cortes registrados
            <span className="font-normal text-muted-foreground">
              — a quién se dejó abajo, mes a mes
            </span>
            <span className="ml-auto text-xs font-normal text-muted-foreground">
              {verCortes ? "ocultar ▲" : "ver ▼"}
            </span>
          </button>
          {verCortes && (
            <div className="mt-3">
              <CortesRegistradosPanel mesInicial={data.fecha_entrega.slice(0, 7)} />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Solapas por ciudad */}
      {ciudadInicial && (
        <Tabs
          value={tabActiva}
          onValueChange={(v) => {
            // Cambió de solapa a mano: el resaltado de la búsqueda ya no aplica.
            setTab(v)
            setResaltado(null)
          }}
          className="w-full"
        >
          <TabsList className="h-auto flex-wrap justify-start">
            {ciudades.map((c) => (
              <TabsTrigger key={c.ciudad} value={c.ciudad} className="flex-none gap-1.5">
                {c.ciudad}
                {c.cortados > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-100 px-1 text-[10px] font-bold text-red-700">
                    {c.cortados}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>

          {ciudades.map((c) => {
            const filasVista = ordenarFilas(c.filas, orden)
            const ultimoCortado = filasVista.reduce((u, f, i) => (f.entra ? u : i), -1)
            return (
              <TabsContent key={c.ciudad} value={c.ciudad} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">
                    <strong className="text-slate-900">{c.ciudad}</strong> · {c.clientes} clientes ·{" "}
                    {c.bultos.toLocaleString("es-AR")} bultos · {c.hl.toFixed(1)} HL · {money(c.monto)}
                  </p>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-muted-foreground">Bultos del camión</label>
                    <Input
                      type="number" min={0} placeholder="sin límite" className="w-32"
                      value={cupos[c.ciudad] ?? ""}
                      onChange={(e) => setCupo(c.ciudad, e.target.value)}
                    />
                    {(c.hayCupo || c.cortados > 0) && (
                      <Badge variant={c.cortados ? "destructive" : "secondary"}>
                        {c.cortados
                          ? `${c.cortados} se caen · VRL ${c.bultos_cortados.toLocaleString("es-AR")} bultos / ${c.hl_cortados.toFixed(1)} HL`
                          : "entran todos"}
                      </Badge>
                    )}
                  </div>
                </div>
                {/* text-xs: con 11 columnas, a 14px la tabla no entra en una notebook y el
                    navegador manda la columna Estado (sacar/subir) al scroll horizontal. */}
                <Table className="text-xs">
                  <TableHeader>
                    <TableRow>
                      <HeadOrden col="posicion" orden={orden} onOrden={setOrden} className="w-10">#</HeadOrden>
                      <HeadOrden col="nombre" orden={orden} onOrden={setOrden}>Cliente</HeadOrden>
                      <HeadOrden col="cluster" orden={orden} onOrden={setOrden}>Clase</HeadOrden>
                      <HeadOrden col="bultos" orden={orden} onOrden={setOrden} align="right" className="text-right">Bultos</HeadOrden>
                      <HeadOrden col="hl" orden={orden} onOrden={setOrden} align="right" className="text-right">HL</HeadOrden>
                      <HeadOrden col="monto" orden={orden} onOrden={setOrden} align="right" className="text-right">Monto</HeadOrden>
                      {/* "Comport." y no "Comportamiento": el encabezado largo fijaba 168px de
                          ancho y empujaba la columna Estado (con el botón sacar) fuera de vista
                          en una notebook de 1366. El tooltip de cada celda explica qué es. */}
                      <HeadOrden col="comportamiento" orden={orden} onOrden={setOrden} align="center" className="text-center">Comport.</HeadOrden>
                      <HeadOrden col="rmd" orden={orden} onOrden={setOrden} align="center" className="text-center">RMD</HeadOrden>
                      <TableHead>Por qué</TableHead>
                      <HeadOrden col="score" orden={orden} onOrden={setOrden} align="right" className="text-right">Score</HeadOrden>
                      <HeadOrden col="estado" orden={orden} onOrden={setOrden} align="center" className="text-center">Estado</HeadOrden>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filasVista.map((f, i) => {
                      // La línea de corte sólo tiene sentido en el orden de corte. Va
                      // debajo del ÚLTIMO que se cae: de ahí para abajo entran todos.
                      // (Arriba de la línea puede quedar alguno chico que entra en el
                      // hueco del camión: el llenado salta al que no cabe.)
                      const cruzaLinea =
                        orden.tipo === "corte" && c.hayCupo && c.cortados > 0 &&
                        i === ultimoCortado + 1
                      return (
                        <Fila
                          key={f.id_cliente}
                          f={f}
                          hayCupo={c.hayCupo}
                          cruzaLinea={cruzaLinea}
                          cupo={c.cupo}
                          fueraRuta={fueraRutaPorCliente.get(f.id_cliente)}
                          alerta={alertaPorCliente.get(f.id_cliente)}
                          fecha={data.fecha_entrega}
                          resaltado={resaltado === f.id_cliente}
                          onForzar={(modo) =>
                            setForzados((p) => ({ ...p, [f.id_cliente]: modo }))
                          }
                        />
                      )
                    })}
                  </TableBody>
                </Table>
              </TabsContent>
            )
          })}
        </Tabs>
      )}

      {/* Vista previa en pantalla de los reprogramados (con descarga del PDF) */}
      <ReprogramadosPreview
        open={preview}
        onOpenChange={setPreview}
        fecha={data.fecha_entrega}
        grupos={grupos}
        nota={nota}
        total={{ ...vrlHoy, clientes: totalCortados }}
        fueraRutaPorCliente={fueraRutaPorCliente}
      />

      {/* Confirmación del corte + comentario */}
      <ConfirmarCorteDialog
        open={confirmar}
        onOpenChange={setConfirmar}
        fecha={data.fecha_entrega}
        total={{ ...vrlHoy, clientes: totalCortados }}
        nota={nota}
        onNotaChange={setNota}
        onConfirmar={guardar}
        pending={pending}
      />
    </div>
  )
}

/** Confirma el corte y toma el comentario (por qué se cortó así) antes de registrarlo. */
function ConfirmarCorteDialog({
  open, onOpenChange, fecha, total, nota, onNotaChange, onConfirmar, pending,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  fecha: string
  total: { bultos: number; hl: number; monto: number; clientes: number }
  nota: string
  onNotaChange: (v: string) => void
  onConfirmar: () => void
  pending: boolean
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scissors className="h-5 w-5 text-red-600" /> Registrar el corte del {fecha}
          </DialogTitle>
          <DialogDescription>
            Se reprograman <strong>{total.clientes} clientes</strong> ·{" "}
            {total.bultos.toLocaleString("es-AR")} bultos · {total.hl.toFixed(1)} HL ·{" "}
            {money(total.monto)}. Mañana suben en el ranking.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <label htmlFor="nota-corte" className="text-sm font-medium">
            Comentario <span className="font-normal text-muted-foreground">(opcional)</span>
          </label>
          <Textarea
            id="nota-corte"
            rows={4}
            value={nota}
            onChange={(e) => onNotaChange(e.target.value)}
            placeholder="Por qué se cortó así: camiones que no salieron, pedidos que se bajaron a mano, algo que haya que recordar mañana…"
          />
          <p className="text-xs text-muted-foreground">
            Queda guardado con el corte y sale en el PDF de reprogramados.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={onConfirmar} disabled={pending || total.clientes === 0}>
            <Scissors className="mr-1 h-4 w-4" />
            {pending ? "Guardando…" : "Registrar corte"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Modal de vista previa de los clientes reprogramados, legible en pantalla. */
function ReprogramadosPreview({
  open, onOpenChange, fecha, grupos, nota, total, fueraRutaPorCliente,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  fecha: string
  grupos: { ciudad: string; filas: FilaVista[]; bultos: number; hl: number; monto: number }[]
  nota: string
  total: { bultos: number; hl: number; monto: number; clientes: number }
  fueraRutaPorCliente: Map<number, FueraRutaRegistro>
}) {
  const [bajando, setBajando] = useState(false)

  /** Pide el PDF al server con el corte de pantalla y lo baja como archivo. */
  const descargar = async () => {
    setBajando(true)
    try {
      const res = await fetch("/api/planeamiento/priorizacion-entrega/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fecha,
          nota,
          total,
          grupos: grupos.map((g) => ({
            ciudad: g.ciudad,
            bultos: g.bultos,
            hl: g.hl,
            monto: g.monto,
            filas: g.filas.map((f) => ({
              id_cliente: f.id_cliente,
              nombre: f.nombre,
              localidad: f.localidad,
              bultos: f.bultos,
              hl: f.hl,
              monto: f.monto,
              score: f.score,
              comportamiento: f.comportamiento,
              rmd_prom: f.rmd_prom,
              rechazos_45d: f.rechazos_45d,
              veces_pospuesto: f.veces_pospuesto,
              posicion: f.orden_corte,
              // Si era fuera de ruta, el PDF lo grita: cortarlo deshace una entrega ya gestionada.
              motivo:
                (fueraRutaPorCliente.has(f.id_cliente) ? "FUERA DE RUTA · " : "") +
                (f.cae_por_volumen ? "Por volumen" : f.motivos || "menor prioridad"),
            })),
          })),
        }),
      })
      if (!res.ok) {
        const msg = await res.json().catch(() => null)
        throw new Error(msg?.message ?? "No se pudo generar el PDF.")
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `reprogramados-${fecha}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo generar el PDF.")
    } finally {
      setBajando(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Ventana ancha: la tabla tiene 8 columnas y se lee de un saque.
          Con el botón de maximizar para llevarla a pantalla casi completa. */}
      <DialogContent
        showExpandButton
        className="max-h-[92vh] w-[96vw] max-w-[min(1600px,96vw)] overflow-y-auto sm:max-w-[min(1600px,96vw)]"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scissors className="h-5 w-5 text-red-600" />
            Clientes a reprogramar — {fecha}
          </DialogTitle>
        </DialogHeader>

        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm">
          <span className="font-semibold text-red-700">{total.clientes} clientes</span>
          <span className="text-muted-foreground">
            {" · "}{total.bultos.toLocaleString("es-AR")} bultos · {total.hl.toFixed(1)} HL · {money(total.monto)}
          </span>
        </div>

        {grupos.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No hay clientes reprogramados. Cargá el cupo de cada ciudad para ver el corte.
          </p>
        ) : (
          <div className="space-y-5">
            {grupos.map((g) => (
              <div key={g.ciudad}>
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-1 border-b pb-1">
                  <h3 className="text-base font-semibold text-slate-900">{g.ciudad}</h3>
                  <span className="text-xs text-muted-foreground">
                    {g.filas.length} clientes · {g.bultos.toLocaleString("es-AR")} bultos ·{" "}
                    {g.hl.toFixed(1)} HL · {money(g.monto)}
                  </span>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8">#</TableHead>
                      <TableHead>Cliente</TableHead>
                      <TableHead>Localidad</TableHead>
                      <TableHead className="text-right">Bultos</TableHead>
                      <TableHead className="text-right">HL</TableHead>
                      <TableHead className="text-right">Monto</TableHead>
                      <TableHead className="text-right">Score</TableHead>
                      <TableHead>Motivo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {g.filas.map((f) => (
                      <TableRow key={f.id_cliente}>
                        <TableCell className="text-xs text-muted-foreground">{f.orden_corte}</TableCell>
                        <TableCell className="text-sm font-medium">
                          {f.nombre ?? `Cliente ${f.id_cliente}`}
                          <span className="ml-1 text-xs font-normal text-muted-foreground">#{f.id_cliente}</span>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{f.localidad ?? "—"}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums">{f.bultos}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums text-muted-foreground">{f.hl.toFixed(1)}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums">{money(f.monto)}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums font-semibold">{f.score.toFixed(0)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {fueraRutaPorCliente.has(f.id_cliente) && (
                            <Badge className="mr-1 h-4 border-0 bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">
                              <Route className="mr-0.5 h-3 w-3" /> Fuera de ruta
                            </Badge>
                          )}
                          {f.cae_por_volumen
                            ? "Por volumen"
                            : f.rechazos_45d > 0
                              ? `Rechazó hace poco ×${f.rechazos_45d}`
                              : f.motivos || "menor prioridad"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <p className="text-xs text-muted-foreground">
            El corte se decide por score. El PDF se baja como archivo, con el corte tal como está en pantalla.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cerrar</Button>
            <Button onClick={descargar} disabled={grupos.length === 0 || bajando}>
              <Download className="mr-1 h-4 w-4" />
              {bajando ? "Generando…" : "Descargar PDF"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Botón a la página de Fuera de ruta (detalle del día y acumulado mensual).
 * Antes eran dos solapas al lado de las ciudades: no compiten por cupo, son
 * otro circuito, y ahí se leían mal.
 */
function BotonFueraRuta({ fecha, n }: { fecha: string; n: number }) {
  return (
    <Link
      href={`/planeamiento/priorizacion-entrega/fuera-de-ruta?fecha=${fecha}`}
      className={buttonVariants({ variant: "outline" })}
    >
      <Route className="mr-1 h-4 w-4" /> Fuera de ruta y acumulado
      {n > 0 && (
        <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-100 px-1 text-[10px] font-bold text-amber-700">
          {n}
        </span>
      )}
    </Link>
  )
}

/** Botón a las alertas de pedidos: duplicados y cantidad atípica. `n` = clientes con alerta. */
function BotonAlertas({ fecha, n }: { fecha: string; n: number }) {
  return (
    <Link
      href={`/planeamiento/priorizacion-entrega/alertas-pedidos?fecha=${fecha}`}
      className={buttonVariants({ variant: "outline" })}
    >
      <Copy className="mr-1 h-4 w-4" /> Alertas de pedidos
      {n > 0 && (
        <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-100 px-1 text-[10px] font-bold text-red-700">
          {n}
        </span>
      )}
    </Link>
  )
}

/**
 * Vista de la página cuando NO hay pedidos pendientes para la fecha (p. ej. un
 * día pasado): el ranking no se puede armar; quedan los cortes registrados y el
 * botón al fuera de ruta, que es un registro con historia.
 */
export function FueraRutaSolo({
  error, fecha, nFueraRuta, nAlertas,
}: {
  error: string
  fecha: string
  nFueraRuta: number
  nAlertas: number
}) {
  const router = useRouter()
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Truck className="h-6 w-6" /> Priorización de Entrega
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="text-xs text-muted-foreground">Fecha de entrega</label>
            <Input
              type="date"
              defaultValue={fecha}
              className="w-40"
              onChange={(e) => e.target.value && router.push(`?fecha=${e.target.value}`)}
            />
          </div>
          <BotonFueraRuta fecha={fecha} n={nFueraRuta} />
          <BotonAlertas fecha={fecha} n={nAlertas} />
        </div>
      </div>
      {/* En una fecha pasada esto es lo ÚNICO que reconstruye el día: a quién se dejó abajo. */}
      <Card>
        <CardContent className="pt-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Camera className="h-4 w-4" /> Cortes registrados
          </h2>
          <CortesRegistradosPanel mesInicial={fecha.slice(0, 7)} />
        </CardContent>
      </Card>
    </div>
  )
}

function Fila({
  f, hayCupo, cruzaLinea, cupo, fueraRuta, alerta, fecha, resaltado = false, onForzar,
}: {
  f: FilaVista
  hayCupo: boolean
  cruzaLinea: boolean
  cupo: number
  /** Registro fuera de ruta del día para este cliente, si lo hay. */
  fueraRuta?: FueraRutaRegistro
  /** Alerta del pedido, si la hay. No cambia el score. */
  alerta?: MarcaAlerta
  fecha: string
  /** Se llegó a esta fila desde la búsqueda: se marca para encontrarla de un vistazo. */
  resaltado?: boolean
  onForzar: (modo: "entra" | "sale") => void
}) {
  const autorizacion = fueraRuta
    ? [fueraRuta.descripcion, fueraRuta.observaciones].filter(Boolean).join(" · ")
    : ""
  return (
    <>
      {cruzaLinea && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={11} className="p-0">
            <div className="flex items-center gap-2 border-t-2 border-dashed border-red-400 py-1.5 text-xs font-semibold text-red-600">
              <Scissors className="h-3.5 w-3.5" />
              LÍNEA DE CORTE — de acá para arriba se reprograma, para abajo entra ({cupo} bultos de camión)
            </div>
          </TableCell>
        </TableRow>
      )}
      <TableRow
        id={`cliente-${f.id_cliente}`}
        className={`${f.entra ? "" : "bg-red-50/60 opacity-90"} ${
          resaltado ? "ring-2 ring-inset ring-sky-400" : ""
        }`}
      >
        <TableCell className="text-xs text-muted-foreground">{f.orden_corte}</TableCell>
        <TableCell>
          <div
            className="max-w-[170px] truncate font-medium"
            title={f.nombre ?? `Cliente ${f.id_cliente}`}
          >
            {f.nombre ?? `Cliente ${f.id_cliente}`}
          </div>
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            #{f.id_cliente}
            {f.nps_categoria === "Detractor" && (
              <Badge variant="outline" className="h-4 px-1 text-[10px] text-red-700">Detractor</Badge>
            )}
            {fueraRuta && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Badge className="h-4 border-0 bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">
                      <Route className="mr-0.5 h-3 w-3" /> Fuera de ruta
                    </Badge>
                  }
                />
                <TooltipContent>
                  Entrega fuera de ruta ya gestionada
                  {fueraRuta.patente ? ` · patente ${fueraRuta.patente}` : ""}
                  {autorizacion ? ` · ${autorizacion}` : ""}
                  . Cortarlo deshace ese acuerdo.
                </TooltipContent>
              </Tooltip>
            )}
            {alerta && (
              <Link
                href={`/planeamiento/priorizacion-entrega/alertas-pedidos?fecha=${fecha}`}
                title="Ver la alerta del pedido"
              >
                <Badge className="h-4 border-0 bg-red-100 px-1 text-[10px] font-semibold text-red-800">
                  {[
                    alerta.identicos ? "Pedido idéntico" : alerta.duplicado ? "Posible duplicado" : null,
                    alerta.atipico ? "Cantidad atípica" : null,
                  ].filter(Boolean).join(" · ")}
                </Badge>
              </Link>
            )}
          </div>
        </TableCell>
        <TableCell className="text-xs">{f.cluster ? CLUSTER_LABELS[f.cluster] : "—"}</TableCell>
        <TableCell className="text-right text-sm tabular-nums">{f.bultos}</TableCell>
        <TableCell className="text-right text-sm tabular-nums text-muted-foreground">{f.hl.toFixed(1)}</TableCell>
        <TableCell className="text-right text-sm tabular-nums">{money(f.monto)}</TableCell>
        <TableCell className="text-center">
          <Tooltip>
            <TooltipTrigger
              render={
              <Badge className={`${colorComportamiento(f.comportamiento)} border-0 tabular-nums`}>
                {f.comportamiento.toFixed(0)}
              </Badge>
              }
            />
            <TooltipContent>
              {f.entregas > 0
                ? `${f.rechazos} entregas rechazadas por su culpa sobre ${f.entregas} entregas (${(f.tasa_rechazo * 100).toFixed(0)}%) — últimos 45 días`
                : "Sin historia de entregas en la ventana"}
            </TooltipContent>
          </Tooltip>
        </TableCell>
        <TableCell className="text-center">
          <Tooltip>
            <TooltipTrigger
              render={
                <span className={`text-sm tabular-nums ${colorRmd(f.rmd_prom)}`}>
                  {f.rmd_prom !== null ? f.rmd_prom.toFixed(1) : "—"}
                </span>
              }
            />
            <TooltipContent>
              {f.rmd_prom !== null
                ? `RMD promedio ${f.rmd_prom.toFixed(2)} (bandera, no suma al score)`
                : "Sin RMD cargado"}
            </TooltipContent>
          </Tooltip>
        </TableCell>
        <TableCell className="text-xs text-muted-foreground">
          <div className="flex flex-col gap-0.5">
            {f.rechazos_45d > 0 && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    // Compacta ("hace poco ×N" en vez de "Rechazó hace poco ×N"): el texto
                    // completo ensanchaba la columna. El tooltip lo dice entero.
                    <Badge className="w-fit border-0 bg-red-100 text-red-800">
                      <Clock className="mr-0.5 h-3 w-3" /> hace poco ×{f.rechazos_45d}
                    </Badge>
                  }
                />
                <TooltipContent>
                  Rechazó por su culpa {f.rechazos_45d} vez/veces en los últimos 45 días.
                </TooltipContent>
              </Tooltip>
            )}
            <span className="block max-w-[130px] truncate" title={f.motivos || undefined}>
              {f.motivos || (f.entregas > 0 ? `sin rechazos · ${f.entregas} entregas` : "cliente nuevo")}
            </span>
          </div>
        </TableCell>
        <TableCell className="text-right text-sm font-semibold tabular-nums">{f.score.toFixed(0)}</TableCell>
        <TableCell className="text-center">
          {/* flex-wrap: con Fuera + Intocable + Por volumen + Reincidente juntas, en una sola
              línea la columna se ensancha y empuja el botón sacar fuera de la pantalla. */}
          <div className="flex flex-wrap items-center justify-center gap-1">
            {hayCupo && !f.entra && (
              <Badge className="border-0 bg-red-600 text-white">Fuera</Badge>
            )}
            {f.intocable && (
              <Tooltip>
                <TooltipTrigger
                  render={
                  <Badge className="border-0 bg-blue-100 text-blue-800">
                    <ShieldCheck className="mr-0.5 h-3 w-3" /> Intocable
                  </Badge>
                  }
                />
                <TooltipContent>Ya se le pospuso {f.veces_pospuesto} veces: entra sí o sí.</TooltipContent>
              </Tooltip>
            )}
            {!f.intocable && f.veces_pospuesto > 0 && (
              <Tooltip>
                <TooltipTrigger
                  render={
                  <Badge variant="outline" className="text-amber-700">
                    <Clock className="mr-0.5 h-3 w-3" /> +{f.veces_pospuesto}
                  </Badge>
                  }
                />
                <TooltipContent>Ya se le pospuso {f.veces_pospuesto} vez/veces: sube en el ranking.</TooltipContent>
              </Tooltip>
            )}
            {f.cae_por_volumen && (
              <Tooltip>
                <TooltipTrigger
                  render={
                  <Badge className="border-0 bg-purple-100 text-purple-800">
                    <AlertTriangle className="mr-0.5 h-3 w-3" /> Por volumen
                  </Badge>
                  }
                />
                <TooltipContent>
                  Se porta bien y tiene score alto: cae sólo porque el pedido ({f.bultos} bultos) no
                  entra en lo que queda del camión. No es un juicio sobre el cliente.
                </TooltipContent>
              </Tooltip>
            )}
            {f.reincidente && !f.entra && (
              <Tooltip>
                <TooltipTrigger
                  render={
                  <Badge className="border-0 bg-red-100 text-red-800">
                    <PackageX className="mr-0.5 h-3 w-3" /> Reincidente
                  </Badge>
                  }
                />
                <TooltipContent>Rechazó {f.rechazos} entregas por su culpa en la ventana.</TooltipContent>
              </Tooltip>
            )}
            <Button
              size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]"
              onClick={() => onForzar(f.entra ? "sale" : "entra")}
            >
              {f.entra ? "sacar" : "subir"}
            </Button>
          </div>
        </TableCell>
      </TableRow>
    </>
  )
}
