"use client"

import { useEffect, useMemo, useState, useTransition } from "react"
import { toast } from "sonner"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { SelectorAnio } from "@/components/selector-anio"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import {
  type DimData, type FlotaUnidad, type DimConfig, type DimPlan, type RolFte, type RolReparto, type MetricasDistribucion, type ProyeccionAlmacenRol, type ProyeccionMes, type ProyeccionFlotaRol, type ProyeccionData, type ZonaReparto,
  guardarCapacidadFlota, guardarConfigDim, guardarObjetivoKpi, guardarZonasReparto, guardarAjustesVolumen,
  crearPlanDim, actualizarEstadoPlanDim, eliminarPlanDim, recalcularFactorCeq,
  recalcularProductividadAlmacen, guardarCostoHh, guardarRetornablePresupuesto, importarRetornablePresupuesto,
} from "@/actions/dimensionamiento"
import { CuadroAnualCard } from "./cuadro-anual"

function fmt(v: number) {
  return v.toLocaleString("es-AR")
}

/**
 * Réplica de `volumenPorZona` del server (src/actions/dimensionamiento.ts): el
 * volumen base se reparte por peso y el excedente cae solo en las zonas que
 * absorben el crecimiento. Si se toca el modelo allá, tocar acá también.
 */
function volumenPorZonaCli(volCeq: number, volBase: number, zonas: ZonaReparto[]): Map<string, number> {
  const out = new Map<string, number>()
  const absorben = zonas.filter((z) => z.absorbe_crecimiento)
  const pesoAbsorbente = absorben.reduce((s, z) => s + z.peso, 0)
  const base = Math.min(volCeq, volBase)
  const excedente = Math.max(0, volCeq - base)
  for (const z of zonas) {
    let v = base * z.peso
    if (excedente > 0) {
      if (absorben.length === 0 || pesoAbsorbente <= 0) v += excedente * z.peso
      else if (z.absorbe_crecimiento) v += excedente * (z.peso / pesoAbsorbente)
    }
    out.set(z.zona, v)
  }
  return out
}

function camionesPorZonasCli(volCeq: number, volBase: number, zonas: ZonaReparto[], capCamionViaje: number): number {
  if (capCamionViaje <= 0 || zonas.length === 0) return 0
  const vol = volumenPorZonaCli(volCeq, volBase, zonas)
  return zonas.reduce((s, z) => s + Math.max(z.camiones_minimos, Math.ceil((vol.get(z.zona) ?? 0) / capCamionViaje)), 0)
}

// ─── TOR (reuniones_tor tipo=dimensionamiento) ───────────────────────────────

interface TorData {
  tor: { objetivos: string; dueno: string; ubicacion: string; dia_horario: string; frecuencia: string } | null
  items: Array<{ seccion: string; orden: number; texto: string; responsable: string | null }>
}
const SECCION_LABEL: Record<string, string> = {
  participante: "Participantes", regla: "Reglas", entrada: "Entradas",
  salida: "Salidas", kpi: "KPIs", temario: "Temario",
}

function TorCard() {
  const [tor, setTor] = useState<TorData | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    fetch("/api/planeamiento/periodos-criticos/tor?tipo=dimensionamiento")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setTor)
      .catch((e) => setError(e.message))
  }, [])
  if (error) return <p className="text-sm text-muted-foreground">No se pudo cargar el TOR ({error}).</p>
  if (!tor) return <p className="text-sm text-muted-foreground">Cargando TOR…</p>
  const secciones = ["participante", "regla", "entrada", "salida", "kpi", "temario"]
  return (
    <div className="space-y-4">
      {tor.tor && (
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <div><b>Objetivo:</b> {tor.tor.objetivos}</div>
          <div><b>Dueño:</b> {tor.tor.dueno}</div>
          <div><b>Frecuencia:</b> {tor.tor.frecuencia}</div>
          <div><b>Día/horario:</b> {tor.tor.dia_horario}</div>
        </div>
      )}
      {secciones.map((s) => {
        const items = tor.items.filter((i) => i.seccion === s)
        if (!items.length) return null
        return (
          <div key={s}>
            <p className="font-medium text-slate-900">{SECCION_LABEL[s] ?? s}</p>
            <ul className="ml-4 list-disc text-sm text-muted-foreground">
              {items.map((i, idx) => (
                <li key={idx}>{i.texto}{i.responsable ? ` — ${i.responsable}` : ""}</li>
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

// ─── Recalculo en vivo del escenario ─────────────────────────────────────────

// weekday JS de cada día del mes "aaaa-mm" (0=dom..6=sáb); domingo no opera.
function weekdaysDelMes(mesStr: string): number[] {
  const [a, m] = mesStr.split("-").map(Number)
  const out: number[] = []
  const last = new Date(a, m, 0).getDate()
  for (let d = 1; d <= last; d++) out.push(new Date(a, m - 1, d).getDay())
  return out
}

// Recalcula la proyección EN EL CLIENTE con los % de escenario tipeados (sin guardar),
// replicando el modelo del server (getDatosDimensionamiento): índices, horas extra por
// día de semana (almacén) y días de refuerzo / 2ª vuelta (flota). Así el simulador
// responde al instante; «Guardar escenario» solo persiste para otros usuarios.
function recalcularProyeccion(proy: ProyeccionData, zonas: ZonaReparto[], pct: Record<string, string>): ProyeccionData {
  const pctDe = (mes: string, saved: number) => (pct[mes] !== undefined ? Number(pct[mes]) || 0 : saved)
  const hlBase = proy.hlBasePresupuesto * (1 + pctDe(proy.mesBase, proy.ajusteBasePct) / 100)
  if (hlBase <= 0) return proy
  // índice = volumen POR DÍA HÁBIL del mes respecto del mes base (mismo criterio que el server)
  const dhBase = proy.diasHabilesBase || 1
  const meses = proy.meses.map((m) => {
    const pc = pctDe(m.mes, m.ajustePct)
    const hl = m.hlPresupuesto * (1 + pc / 100)
    const dh = m.diasHabiles || 1
    return { ...m, hl, ajustePct: pc, hlDistribuir: hl * proy.pctDistribuido, indice: (hl / dh) / (hlBase / dhBase) }
  })
  const pesos = proy.pesos
  const maxPeso = Math.max(...pesos)
  const pesoDe = (wd: number) => (wd === 0 ? 0 : pesos[wd - 1] ?? 0)

  const almacen = proy.almacen.map((r) => {
    // Clasificadores (HL): demanda del presupuesto retornable, no depende del escenario → queda como vino del server.
    if (r.unidadVol === "HL" || r.puestoFijo) return r
    // capPersona viene del server (capDiaria ya descuenta ausentismo, no sirve para derivarla)
    const capPersona = r.capPersona ?? (r.dotacion > 0 ? r.capDiaria / r.dotacion : 0)
    const ausAlm = r.dotacion > 0 ? r.dotacionEfectiva / r.dotacion : 1 // 1 − ausentismo
    const volFijo = r.volFijo ?? 0
    const horasExtra: number[] = [], faltanPico: number[] = [], volPicoDia: number[] = []
    const necesariosProm: number[] = [], sobran: number[] = [], temporales: number[] = []
    for (const mm of meses) {
      const volMes = r.volPromBase * mm.indice
      let hh = 0
      for (const wd of weekdaysDelMes(mm.mes)) {
        const w = pesoDe(wd)
        if (w <= 0 || wd === 6) continue // sábado: regla propia (viene del server en horasSabado)
        const volDia = volMes * 6 * w + volFijo
        if (volDia > r.capDiaria && r.prodH > 0) hh += (volDia - r.capDiaria) / r.prodH
      }
      const pico = volMes * 6 * maxPeso + volFijo
      const i = meses.indexOf(mm)
      horasExtra.push(Math.round((hh + (r.horasSabado?.[i] ?? 0)) * 10) / 10)
      volPicoDia.push(Math.round(pico))
      faltanPico.push(capPersona > 0 ? Math.max(0, Math.round((pico - r.capDiaria) / capPersona)) : 0)
      const nec = capPersona > 0 && ausAlm > 0 ? Math.round(((volMes + volFijo) / capPersona / ausAlm) * 10) / 10 : 0
      necesariosProm.push(nec)
      sobran.push(Math.max(0, Math.round((r.dotacion - nec) * 10) / 10))
      temporales.push(Math.max(0, Math.round((nec - r.dotacion) * 10) / 10))
    }
    return { ...r, horasExtra, faltanPico, volPicoDia, necesariosProm, sobran, temporales }
  })

  const camionesDe = (ceqDia: number) => zonas.length > 0 && proy.capCamionViaje > 0
    ? camionesPorZonasCli(ceqDia, proy.flotaCeqPromBase, zonas, proy.capCamionViaje)
    : (proy.capCamionViaje > 0 ? Math.ceil(ceqDia / proy.capCamionViaje) : 0)
  const flota = proy.flota.map((rf) => {
    const diasRefuerzo: number[] = [], picoNecesario: number[] = [], segundaVueltaMeses: boolean[] = []
    const necesariosProm: number[] = [], necesariosPromDia: number[] = [], sobran: number[] = [], diasFlotaCompleta: number[] = [], segundasVueltas: number[] = []
    const disp = proy.camionesDisp
    for (const mm of meses) {
      const ceqMes = proy.flotaCeqPromBase * mm.indice
      let dias = 0, pico = 0, sv = false, completos = 0, vueltas = 0
      for (const wd of weekdaysDelMes(mm.mes)) {
        const w = pesoDe(wd)
        if (w <= 0) continue
        const ceqDia = ceqMes * 6 * w
        const camionesDia = camionesDe(ceqDia)
        // la flota es el máximo: lo que pasa de los disponibles son segundas vueltas (misma tripulación)
        const usados = disp > 0 ? Math.min(camionesDia, disp) : camionesDia
        const vueltasDia = Math.max(0, camionesDia - usados)
        const necesarios = usados * rf.tripulacion
        if (rf.rol === "Camiones") {
          if (vueltasDia > 0) { dias++; vueltas += vueltasDia }
          else if (rf.dotacion > 0 && usados === rf.dotacion) completos++
        } else {
          if (necesarios > rf.dotacion) dias++
          else if (rf.dotacion > 0 && necesarios === rf.dotacion) completos++
        }
        if (vueltasDia > 0) sv = true
        pico = Math.max(pico, necesarios)
      }
      diasRefuerzo.push(dias); picoNecesario.push(pico); segundaVueltaMeses.push(sv); diasFlotaCompleta.push(completos); segundasVueltas.push(vueltas)
      // necesarios del mes = los del día pico (flota no se promedia); el promedio queda de referencia
      necesariosProm.push(pico)
      necesariosPromDia.push((disp > 0 ? Math.min(camionesDe(ceqMes), disp) : camionesDe(ceqMes)) * rf.tripulacion)
      sobran.push(Math.max(0, rf.dotacion - pico))
    }
    return { ...rf, diasRefuerzo, picoNecesario, segundaVueltaMeses, diasFlotaCompleta, segundasVueltas, necesariosProm, necesariosPromDia, sobran }
  })
  const ocupacionMes = meses.map((mm) => (proy.capacidadInstalada > 0 ? Math.round(((proy.flotaCeqPromBase * mm.indice) / proy.capacidadInstalada) * 1000) / 1000 : 0))

  return { ...proy, hlBase, ajusteBasePct: pctDe(proy.mesBase, proy.ajusteBasePct), meses, almacen, flota, ocupacionMes }
}

type PctEscenario = { pct: Record<string, string>; setPct: React.Dispatch<React.SetStateAction<Record<string, string>>> }

// ─── Solapa Costo — cuánto cuesta hoy el HL y cuánto suma hacer horas extra ──

const money = (v: number) => `$${Math.round(v).toLocaleString("es-AR")}`
const money2 = (v: number) => `$${v.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`

// Horas extra del mes: sólo ALMACÉN (suma de los 4 roles, con la regla de sábado ya incluida).
// Flota / Entrega se dimensiona en camiones y gente; sus horas extra quedan fuera del modelo
// por decisión de Sebastián (24/09/2026): "eso lo vemos más adelante si es necesario".
function hhAlmacenDelMes(proy: ProyeccionData, i: number) {
  return Math.round(proy.almacen.reduce((s, r) => s + (r.horasExtra[i] ?? 0), 0) * 10) / 10
}
function hhSabadoDelMes(proy: ProyeccionData, i: number) {
  return Math.round(proy.almacen.reduce((s, r) => s + (r.horasSabado?.[i] ?? 0), 0) * 10) / 10
}

function CostoTab({ data, proyLive, canEdit, run, isPending }: {
  data: DimData; proyLive: ProyeccionData | null; canEdit: boolean; run: RunFn; isPending: boolean
}) {
  const proy = proyLive
  const [tar, setTar] = useState<Record<number, { a: string; pa: string }>>(() =>
    Object.fromEntries((proy?.costoHh ?? []).map((c) => [c.mes, { a: String(c.almacen), pa: String(c.hhPptoAlmacen ?? 0) }])))
  const [cx, setCx] = useState({
    chofer: String(data.config.costo_mes_chofer_temporal),
    ayudante: String(data.config.costo_mes_ayudante_temporal),
    vuelta: String(data.config.costo_segunda_vuelta),
  })

  if (!proy) return <p className="text-sm text-muted-foreground">Sin proyección de volumen: cargá el presupuesto anual para ver el costo.</p>

  const tarifaDe = (mesN: number, campo: "a" | "pa") => {
    const t = tar[mesN]
    if (t && t[campo] !== undefined && t[campo] !== "") return Number(t[campo]) || 0
    const c = proy.costoHh.find((x) => x.mes === mesN)
    return campo === "a" ? c?.almacen ?? 0 : c?.hhPptoAlmacen ?? 0
  }
  const $chofer = Number(cx.chofer) || 0, $ayudante = Number(cx.ayudante) || 0, $vuelta = Number(cx.vuelta) || 0
  const rolFlota = (rol: string) => proy.flota.find((r) => r.rol === rol)

  // Lo EXTRA que pide el dimensionamiento cada mes: horas extra de almacén, temporales de
  // reparto (lo que falta contra el plantel en el día pico) y segundas vueltas de la flota.
  const filas = proy.meses.map((mm, i) => {
    const mesN = Number(mm.mes.split("-")[1])
    const hh = hhAlmacenDelMes(proy, i)
    const sab = hhSabadoDelMes(proy, i)
    const $hh = hh * tarifaDe(mesN, "a")
    const ppto = tarifaDe(mesN, "pa")
    const cho = rolFlota("Choferes"), ayu = rolFlota("Ayudantes"), cam = rolFlota("Camiones")
    const tCho = cho ? Math.max(0, (cho.necesariosProm?.[i] ?? 0) - cho.dotacion) : 0
    const tAyu = ayu ? Math.max(0, (ayu.necesariosProm?.[i] ?? 0) - ayu.dotacion) : 0
    const $temp = tCho * $chofer + tAyu * $ayudante
    const vueltas = cam?.segundasVueltas?.[i] ?? 0
    const $vueltas = vueltas * $vuelta
    const total = $hh + $temp + $vueltas
    return { mm, mesN, hh, sab, $hh, ppto, excede: ppto > 0 && hh > ppto, tCho, tAyu, $temp, vueltas, $vueltas, total, hl: mm.hl, porHl: mm.hl > 0 ? total / mm.hl : 0 }
  })
  const tot = filas.reduce((s, f) => ({
    hh: s.hh + f.hh, $hh: s.$hh + f.$hh, ppto: s.ppto + f.ppto, tCho: Math.max(s.tCho, f.tCho), tAyu: Math.max(s.tAyu, f.tAyu),
    $temp: s.$temp + f.$temp, vueltas: s.vueltas + f.vueltas, $vueltas: s.$vueltas + f.$vueltas, total: s.total + f.total, hl: s.hl + f.hl,
  }), { hh: 0, $hh: 0, ppto: 0, tCho: 0, tAyu: 0, $temp: 0, vueltas: 0, $vueltas: 0, total: 0, hl: 0 })
  const vlc = proy.vlc
  const sinTarifas = proy.costoHh.every((c) => c.almacen === 0)

  const guardarTodo = () => run(async () => {
    const r1 = await guardarCostoHh(Number(proy.mesBase.split("-")[0]), proy.meses.map((mm) => {
      const mesN = Number(mm.mes.split("-")[1])
      const c = proy.costoHh.find((x) => x.mes === mesN)
      return { mes: mesN, almacen: tarifaDe(mesN, "a"), entrega: c?.entrega ?? 0, pptoAlmacen: tarifaDe(mesN, "pa"), pptoEntrega: c?.hhPptoEntrega ?? 0 }
    }))
    if ((r1 as { error?: string })?.error) return r1
    return guardarConfigDim({ ...data.config, costo_mes_chofer_temporal: $chofer, costo_mes_ayudante_temporal: $ayudante, costo_segunda_vuelta: $vuelta })
  }, "Costos guardados")

  return (
    <div className="space-y-6">
      {/* ════ Costo/HL de HOY ════ */}
      <Card className="border-slate-300">
        <CardHeader className="pb-2"><CardTitle className="text-base">Costo logístico por HL — hoy</CardTitle></CardHeader>
        <CardContent>
          {vlc.valorMes == null ? (
            <p className="text-sm text-muted-foreground">Todavía no hay costo logístico cargado este año (tabla de costo mensual del Árbol del Sueño).</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-8">
                <div>
                  <p className="text-xs text-muted-foreground">Último mes con dato ({mesLabel(vlc.mesBase ?? "")})</p>
                  <p className="text-2xl font-bold text-slate-900">{money(vlc.valorMes)}<span className="text-sm font-normal text-muted-foreground"> /HL</span></p>
                  {vlc.hlMes ? <p className="text-xs text-muted-foreground">sobre {fmt(vlc.hlMes)} HL vendidos</p> : null}
                </div>
                {vlc.ytd != null && (
                  <div>
                    <p className="text-xs text-muted-foreground">Acumulado del año</p>
                    <p className="text-2xl font-bold text-slate-900">{money(vlc.ytd)}<span className="text-sm font-normal text-muted-foreground"> /HL</span></p>
                  </div>
                )}
                {vlc.meta != null && vlc.meta > 0 && (
                  <div>
                    <p className="text-xs text-muted-foreground">Meta (VLC/HL)</p>
                    <p className={`text-2xl font-bold ${(vlc.ytd ?? 0) <= vlc.meta ? "text-emerald-700" : "text-red-700"}`}>{money(vlc.meta)}<span className="text-sm font-normal text-muted-foreground"> /HL</span></p>
                    <p className="text-xs text-muted-foreground">{(vlc.ytd ?? 0) <= vlc.meta ? `margen ${money(vlc.meta - (vlc.ytd ?? 0))}` : `excedido en ${money((vlc.ytd ?? 0) - vlc.meta)}`}</p>
                  </div>
                )}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Es el <b>VLC/HL</b> del Árbol del Sueño: (costo de distribución + costo de almacén) ÷ HL vendidos del mes. Incluye toda la estructura, no solo la mano de obra.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      {/* ════ Datos de entrada — qué cuesta cada extra ════ */}
      {canEdit && (
        <Card className="border-sky-200">
          <CardHeader className="pb-2"><CardTitle className="text-base">1 · Qué cuesta cada extra</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Table>
              <TableHeader><TableRow>
                <TableHead></TableHead>
                {proy.meses.map((mm) => <TableHead key={mm.mes} className="text-right">{mesLabel(mm.mes)}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>
                {([["a", "$/hora extra — Almacén", "1"], ["pa", "Horas extra presupuestadas — Almacén", "0.01"]] as const).map(([campo, label, step]) => (
                  <TableRow key={campo} className={campo === "pa" ? "bg-slate-50" : ""}>
                    <TableCell className="font-medium">{label}</TableCell>
                    {proy.meses.map((mm) => {
                      const mesN = Number(mm.mes.split("-")[1])
                      return (
                        <TableCell key={mm.mes} className="text-right">
                          <Input type="number" step={step} className="h-8 w-24 text-right"
                            value={tar[mesN]?.[campo] ?? String(tarifaDe(mesN, campo))}
                            onChange={(e) => setTar((s) => ({
                              ...s,
                              [mesN]: { a: s[mesN]?.a ?? String(tarifaDe(mesN, "a")), pa: s[mesN]?.pa ?? String(tarifaDe(mesN, "pa")), [campo]: e.target.value },
                            }))} />
                        </TableCell>
                      )
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-end gap-3">
              <div><Label className="text-xs">$/mes chofer temporal (con cargas)</Label><Input type="number" step="1000" className="h-8 w-32" value={cx.chofer} onChange={(e) => setCx((s) => ({ ...s, chofer: e.target.value }))} /></div>
              <div><Label className="text-xs">$/mes ayudante temporal (con cargas)</Label><Input type="number" step="1000" className="h-8 w-32" value={cx.ayudante} onChange={(e) => setCx((s) => ({ ...s, ayudante: e.target.value }))} /></div>
              <div><Label className="text-xs">$ por segunda vuelta</Label><Input type="number" step="1000" className="h-8 w-32" value={cx.vuelta} onChange={(e) => setCx((s) => ({ ...s, vuelta: e.target.value }))} /></div>
              <Button size="sm" disabled={isPending} onClick={guardarTodo}>Guardar</Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Hora extra de almacén: valores del <b>presupuesto PxQ 2026</b> (hoja ALMACEN del EERR), con el recargo ya incluido; las <b>horas presupuestadas</b> son las que el EERR previó para cada mes.
              Temporales: costo mensual con cargas de un chofer y de un ayudante (por defecto, el sueldo bruto promedio del presupuesto GENTE PxQ × 1,5 de cargas). Segunda vuelta: lo que cuesta que un camión vuelva a cargar y salga de nuevo (tripulación y combustible).
            </p>
          </CardContent>
        </Card>
      )}

      {/* ════ Resultado — lo extra que pide el dimensionamiento, cuánto cuesta ════ */}
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">2 · Lo extra que pide el dimensionamiento: cuánto cuesta y cuánto suma al costo por HL</CardTitle></CardHeader>
        <CardContent>
          {sinTarifas && <p className="mb-2 text-sm text-amber-700">Cargá el valor de la hora extra arriba para ver los importes.</p>}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Mes</TableHead>
                <TableHead className="text-right">HH extra almacén</TableHead>
                <TableHead className="text-right">$ horas extra</TableHead>
                <TableHead className="text-right">Temporales reparto</TableHead>
                <TableHead className="text-right">$ temporales</TableHead>
                <TableHead className="text-right">2ª vueltas</TableHead>
                <TableHead className="text-right">$ 2ª vueltas</TableHead>
                <TableHead className="text-right">$ total extra</TableHead>
                <TableHead className="text-right">HL del mes</TableHead>
                <TableHead className="text-right">$/HL extra</TableHead>
                {vlc.valorMes != null && <TableHead className="text-right">Costo/HL proyectado</TableHead>}
              </TableRow></TableHeader>
              <TableBody>
                {filas.map((f) => {
                  const proyectado = (vlc.valorMes ?? 0) + f.porHl
                  const excedeMeta = vlc.meta != null && vlc.meta > 0 && proyectado > vlc.meta
                  return (
                    <TableRow key={f.mm.mes} className={f.total > 0 ? "" : "text-muted-foreground"}>
                      <TableCell className="font-medium">
                        {mesLabel(f.mm.mes)}
                        {f.mm.ajustePct !== 0 ? <span className="ml-1 text-[10px] text-sky-700">{f.mm.ajustePct > 0 ? "+" : ""}{f.mm.ajustePct}%</span> : null}
                      </TableCell>
                      <TableCell className={`text-right ${f.excede ? "font-semibold text-red-700" : ""}`}>
                        {f.hh > 0 ? `${fmt(f.hh)} h` : "—"}
                        {f.sab > 0 ? <span className="block text-[10px] font-normal text-muted-foreground">sáb. {fmt(f.sab)} h</span> : null}
                        {f.excede ? <span className="block text-[10px] font-normal">+{fmt(Math.round((f.hh - f.ppto) * 10) / 10)} h sobre ppto ({fmt(f.ppto)})</span> : f.ppto > 0 ? <span className="block text-[10px] font-normal text-muted-foreground">ppto {fmt(f.ppto)} h</span> : null}
                      </TableCell>
                      <TableCell className="text-right">{f.$hh > 0 ? money(f.$hh) : "—"}</TableCell>
                      <TableCell className={`text-right ${f.tCho + f.tAyu > 0 ? "font-semibold text-red-700" : ""}`}>
                        {f.tCho + f.tAyu > 0 ? <>{f.tCho > 0 ? `${fmt(f.tCho)} chofer${f.tCho === 1 ? "" : "es"}` : ""}{f.tCho > 0 && f.tAyu > 0 ? " + " : ""}{f.tAyu > 0 ? `${fmt(f.tAyu)} ayudante${f.tAyu === 1 ? "" : "s"}` : ""}</> : "—"}
                      </TableCell>
                      <TableCell className="text-right">{f.$temp > 0 ? money(f.$temp) : "—"}</TableCell>
                      <TableCell className={`text-right ${f.vueltas > 0 ? "font-semibold text-red-700" : ""}`}>{f.vueltas > 0 ? fmt(f.vueltas) : "—"}</TableCell>
                      <TableCell className="text-right">{f.$vueltas > 0 ? money(f.$vueltas) : "—"}</TableCell>
                      <TableCell className="text-right font-semibold">{f.total > 0 ? money(f.total) : "—"}</TableCell>
                      <TableCell className="text-right text-muted-foreground">{fmt(Math.round(f.hl))}</TableCell>
                      <TableCell className={`text-right font-semibold ${f.porHl > 0 ? "text-amber-700" : ""}`}>{f.porHl > 0 ? money2(f.porHl) : "—"}</TableCell>
                      {vlc.valorMes != null && (
                        <TableCell className={`text-right ${excedeMeta ? "text-red-700 font-semibold" : ""}`}>{money(proyectado)}</TableCell>
                      )}
                    </TableRow>
                  )
                })}
                <TableRow className="border-t-2">
                  <TableCell className="font-bold">Total</TableCell>
                  <TableCell className={`text-right font-bold ${tot.ppto > 0 && tot.hh > tot.ppto ? "text-red-700" : ""}`}>{fmt(Math.round(tot.hh))} h</TableCell>
                  <TableCell className="text-right font-bold">{money(tot.$hh)}</TableCell>
                  <TableCell className="text-right font-bold">{tot.tCho + tot.tAyu > 0 ? `hasta ${fmt(tot.tCho)} + ${fmt(tot.tAyu)}` : "—"}</TableCell>
                  <TableCell className="text-right font-bold">{money(tot.$temp)}</TableCell>
                  <TableCell className="text-right font-bold">{tot.vueltas > 0 ? fmt(tot.vueltas) : "—"}</TableCell>
                  <TableCell className="text-right font-bold">{money(tot.$vueltas)}</TableCell>
                  <TableCell className="text-right font-bold">{money(tot.total)}</TableCell>
                  <TableCell className="text-right font-bold text-muted-foreground">{fmt(Math.round(tot.hl))}</TableCell>
                  <TableCell className="text-right font-bold">{tot.hl > 0 ? money2(tot.total / tot.hl) : "—"}</TableCell>
                  {vlc.valorMes != null && <TableCell />}
                </TableRow>
              </TableBody>
            </Table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Es lo que el dimensionamiento pide <b>por encima de la estructura</b> que ya está en el presupuesto: las <b>horas extra de almacén</b> (lunes a viernes por volumen más los sábados), los <b>temporales de reparto</b> (choferes y ayudantes que faltan contra el plantel para cubrir el día pico, × su costo mensual) y las <b>segundas vueltas</b> (días en que el volumen pide más de {fmt(proy.camionesDisp)} camiones).
            <b> $/HL extra</b> = lo que suma todo eso al costo por HL de ese mes; el <b>costo/HL proyectado</b> lo suma al {money(vlc.valorMes ?? 0)}/HL de hoy. Los HL siguen el escenario cargado en Flota o Almacén.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

export function DimensionamientoClient({ data, canEdit }: { data: DimData; canEdit: boolean }) {
  const [isPending, startTransition] = useTransition()
  const m = data.metricas

  const run = (fn: () => Promise<{ error?: string } | unknown>, ok: string) =>
    startTransition(async () => {
      const res = (await fn()) as { error?: string }
      if (res?.error) toast.error(res.error)
      else toast.success(ok)
    })

  // Escenario de volumen compartido entre Flota y Almacén: los % tipeados recalculan
  // la proyección al instante (proyLive), sin esperar al Guardar.
  const proySaved = data.proyeccion
  const [pctEsc, setPctEsc] = useState<Record<string, string>>(() => proySaved
    ? Object.fromEntries([[proySaved.mesBase, String(proySaved.ajusteBasePct)], ...proySaved.meses.map((mm) => [mm.mes, String(mm.ajustePct)])])
    : {})
  const proyLive = useMemo(
    () => (proySaved ? recalcularProyeccion(proySaved, data.zonas, pctEsc) : null),
    [proySaved, data.zonas, pctEsc],
  )
  const escenario: PctEscenario = { pct: pctEsc, setPct: setPctEsc }

  return (
    <div className="space-y-4 p-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold text-slate-900">Dimensionamiento de Dotación (DPO 3.1)</h1>
          <SelectorAnio anio={data.anio} />
        </div>
        <p className="text-sm text-muted-foreground">
          Recursos necesarios vs disponibles — <b>flota/entrega</b> (camiones + FTE de reparto) y <b>almacén</b> (FTE), KPIs de distribución y planes — pilar Planeamiento.
          {m ? ` · Mes ${m.mes} · ${m.diasCerrados} días de ruteo cerrados` : ""}
        </p>
        {data.anioCerrado && (
          <p className="mt-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
            Año {data.anio} cerrado, sólo consulta. El volumen es el real de ese año y las solapas de detalle muestran diciembre; la dotación, la flota y las productividades son las cargadas hoy.
          </p>
        )}
      </div>

      <Tabs defaultValue="resumen">
        <TabsList>
          <TabsTrigger value="resumen">Resumen</TabsTrigger>
          <TabsTrigger value="flotaentrega">Flota / Entrega</TabsTrigger>
          <TabsTrigger value="almacen">Almacén</TabsTrigger>
          <TabsTrigger value="costo">Costo / HL</TabsTrigger>
          <TabsTrigger value="kpis">KPIs de distribución</TabsTrigger>
          <TabsTrigger value="planes">Planes & Reunión</TabsTrigger>
        </TabsList>

        {/* ─── Resumen: cuadro anual ─── */}
        <TabsContent value="resumen" className="space-y-4">
          <CuadroAnualCard data={data} proy={proyLive} />
        </TabsContent>

        {/* ─── Flota / Entrega ─── */}
        <TabsContent value="flotaentrega" className="space-y-4">
          <BotonHistoricoPdf sector="flota" anio={data.anio} />
          <FlotaTab data={data} proyLive={proyLive} escenario={escenario} canEdit={canEdit} run={run} isPending={isPending} />
        </TabsContent>

        {/* ─── Almacén ─── */}
        <TabsContent value="almacen" className="space-y-4">
          <BotonHistoricoPdf sector="almacen" anio={data.anio} />
          <AlmacenTab data={data} proyLive={proyLive} escenario={escenario} canEdit={canEdit} run={run} isPending={isPending} />
        </TabsContent>

        {/* ─── Costo / HL ─── */}
        <TabsContent value="costo" className="space-y-4">
          <CostoTab data={data} proyLive={proyLive} canEdit={canEdit} run={run} isPending={isPending} />
        </TabsContent>

        {/* ─── KPIs ─── */}
        <TabsContent value="kpis" className="space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">KPIs de distribución ({data.anioCerrado ? `diciembre ${data.anio}` : "mes en curso"})</CardTitle></CardHeader>
            <CardContent>
              <KpiObjetivosTable data={data} canEdit={canEdit} run={run} isPending={isPending} />
              <p className="mt-3 text-xs text-muted-foreground">
                Real calculado sobre los ruteos cerrados del mes, convertidos a CEq con el factor de Parámetros. «Entregas por viaje» se incorpora en una etapa próxima (requiere registrar viajes por unidad).
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Planes & Reunión ─── */}
        <TabsContent value="planes" className="space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Planes de acción (5W2H)</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {canEdit && <NuevoPlanForm run={run} isPending={isPending} />}
              <PlanesTable planes={data.planes} canEdit={canEdit} run={run} isPending={isPending} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">TOR — Reunión mensual de dimensionamiento</CardTitle></CardHeader>
            <CardContent><TorCard /></CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Subcomponentes ──────────────────────────────────────────────────────────

type RunFn = (fn: () => Promise<{ error?: string } | unknown>, ok: string) => void

// ─── Solapa Flota / Entrega — única (datos de entrada + resultados) ──────────

// Modal por celda (recurso de flota + mes): desglose por día de semana del volumen CEq vs capacidad.
function DetalleFlotaModal({ rol, mes, pesos, ceqPromBase, capCamionViaje, camionesDisp, zonas }: {
  rol: ProyeccionFlotaRol; mes: ProyeccionMes; pesos: number[]; ceqPromBase: number; capCamionViaje: number; camionesDisp: number; zonas: ZonaReparto[]
}) {
  const ceqProm = ceqPromBase * mes.indice
  // camiones por cobertura de zonas (mismo criterio que el cálculo del backend)
  const camionesDeVol = (ceqDia: number) => zonas.length > 0 && capCamionViaje > 0
    ? camionesPorZonasCli(ceqDia, ceqPromBase, zonas, capCamionViaje)
    : (capCamionViaje > 0 ? Math.ceil(ceqDia / capCamionViaje) : 0)
  const filas = DIAS_SEM.map((d, i) => {
    const ceqDia = Math.round(ceqProm * 6 * (pesos[i] ?? 0))
    const camionesDia = camionesDeVol(ceqDia)
    const necesarios = camionesDia * rol.tripulacion
    return { d, i, ceqDia, camionesDia, necesarios, over: necesarios > rol.dotacion, sv: camionesDia > camionesDisp }
  })
  const pico = Math.max(...filas.map((f) => f.necesarios))
  const algunaSV = filas.some((f) => f.sv)
  return (
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>{rol.rol} — {mesLabel(mes.mes)}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">
        Dotación: <b>{fmt(rol.dotacion)}</b>{rol.tripulacion !== 1 ? ` · ${fmt(rol.tripulacion)} por camión` : ""}. Capacidad de un camión: <b>{fmt(capCamionViaje)} CEq/día</b>. Volumen CEq prom del mes: <b>{fmt(Math.round(ceqProm))}/día</b> · índice ×{mes.indice.toFixed(2).replace(".", ",")}{mes.ajustePct !== 0 ? <> · <b className="text-sky-700">escenario {mes.ajustePct > 0 ? "+" : ""}{mes.ajustePct}%</b></> : null}.
      </p>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Día</TableHead><TableHead className="text-right">Volumen CEq</TableHead><TableHead className="text-right">Camiones</TableHead><TableHead className="text-right">Necesarios</TableHead><TableHead className="text-right">Dotación</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {filas.map((f) => (
            <TableRow key={f.d} className={f.over ? "bg-red-50" : ""}>
              <TableCell className="font-medium">{f.d}{(f.i === 3 || f.i === 4) ? " · pico" : ""}</TableCell>
              <TableCell className="text-right">{fmt(f.ceqDia)}</TableCell>
              <TableCell className="text-right">{fmt(f.camionesDia)}{f.sv ? " ⚠" : ""}</TableCell>
              <TableCell className={`text-right ${f.over ? "text-red-700 font-semibold" : ""}`}>{fmt(f.necesarios)}</TableCell>
              <TableCell className="text-right text-muted-foreground">{fmt(rol.dotacion)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-sm">
        {pico > rol.dotacion
          ? <>El pico (Jue/Vie) necesita <b className="text-red-700">{fmt(pico)}</b> y hay <b>{fmt(rol.dotacion)}</b> → refuerzo (contratar o 2ª vuelta).{algunaSV ? <b className="text-red-700"> ⚠ Algún día supera los {camionesDisp} camiones → 2ª vuelta obligada.</b> : null}</>
          : <>Incluso el día pico ({fmt(pico)}) se cubre con la dotación de <b>{fmt(rol.dotacion)}</b> → <b className="text-emerald-700">sin refuerzo</b>.</>}
      </p>
    </DialogContent>
  )
}

// Modal del MES EN CURSO para camiones: cómo se llega a los camiones necesarios
// (piso por cobertura de zonas, no solo volumen ÷ capacidad).
function DetalleHoyCamionesModal({ m, zonas, capCamVj, dispo, totalFlota, viajes }: {
  m: MetricasDistribucion; zonas: ZonaReparto[]; capCamVj: number; dispo: number; totalFlota: number; viajes: number
}) {
  // El promedio del mes es el volumen base; el excedente del día pico cae solo
  // en las zonas que absorben el crecimiento.
  const volProm = volumenPorZonaCli(m.volumenCeqPromedio, m.volumenCeqPromedio, zonas)
  const volPico = volumenPorZonaCli(m.volumenCeqPico, m.volumenCeqPromedio, zonas)
  const cam = (v: number, min: number) => Math.max(min, capCamVj > 0 ? Math.ceil(v / capCamVj) : 0)
  const filas = zonas.map((z) => {
    const vp = volProm.get(z.zona) ?? 0
    const vk = volPico.get(z.zona) ?? 0
    return {
      zona: z.zona, peso: z.peso, min: z.camiones_minimos, absorbe: z.absorbe_crecimiento,
      volProm: vp, volPico: vk,
      usa: cam(vp, z.camiones_minimos),
      usaPico: cam(vk, z.camiones_minimos),
      porVol: capCamVj > 0 ? Math.ceil(vp / capCamVj) : 0,
    }
  })
  const totalZonas = filas.reduce((s, f) => s + f.usa, 0)
  const totalPico = filas.reduce((s, f) => s + f.usaPico, 0)
  const porVolPuro = capCamVj > 0 ? Math.ceil(m.volumenCeqPromedio / capCamVj) : 0
  const estadoTxt = m.camionesNecesariosPico <= dispo ? "Cubre" : m.camionesNecesariosPromedio <= dispo ? "Refuerzo en pico" : `Faltan ${m.camionesNecesariosPromedio - dispo}`
  return (
    <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle>Camiones — {m.mes} · {estadoTxt}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">
        Demanda: volumen ruteado del mes (ruteo_cierres, {fmt(m.diasCerrados)} días cerrados) convertido a cajas equivalentes.
        Flota: {fmt(totalFlota)} unidades de distribución, <b>{fmt(dispo)} operativas</b> (el dimensionamiento las toma todas operativas; no descuenta las que estén en taller).
        Capacidad de un camión: <b>{fmt(Math.round(capCamVj))} CEq/día</b> ({fmt(viajes)} viaje{viajes === 1 ? "" : "s"}/día).
      </p>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Zona</TableHead><TableHead className="text-right">Peso</TableHead>
          <TableHead className="text-right">Mínimo</TableHead>
          <TableHead className="text-right">CEq día prom</TableHead><TableHead className="text-right">Camiones</TableHead>
          <TableHead className="text-right">CEq día pico</TableHead><TableHead className="text-right">Camiones</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {filas.map((f) => (
            <TableRow key={f.zona} className={f.absorbe ? "bg-sky-50/60" : ""}>
              <TableCell className="font-medium">
                {f.zona}
                {f.absorbe ? <span className="ml-1 text-[10px] font-normal text-sky-700">absorbe</span> : null}
              </TableCell>
              <TableCell className="text-right">{Math.round(f.peso * 100)}%</TableCell>
              <TableCell className="text-right text-muted-foreground">{f.min}</TableCell>
              <TableCell className="text-right text-muted-foreground">{fmt(Math.round(f.volProm))}</TableCell>
              <TableCell className={`text-right font-semibold ${f.usa > f.porVol ? "text-amber-700" : ""}`}>{f.usa}</TableCell>
              <TableCell className="text-right text-muted-foreground">{fmt(Math.round(f.volPico))}</TableCell>
              <TableCell className={`text-right font-semibold ${f.usaPico > f.usa ? "text-red-700" : ""}`}>{f.usaPico}</TableCell>
            </TableRow>
          ))}
          <TableRow className="border-t-2">
            <TableCell className="font-bold">Total necesarios</TableCell>
            <TableCell colSpan={3} className="text-right text-xs text-muted-foreground">contra {fmt(dispo)} operativas</TableCell>
            <TableCell className="text-right font-bold">{totalZonas}</TableCell>
            <TableCell />
            <TableCell className="text-right font-bold">{totalPico}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <div className="rounded-md border-l-4 border-sky-400 bg-sky-50 p-3 text-sm">
        <p className="mb-1 font-semibold">Qué significa</p>
        <p>
          Por volumen puro alcanzarían <b>{porVolPuro}</b> camiones ({fmt(m.volumenCeqPromedio)} CEq ÷ {fmt(Math.round(capCamVj))}),
          pero cada zona necesita un mínimo de unidades para llegar aunque no vayan llenas → el piso real es <b>{totalZonas}</b>.
          {m.camionesNecesariosPico > m.camionesNecesariosPromedio
            ? <> En el día pico ({fmt(m.volumenCeqPico)} CEq) suben a <b>{m.camionesNecesariosPico}</b>.</>
            : null}
          {zonas.some((z) => z.absorbe_crecimiento) && (
            <> El volumen que excede el día promedio no se reparte entre las cinco zonas: cae en{" "}
              <b>{zonas.filter((z) => z.absorbe_crecimiento).map((z) => z.zona).join(" y ")}</b>, que es donde sale el camión extra.</>
          )}
          {" "}
          {m.camionesNecesariosPico <= dispo
            ? <><b className="text-emerald-700">La flota operativa cubre incluso el pico.</b></>
            : m.camionesNecesariosPromedio <= dispo
              ? <><b className="text-amber-700">En el pico faltan {m.camionesNecesariosPico - dispo}</b> → 2ª vuelta o refuerzo esos días.</>
              : <><b className="text-red-700">Faltan {m.camionesNecesariosPromedio - dispo} en un día promedio</b> → 2ª vuelta obligada o sumar unidades.</>}
        </p>
      </div>
    </DialogContent>
  )
}

// Modal del MES EN CURSO para choferes / ayudantes.
function DetalleHoyRepartoModal({ nombre, r, mes, camionesProm, camionesPico, usaObservada, ausentismo }: {
  nombre: string; r: RolReparto; mes: string; camionesProm: number; camionesPico: number; usaObservada: boolean; ausentismo: number
}) {
  const dot = Math.round(r.dotacionProm)
  const brecha = r.fteNecesariosProm - dot
  const brechaPico = r.fteNecesariosPico - dot
  const estadoTxt = r.fteNecesariosPico <= dot ? "Cubre" : r.fteNecesariosProm <= dot ? "Refuerzo en pico" : `Faltan ${brecha}`
  const pasos: Array<[string, string, string]> = [
    ["Camiones necesarios (promedio)", `${camionesProm}`, "del cálculo por zonas de reparto"],
    ["Camiones necesarios (pico)", `${camionesPico}`, "día de mayor volumen"],
    ["Tripulación por camión", `${fmt(r.porCamion)}`, "editable en Datos de entrada"],
    ["Necesarios (promedio)", `${r.fteNecesariosProm}`, `${camionesProm} camiones × ${fmt(r.porCamion)}`],
    ["Necesarios (pico)", `${r.fteNecesariosPico}`, `${camionesPico} camiones × ${fmt(r.porCamion)}`],
    ["Dotación considerada", `${fmt(dot)}`, usaObservada
      ? "promedio real de personas distintas por día (registros_vehiculos, egresos) — ya trae el ausentismo implícito"
      : `plantel cargado a mano${ausentismo > 0 ? `, menos ${Math.round(ausentismo * 100)}% de ausentismo` : ""}`],
    ["Dotación observada", `${fmt(Math.round(r.dotacionObservada))}`, "promedio real diario del mes, siempre como referencia"],
  ]
  return (
    <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle className="capitalize">{nombre} — {mes} · {estadoTxt}</DialogTitle></DialogHeader>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Paso</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>De dónde sale</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {pasos.map(([k, v, d]) => (
            <TableRow key={k}>
              <TableCell className="font-medium">{k}</TableCell>
              <TableCell className="whitespace-nowrap text-right font-semibold">{v}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{d}</TableCell>
            </TableRow>
          ))}
          <TableRow className="border-t-2">
            <TableCell className="font-bold">Brecha (promedio)</TableCell>
            <TableCell className={`text-right font-bold ${brecha > 0 ? "text-red-700" : "text-emerald-700"}`}>{brecha > 0 ? `faltan ${brecha}` : `sobran ${Math.abs(brecha)}`}</TableCell>
            <TableCell className="text-xs text-muted-foreground">necesarios − dotación</TableCell>
          </TableRow>
          <TableRow>
            <TableCell className="font-bold">Brecha (pico)</TableCell>
            <TableCell className={`text-right font-bold ${brechaPico > 0 ? "text-red-700" : "text-emerald-700"}`}>{brechaPico > 0 ? `faltan ${brechaPico}` : `sobran ${Math.abs(brechaPico)}`}</TableCell>
            <TableCell className="text-xs text-muted-foreground">necesarios en el pico − dotación</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <div className="rounded-md border-l-4 border-sky-400 bg-sky-50 p-3 text-sm">
        <p className="mb-1 font-semibold">Qué significa</p>
        <p>
          {brecha > 0
            ? <>Faltan <b className="text-red-700">{brecha}</b> ya en un día promedio: cada camión que sale necesita {fmt(r.porCamion)} y hoy salen {fmt(dot)} personas por día. Sin refuerzo, algún camión no sale o va incompleto.</>
            : brechaPico > 0
              ? <>Alcanza en el día promedio, pero el pico pide <b>{r.fteNecesariosPico}</b> y hay <b>{fmt(dot)}</b> → <b className="text-amber-700">faltan {brechaPico} los días fuertes</b> (contratar, horas extra o 2ª vuelta).</>
              : <>La dotación de <b>{fmt(dot)}</b> cubre incluso el pico ({r.fteNecesariosPico}). Holgura: <b className="text-emerald-700">{dot - r.fteNecesariosPico}</b> en el día más cargado.</>}
          {usaObservada ? <> Ojo: la dotación es el <b>promedio real observado</b>, así que ya incluye las ausencias del mes.</> : null}
        </p>
      </div>
    </DialogContent>
  )
}

/** Botón que descarga el PDF "Cómo fue enero–junio" del sector (volumen presupuestado). */
function BotonHistoricoPdf({ sector, anio }: { sector: "flota" | "almacen"; anio: number }) {
  return (
    <div className="flex justify-end">
      <Button
        size="sm"
        variant="outline"
        onClick={() => window.open(`/api/planeamiento/dimensionamiento/historico/pdf?sector=${sector}&anio=${anio}`, "_blank")}
      >
        📄 Cómo fue enero–junio {anio} (PDF)
      </Button>
    </div>
  )
}

function FlotaTab({ data, proyLive, escenario, canEdit, run, isPending }: { data: DimData; proyLive: ProyeccionData | null; escenario: PctEscenario; canEdit: boolean; run: RunFn; isPending: boolean }) {
  const m = data.metricas
  const rep = data.reparto
  const proy = proyLive
  const dispo = data.unidadesDisponibles
  const [c, setC] = useState({
    choferes_por_camion: String(data.config.choferes_por_camion),
    ayudantes_por_camion: String(data.config.ayudantes_por_camion),
    dotacion_choferes: String(data.config.dotacion_choferes),
    dotacion_ayudantes: String(data.config.dotacion_ayudantes),
    ausentismo_reparto: String(data.config.ausentismo_reparto),
  })
  const [zonas, setZonas] = useState(data.zonas.map((z) => ({ zona: z.zona, peso: String(z.peso), camiones_minimos: String(z.camiones_minimos), absorbe: z.absorbe_crecimiento })))
  const umbral = data.config.umbral_ocupacion_ociosa
  // ocupacion: fracción de la capacidad que usa la demanda promedio (CEq ÷ instalada para
  // camiones; necesarios ÷ dotación para la tripulación). Debajo del umbral → capacidad ociosa.
  const estado = (nec: number, dot: number, pico: number, ocupacion?: number) => {
    if (nec > dot) return { t: `Faltan ${nec - dot}`, c: "text-red-700 font-semibold" }
    if (pico > dot) return { t: "Refuerzo en pico", c: "text-amber-700" }
    if (dot > 0 && pico === dot) return { t: `Al límite: el pico usa los ${fmt(dot)}`, c: "text-amber-700" }
    const oc = ocupacion ?? (dot > 0 ? nec / dot : 1)
    if (oc > 0 && oc < umbral) return { t: `Capacidad ociosa (${Math.round(oc * 100)} %)`, c: "text-sky-700 font-semibold" }
    return { t: "Cubre", c: "text-emerald-700" }
  }
  // capacidad de un camión por día (CEq) para el desglose por zona
  const capCamVj = dispo > 0 ? data.capacidadInstaladaDiaria / dispo : 0
  const volProm = m?.volumenCeqPromedio ?? 0
  const sumaPesos = zonas.reduce((s, z) => s + (Number(z.peso) || 0), 0)
  const camZona = (peso: number, min: number) => Math.max(min, capCamVj > 0 ? Math.ceil((volProm * peso) / capCamVj) : 0)

  return (
    <div className="space-y-6">
      {/* ════ SECCIÓN 1 — DATOS DE ENTRADA ════ */}
      {canEdit && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">1 · Datos de entrada</h3>
          <ConfigCard config={data.config} run={run} isPending={isPending} />
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Capacidad de la flota — CEq por unidad ({data.flota.length})</CardTitle></CardHeader>
            <CardContent>
              {data.flota.length === 0 ? <p className="text-sm text-muted-foreground">No hay unidades con sector «distribución».</p>
                : <FlotaTable flota={data.flota} canEdit={canEdit} run={run} isPending={isPending} />}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Tripulación y dotación de reparto</CardTitle></CardHeader>
            <CardContent className="flex flex-wrap items-end gap-4">
              <div><Label className="text-xs">Dotación choferes</Label><Input type="number" step="1" className="h-8 w-24" value={c.dotacion_choferes} onChange={(e) => setC((s) => ({ ...s, dotacion_choferes: e.target.value }))} /></div>
              <div><Label className="text-xs">Dotación ayudantes</Label><Input type="number" step="1" className="h-8 w-24" value={c.dotacion_ayudantes} onChange={(e) => setC((s) => ({ ...s, dotacion_ayudantes: e.target.value }))} /></div>
              <div><Label className="text-xs">Choferes por camión</Label><Input type="number" step="0.1" className="h-8 w-24" value={c.choferes_por_camion} onChange={(e) => setC((s) => ({ ...s, choferes_por_camion: e.target.value }))} /></div>
              <div><Label className="text-xs">Ayudantes por camión</Label><Input type="number" step="0.1" className="h-8 w-24" value={c.ayudantes_por_camion} onChange={(e) => setC((s) => ({ ...s, ayudantes_por_camion: e.target.value }))} /></div>
              <div><Label className="text-xs">Ausentismo (0–1)</Label><Input type="number" step="0.01" className="h-8 w-24" value={c.ausentismo_reparto} onChange={(e) => setC((s) => ({ ...s, ausentismo_reparto: e.target.value }))} /></div>
              <Button size="sm" disabled={isPending} onClick={() => run(() => guardarConfigDim({ ...data.config, choferes_por_camion: Number(c.choferes_por_camion), ayudantes_por_camion: Number(c.ayudantes_por_camion), dotacion_choferes: Number(c.dotacion_choferes), dotacion_ayudantes: Number(c.dotacion_ayudantes), ausentismo_reparto: Number(c.ausentismo_reparto) }), "Tripulación y dotación guardadas")}>Guardar</Button>
              {rep && <p className="w-full text-xs text-muted-foreground">Dotación de choferes/ayudantes: poné tu plantel real; si lo dejás en <b>0</b> se usa el promedio real de <b>registros_vehiculos</b> (egresos dpo-app): <b>{fmt(Math.round(rep.choferes.dotacionObservada))} choferes</b> y <b>{fmt(Math.round(rep.ayudantes.dotacionObservada))} ayudantes</b> por día. <b>Ausentismo</b>: dejalo en 0 si usás el promedio real (ya trae las ausencias implícitas); cargalo (ej. 0,08) solo si ponés el plantel nominal. Tripulación = personas por camión. Viajes/día y capacidad CEq se configuran arriba.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Zonas de reparto (cobertura geográfica)</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Zona</TableHead><TableHead className="text-right">Peso (%)</TableHead><TableHead className="text-right">Camiones mín.</TableHead><TableHead className="text-center">Absorbe crecimiento</TableHead><TableHead className="text-right">Camiones hoy</TableHead><TableHead></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {zonas.map((z, i) => (
                    <TableRow key={i}>
                      <TableCell><Input className="h-8 w-44" value={z.zona} onChange={(e) => setZonas((s) => s.map((x, j) => j === i ? { ...x, zona: e.target.value } : x))} /></TableCell>
                      <TableCell className="text-right"><Input type="number" step="0.01" className="h-8 w-20" value={z.peso} onChange={(e) => setZonas((s) => s.map((x, j) => j === i ? { ...x, peso: e.target.value } : x))} /></TableCell>
                      <TableCell className="text-right"><Input type="number" step="1" className="h-8 w-20" value={z.camiones_minimos} onChange={(e) => setZonas((s) => s.map((x, j) => j === i ? { ...x, camiones_minimos: e.target.value } : x))} /></TableCell>
                      <TableCell className="text-center">
                        <input type="checkbox" className="h-4 w-4 cursor-pointer accent-sky-600" checked={z.absorbe}
                          onChange={(e) => setZonas((s) => s.map((x, j) => j === i ? { ...x, absorbe: e.target.checked } : x))} />
                      </TableCell>
                      <TableCell className="text-right font-semibold">{camZona(Number(z.peso) || 0, Number(z.camiones_minimos) || 0)}</TableCell>
                      <TableCell className="text-right"><button className="text-xs text-red-600 hover:underline" onClick={() => setZonas((s) => s.filter((_, j) => j !== i))}>quitar</button></TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="border-t-2">
                    <TableCell className="font-bold">Total</TableCell>
                    <TableCell className={`text-right font-bold ${Math.abs(sumaPesos - 1) > 0.001 ? "text-amber-600" : ""}`}>{Math.round(sumaPesos * 100)}%</TableCell>
                    <TableCell className="text-right font-bold">{zonas.reduce((s, z) => s + (Number(z.camiones_minimos) || 0), 0)}</TableCell>
                    <TableCell />
                    <TableCell className="text-right font-bold">{zonas.reduce((s, z) => s + camZona(Number(z.peso) || 0, Number(z.camiones_minimos) || 0), 0)}</TableCell>
                    <TableCell></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              <div className="flex items-center gap-3">
                <Button size="sm" variant="outline" onClick={() => setZonas((s) => [...s, { zona: "", peso: "0", camiones_minimos: "1", absorbe: false }])}>+ Zona</Button>
                <Button size="sm" disabled={isPending} onClick={() => run(() => guardarZonasReparto(zonas.map((z) => ({ zona: z.zona, peso: Number(z.peso), camiones_minimos: Number(z.camiones_minimos), absorbe_crecimiento: z.absorbe }))), "Zonas guardadas")}>Guardar zonas</Button>
                {Math.abs(sumaPesos - 1) > 0.001 && <span className="text-xs text-amber-600">Los pesos suman {Math.round(sumaPesos * 100)}% (idealmente 100%).</span>}
              </div>
              <p className="text-xs text-muted-foreground">
                Cada zona toma su parte del volumen (peso) y necesita un mínimo de camiones por distancia. «Camiones hoy» = máx(mínimo, volumen×peso ÷ capacidad) con el volumen promedio del mes ({fmt(volProm)} CEq). El total es la flota que se necesita por cobertura, aunque por capacidad pura entrarían menos.
                {" "}<b>Absorbe crecimiento</b>: el volumen que supera el día promedio —porque crece el mes o porque es un día pico— no se reparte entre todas las zonas, cae solo en las tildadas. Es lo que pasa en la calle: las zonas chicas se cubren con su camión de siempre y el camión extra sale a las grandes.
              </p>
            </CardContent>
          </Card>
          {proy && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Volumen proyectado (HL/mes) — del presupuesto + escenario</CardTitle></CardHeader>
              <CardContent>
                <VolumenProyectadoTable proy={proy} saved={data.proyeccion} escenario={escenario} canEdit={canEdit} run={run} isPending={isPending} />
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ════ SECCIÓN 2 — RESULTADOS ════ */}
      {data.metricasError && <p className="text-sm text-red-600">Error leyendo ruteo: {data.metricasError}</p>}
      {!m && !data.metricasError && <p className="text-sm text-muted-foreground">Sin ruteos cerrados este mes para calcular la demanda.</p>}
      {m && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">2 · Resultado — flota vs demanda ({m.mes})</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow>
                <TableHead>Recurso</TableHead><TableHead className="text-right">Demanda/día</TableHead><TableHead className="text-right">Capacidad / Dotación</TableHead><TableHead className="text-right">Necesarios</TableHead><TableHead>Estado</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-medium">Camiones</TableCell>
                  <TableCell className="text-right">{fmt(m.volumenCeqPromedio)} CEq <span className="text-xs text-muted-foreground">(pico {fmt(m.volumenCeqPico)})</span></TableCell>
                  <TableCell className="text-right">{fmt(dispo)} unid · {fmt(Math.round(data.capacidadInstaladaDiaria))} CEq</TableCell>
                  <TableCell className="text-right font-semibold">{m.camionesUsadosPico ?? m.camionesNecesariosPico}{(m.segundasVueltasPico ?? 0) > 0 ? <span className="text-red-700"> + {m.segundasVueltasPico} 2ª vuelta{m.segundasVueltasPico === 1 ? "" : "s"}</span> : null} <span className="text-xs font-normal text-muted-foreground">(día pico · prom. {m.camionesNecesariosPromedio}{(m.segundasVueltasMes ?? 0) > 0 ? ` · ${m.segundasVueltasMes} 2ª vueltas en el mes` : ""})</span></TableCell>
                  <TableCell className="p-0">
                    <Dialog>
                      <DialogTrigger className={`block w-full cursor-pointer px-3 py-2 text-left underline decoration-dotted underline-offset-4 hover:brightness-95 ${estado(m.camionesNecesariosPico, dispo, m.camionesNecesariosPico, m.ocupacionPromedio / 100).c}`}>
                        {estado(m.camionesNecesariosPico, dispo, m.camionesNecesariosPico, m.ocupacionPromedio / 100).t} <span className="text-[10px] font-normal text-muted-foreground">¿por qué?</span>
                      </DialogTrigger>
                      <DetalleHoyCamionesModal m={m} zonas={data.zonas} capCamVj={capCamVj} dispo={dispo} totalFlota={data.flota.length} viajes={data.config.viajes_por_dia} />
                    </Dialog>
                  </TableCell>
                </TableRow>
                {rep && (["choferes", "ayudantes"] as const).map((k) => {
                  const r = rep[k]; const dot = Math.round(r.dotacionProm); const e = estado(r.fteNecesariosProm, dot, r.fteNecesariosPico)
                  const cargadoAMano = k === "choferes" ? data.config.dotacion_choferes > 0 : data.config.dotacion_ayudantes > 0
                  return (
                    <TableRow key={k}>
                      <TableCell className="font-medium capitalize">{k}</TableCell>
                      <TableCell className="text-right text-muted-foreground">{m.camionesNecesariosPromedio} camiones × {fmt(r.porCamion)}</TableCell>
                      <TableCell className="text-right">{fmt(dot)} <span className="text-xs text-muted-foreground">(real)</span></TableCell>
                      <TableCell className="text-right font-semibold">{r.fteNecesariosPico} <span className="text-xs font-normal text-muted-foreground">(día pico)</span></TableCell>
                      <TableCell className="p-0">
                        <Dialog>
                          <DialogTrigger className={`block w-full cursor-pointer px-3 py-2 text-left underline decoration-dotted underline-offset-4 hover:brightness-95 ${e.c}`}>
                            {e.t} <span className="text-[10px] font-normal text-muted-foreground">¿por qué?</span>
                          </DialogTrigger>
                          <DetalleHoyRepartoModal nombre={k} r={r} mes={m.mes} camionesProm={m.camionesNecesariosPromedio} camionesPico={m.camionesNecesariosPico} usaObservada={!cargadoAMano} ausentismo={data.config.ausentismo_reparto} />
                        </Dialog>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <p className="mt-2 text-xs text-muted-foreground">Camiones necesarios = máx(mínimo de cobertura por zona, volumen CEq × peso de la zona ÷ capacidad por camión). Choferes/ayudantes = camiones × tripulación. <b>Lo que se necesita en el mes es lo del día pico</b>: la flota no se promedia, el pedido de ese día sale ese día. Dotación de reparto = plantel cargado o promedio real diario (registros_vehiculos). «Cubre» = alcanza incluso en el pico · «Capacidad ociosa» = la demanda promedio usa menos del {Math.round(umbral * 100)} % de la capacidad (para camiones, CEq ÷ capacidad instalada de {fmt(Math.round(data.capacidadInstaladaDiaria))} CEq). <b>Tocá el estado</b> para ver el desglose por zona y el cálculo paso a paso.</p>
          </CardContent>
        </Card>
      )}

      {proy && proy.flota.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Proyección a diciembre — días con 2ª vuelta o falta de gente, y sobrantes</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Recurso</TableHead>{proy.meses.map((mm) => (<TableHead key={mm.mes} className="text-right">{mesLabel(mm.mes)}</TableHead>))}</TableRow></TableHeader>
              <TableBody>
                <TableRow className="bg-slate-50">
                  <TableCell className="text-xs font-medium">Ocupación de flota <span className="font-normal text-muted-foreground">(CEq ÷ {fmt(proy.capacidadInstalada)})</span></TableCell>
                  {proy.ocupacionMes.map((oc, i) => (
                    <TableCell key={i} className={`text-right text-xs ${oc > 0 && oc < proy.umbralOciosa ? "text-sky-700 font-semibold" : ""}`}>{Math.round(oc * 100)} %</TableCell>
                  ))}
                </TableRow>
                {proy.flota.map((r) => (
                  <TableRow key={r.rol}>
                    <TableCell className="font-medium">{r.rol} <span className="text-xs text-muted-foreground">({fmt(r.dotacion)})</span></TableCell>
                    {r.diasRefuerzo.map((d, i) => {
                      const sv = r.segundaVueltaMeses[i]
                      const sobran = r.sobran?.[i] ?? 0
                      const oc = r.rol === "Camiones" ? (proy.ocupacionMes[i] ?? 0) : (r.dotacion > 0 ? (r.necesariosProm?.[i] ?? 0) / r.dotacion : 1)
                      const ociosa = d === 0 && oc > 0 && oc < proy.umbralOciosa
                      const cls = d > 0 ? (sv ? "bg-red-100 text-red-700 font-semibold" : "bg-amber-50 text-amber-700") : ociosa ? "text-sky-700" : "text-emerald-700"
                      return (
                        <TableCell key={i} className="p-0">
                          <Dialog>
                            <DialogTrigger className={`block w-full cursor-pointer px-3 py-2 text-right hover:brightness-95 ${cls}`}>
                              {d > 0 ? `${d} días ${r.rol === "Camiones" ? `con 2ª vuelta (${fmt(r.segundasVueltas?.[i] ?? 0)} vueltas)` : "falta gente"}` : (r.diasFlotaCompleta?.[i] ?? 0) > 0 ? <span className="font-semibold text-amber-700">{r.diasFlotaCompleta[i]} días con los {fmt(r.dotacion)}</span> : "✓"}
                              {d === 0 && sobran > 0 ? <span className={`block text-[10px] ${ociosa ? "font-semibold" : "font-normal text-muted-foreground"}`}>sobran {fmt(sobran)}</span> : null}
                            </DialogTrigger>
                            <DetalleFlotaModal rol={r} mes={proy.meses[i]} pesos={proy.pesos} ceqPromBase={proy.flotaCeqPromBase} capCamionViaje={proy.capCamionViaje} camionesDisp={proy.camionesDisp} zonas={data.zonas} />
                          </Dialog>
                        </TableCell>
                      )
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-2 text-xs text-muted-foreground">Camiones: la flota es siempre el máximo (los {fmt(proy.camionesDisp)} disponibles); «N días con 2ª vuelta (M vueltas)» = días en que el volumen pide más camiones de los que hay, y M = cuántos vuelven a cargar y salen de nuevo en el mes (un día que pide 12 son 10 camiones + 2 segundas vueltas, con la misma tripulación). Hasta {fmt(proy.camionesDisp)} es una vuelta común. Choferes y ayudantes: «N días falta gente» = días en que hacen falta más personas que las del plantel. «N días con los 10» = días que usan toda la dotación en una vuelta común, sin margen: cualquier unidad en taller o ausencia ya obliga a 2ª vuelta o refuerzo. Fondo <span className="font-medium text-red-700">rojo fuerte</span> = algún día supera los {proy.camionesDisp} camiones (2ª vuelta obligada). «sobran N» = dotación menos necesarios en el día promedio del mes; en <span className="font-medium text-sky-700">azul</span> cuando la ocupación queda por debajo del {Math.round(proy.umbralOciosa * 100)} % (capacidad ociosa: evaluar reasignación o reducción, SOP §8). Tocá una celda para ver el desglose por día.</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ─── Solapa Almacén (dotación) — única, autocontenida ────────────────────────

const PARAM_ROLES = [
  { n: "Pickeros", dot: "dotacion_almacen", prod: "prod_bul_hh", util: "util_pickeros", u: "bul/HH", stepProd: "1" },
  { n: "Clasificadores", dot: "dotacion_clasif", prod: "prod_clasif_pal_h", util: "util_clasif", u: "pal/HH", stepProd: "0.1" },
  { n: "Tareas generales", dot: "dotacion_reempaque", prod: "prod_reempaque_bul_hh", util: "util_reempaque", u: "bul/HH", stepProd: "1" },
  { n: "Maquinistas", dot: "dotacion_maquinistas", prod: "prod_pal_h", util: "util_maquinistas", u: "pal/HH", stepProd: "0.1" },
] as const

const DIAS_SEM = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]

// Modal por celda (rol + mes): explica el "por qué" de ESE mes — volumen por día de semana vs capacidad.
function DetalleCeldaModal({ rol, mes, pesos, horasExtraMes, volDiaMes }: { rol: ProyeccionAlmacenRol; mes: ProyeccionMes; pesos: number[]; horasExtraMes: number; volDiaMes: number }) {
  const cap = rol.capDiaria
  // Clasificadores: demanda uniforme en HL (presupuesto retornable ÷ días hábiles), sin pico por día de semana.
  if (rol.unidadVol === "HL") {
    const supera = volDiaMes > cap
    return (
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{rol.rol} — {mesLabel(mes.mes)}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">
          Capacidad: <b>{fmt(cap)} HL/día</b> ({fmt(Math.round(cap / 6))} pal · dotación efectiva {rol.dotacionEfectiva} × {fmt(rol.prodH)} HL/HH). Demanda uniforme del mes (presupuesto retornable ÷ días hábiles): <b>{fmt(volDiaMes)} HL/día</b> ({fmt(Math.round(volDiaMes / 6))} pal/día).
        </p>
        <p className="text-sm">
          {supera
            ? <>La demanda diaria (<b>{fmt(volDiaMes)}</b>) supera la capacidad de <b>{fmt(cap)}</b> → <b className="text-red-700">{fmt(horasExtraMes)} h extra</b> en el mes (todos los días hábiles).</>
            : <>La demanda diaria (<b>{fmt(volDiaMes)}</b>) queda por debajo de la capacidad (<b>{fmt(cap)}</b>) → <b className="text-emerald-700">cubre sin horas extra</b>.</>}
        </p>
      </DialogContent>
    )
  }
  const volProm = rol.volPromBase * mes.indice
  const fijo = rol.volFijo ?? 0 // horas fijas de tareas generales: no escalan con el volumen
  const vals = DIAS_SEM.map((_, d) => Math.round((volProm * 6 * (pesos[d] ?? 0) + fijo) * 10) / 10)
  const pico = Math.max(...vals), bajo = Math.min(...vals)
  const supera = pico > cap
  return (
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>{rol.rol} — {mesLabel(mes.mes)}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">
        Capacidad: <b>{fmt(cap)} {rol.unidadVol}/día</b> (dotación {rol.dotacionEfectiva != null && rol.dotacionEfectiva < rol.dotacion ? <>efectiva {fmt(rol.dotacionEfectiva)} de {rol.dotacion}</> : rol.dotacion}{rol.unidadVol === "horas" ? <> × {fmt(rol.capPersona)} h efectivas por persona</> : <> × {fmt(rol.prodH)} {rol.unidadVol}/HH</>}). Volumen prom del mes (presupuesto): <b>{fmt(Math.round((volProm + fijo) * 10) / 10)} {rol.unidadVol}/día</b>{fijo > 0 ? <> (de las cuales <b>{fmt(fijo)} h fijas</b> que no dependen del volumen)</> : null} · índice ×{mes.indice.toFixed(2).replace(".", ",")}{mes.ajustePct !== 0 ? <> · <b className="text-sky-700">escenario {mes.ajustePct > 0 ? "+" : ""}{mes.ajustePct}%</b></> : null}.
      </p>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Día</TableHead><TableHead className="text-right">Volumen</TableHead><TableHead className="text-right">Capacidad</TableHead><TableHead className="text-right">Diferencia</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {DIAS_SEM.map((d, i) => {
            const v = vals[i], over = v > cap
            return (
              <TableRow key={d} className={over ? "bg-red-50" : ""}>
                <TableCell className="font-medium">{d}{(i === 3 || i === 4) ? " · pico" : ""}</TableCell>
                <TableCell className={`text-right ${over ? "text-red-700 font-semibold" : ""}`}>{fmt(v)}</TableCell>
                <TableCell className="text-right text-muted-foreground">{fmt(cap)}</TableCell>
                <TableCell className={`text-right ${over ? "text-red-700" : "text-emerald-700"}`}>{over ? `+${fmt(v - cap)}` : fmt(v - cap)}</TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      <p className="text-sm">
        {supera
          ? <>El pico (Jue/Vie = <b>{fmt(pico)}</b>) supera la capacidad de <b>{fmt(cap)}</b> → <b className="text-red-700">{fmt(horasExtraMes)} h extra</b> en el mes. El día más flojo es <b>{fmt(bajo)}</b>.</>
          : <>Incluso el día pico (<b>{fmt(pico)}</b>) queda por debajo de la capacidad (<b>{fmt(cap)}</b>) → <b className="text-emerald-700">cubre sin horas extra</b>. Día más flojo {fmt(bajo)}.</>}
      </p>
    </DialogContent>
  )
}

// Modal del MES EN CURSO: abre desde la columna Estado y explica paso a paso de dónde
// sale el «Cubre» / «Extras en pico» / «Faltan N», con la fuente de cada dato. El caso
// típico es «Faltan 0,2»: no falta gente, es el colchón de ausentismo contra un
// necesario, expresado con un decimal para que ambos lados sean comparables.
function DetalleHoyAlmacenModal({ nombre, r, mes, unidad, esHL, horasTurno, ausentismo, fuente }: {
  nombre: string; r: RolFte; mes: string; unidad: string; esHL: boolean; horasTurno: number; ausentismo: number; fuente: string
}) {
  const paletas = (v: number) => `${fmt(Math.round(v / 6))} pal`
  const uv = (v: number) => `${fmt(v)} ${unidad}${esHL ? ` (${paletas(v)})` : ""}`
  const capTotal = Math.round(r.capDiariaFte * r.dotacionEfectiva)
  const brechaProm = Math.round((r.fteNecesariosProm - r.dotacionEfectiva) * 10) / 10
  const brechaPico = Math.round((r.fteNecesariosPico - r.dotacionEfectiva) * 10) / 10
  const deficitProm = Math.max(0, r.volumenProm - capTotal)
  const deficitPico = Math.max(0, r.volumenPico - capTotal)
  // productividad efectiva por hora-hombre (ya descontada la utilización del turno)
  const prodEfHora = r.productividad * r.utilizacion
  const hhExtra = (falt: number) => (prodEfHora > 0 ? Math.round((falt / prodEfHora) * 10) / 10 : 0)
  const cubrePorVolumen = deficitProm === 0
  const alcanzaNominal = r.fteNecesariosProm <= r.dotacion
  const estadoTxt = r.fteNecesariosPico <= r.dotacionEfectiva ? "Cubre"
    : r.fteNecesariosProm <= r.dotacionEfectiva ? "Extras en pico" : `Faltan ${fmt(brechaProm)}`
  const pasos: Array<[string, string, string]> = [
    ["Demanda promedio / día", uv(r.volumenProm), `promedio de ${fmt(r.diasConDatos)} días con dato`],
    ["Demanda del día pico", uv(r.volumenPico), "día de mayor volumen del mes"],
    ["Productividad", `${fmt(r.productividad)} ${esHL ? "HL" : unidad}/HH`, esHL ? "estándar en pal/HH × 6 HL/paleta" : "por hora-hombre trabajada"],
    ["Horas de turno × utilización", `${fmt(horasTurno)} h × ${Math.round(r.utilizacion * 100)}% = ${fmt(Math.round(horasTurno * r.utilizacion * 10) / 10)} h`, "horas efectivas sobre la tarea"],
    ["Capacidad por persona / día", uv(r.capDiariaFte), "productividad × horas × utilización"],
    ["Necesarios (promedio)", `${fmt(r.fteNecesariosProm)}`, `${fmt(r.volumenProm)} ÷ ${fmt(r.capDiariaFte)} por persona`],
    ["Necesarios (pico)", `${fmt(r.fteNecesariosPico)}`, `${fmt(r.volumenPico)} ÷ ${fmt(r.capDiariaFte)} por persona`],
    ["Dotación nominal", `${fmt(r.dotacion)}`, "personas cargadas en Datos de entrada"],
    ["Ausentismo", `${Math.round(ausentismo * 100)}%`, "vacaciones, licencias y faltas"],
    ["Dotación efectiva", `${fmt(r.dotacionEfectiva)}`, `${fmt(r.dotacion)} × (1 − ${Math.round(ausentismo * 100)}%) — contra esto se compara`],
    ["Capacidad del equipo / día", uv(capTotal), `${fmt(r.capDiariaFte)} × ${fmt(r.dotacionEfectiva)}`],
  ]
  return (
    <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle>{nombre} — {mes} · {estadoTxt}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">{fuente}</p>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Paso</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>De dónde sale</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {pasos.map(([k, v, d]) => (
            <TableRow key={k}>
              <TableCell className="font-medium">{k}</TableCell>
              <TableCell className="whitespace-nowrap text-right font-semibold">{v}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{d}</TableCell>
            </TableRow>
          ))}
          <TableRow className="border-t-2">
            <TableCell className="font-bold">Brecha (promedio)</TableCell>
            <TableCell className={`text-right font-bold ${brechaProm > 0 ? "text-red-700" : "text-emerald-700"}`}>
              {brechaProm > 0 ? `faltan ${fmt(brechaProm)}` : `sobran ${fmt(Math.abs(brechaProm))}`}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">necesarios − dotación efectiva</TableCell>
          </TableRow>
          <TableRow>
            <TableCell className="font-bold">Brecha (pico)</TableCell>
            <TableCell className={`text-right font-bold ${brechaPico > 0 ? "text-red-700" : "text-emerald-700"}`}>
              {brechaPico > 0 ? `faltan ${fmt(brechaPico)}` : `sobran ${fmt(Math.abs(brechaPico))}`}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">necesarios en el pico − dotación efectiva</TableCell>
          </TableRow>
        </TableBody>
      </Table>

      <div className="rounded-md border bg-slate-50 p-3 text-sm">
        <p className="mb-1 font-semibold">Chequeo por volumen (sin redondear a personas)</p>
        <p className="text-muted-foreground">
          El equipo mueve <b>{uv(capTotal)}</b> por día. La demanda promedio es <b>{uv(r.volumenProm)}</b> y la del pico <b>{uv(r.volumenPico)}</b>.
        </p>
        <ul className="mt-1 list-disc pl-5">
          <li>Día promedio: {deficitProm > 0
            ? <>quedan <b className="text-red-700">{uv(deficitProm)}</b> sin cubrir ≈ <b>{fmt(hhExtra(deficitProm))} hora-hombre extra</b>.</>
            : <><b className="text-emerald-700">cubre</b>, con {uv(capTotal - r.volumenProm)} de holgura.</>}
          </li>
          <li>Día pico: {deficitPico > 0
            ? <>quedan <b className="text-red-700">{uv(deficitPico)}</b> sin cubrir ≈ <b>{fmt(hhExtra(deficitPico))} hora-hombre extra</b>.</>
            : <><b className="text-emerald-700">cubre</b>, con {uv(capTotal - r.volumenPico)} de holgura.</>}
          </li>
        </ul>
      </div>

      <div className="rounded-md border-l-4 border-sky-400 bg-sky-50 p-3 text-sm">
        <p className="mb-1 font-semibold">Qué significa</p>
        {brechaProm > 0 && brechaProm < 1 && alcanzaNominal ? (
          <p>
            <b>No falta gente en el plantel.</b> Con la dotación nominal de <b>{fmt(r.dotacion)}</b> alcanza
            (necesarios {r.fteNecesariosProm}), pero al descontar el ausentismo del {Math.round(ausentismo * 100)}% la
            dotación efectiva baja a <b>{fmt(r.dotacionEfectiva)}</b> y aparece la brecha de <b>{fmt(brechaProm)}</b>.
            {cubrePorVolumen
              ? <> Además, por volumen el equipo cubre la demanda promedio del mes.</>
              : <> Traducido: los días en que falta alguien hay que cubrir ~{uv(deficitProm)} con horas extra o reasignando.</>}
            {" "}Es el colchón de ausentismo, no un déficit estructural.
          </p>
        ) : brechaProm > 0 ? (
          <p>
            Faltan <b className="text-red-700">{fmt(brechaProm)}</b> personas incluso en un día promedio: la demanda de{" "}
            <b>{uv(r.volumenProm)}</b> supera lo que mueven {fmt(r.dotacionEfectiva)} personas ({uv(capTotal)}).
            Se cubre con <b>{fmt(hhExtra(deficitProm))} hora-hombre extra por día</b>, con refuerzo, o subiendo la productividad.
          </p>
        ) : brechaPico > 0 ? (
          <p>
            La dotación alcanza en un día promedio pero no en el pico: ahí hacen falta <b>{r.fteNecesariosPico}</b> y hay{" "}
            <b>{fmt(r.dotacionEfectiva)}</b> → <b className="text-amber-700">{fmt(hhExtra(deficitPico))} hora-hombre extra</b> los días fuertes.
          </p>
        ) : (
          <p>
            La dotación efectiva de <b>{fmt(r.dotacionEfectiva)}</b> cubre incluso el día pico (necesarios {r.fteNecesariosPico}).
            Holgura en el pico: <b className="text-emerald-700">{uv(Math.max(0, capTotal - r.volumenPico))}</b>.
          </p>
        )}
      </div>
    </DialogContent>
  )
}

function AlmacenTab({ data, proyLive, escenario, canEdit, run, isPending }: { data: DimData; proyLive: ProyeccionData | null; escenario: PctEscenario; canEdit: boolean; run: RunFn; isPending: boolean }) {
  const a = data.almacen
  const proy = proyLive
  const [c, setC] = useState({
    prod_bul_hh: String(data.config.prod_bul_hh), util_pickeros: String(data.config.util_pickeros), dotacion_almacen: String(data.config.dotacion_almacen),
    prod_clasif_pal_h: String(data.config.prod_clasif_pal_h), util_clasif: String(data.config.util_clasif), dotacion_clasif: String(data.config.dotacion_clasif),
    prod_reempaque_bul_hh: String(data.config.prod_reempaque_bul_hh), util_reempaque: String(data.config.util_reempaque), dotacion_reempaque: String(data.config.dotacion_reempaque),
    prod_pal_h: String(data.config.prod_pal_h), util_maquinistas: String(data.config.util_maquinistas), dotacion_maquinistas: String(data.config.dotacion_maquinistas),
    horas_turno: String(data.config.horas_turno), ausentismo_almacen: String(data.config.ausentismo_almacen),
    peso_lun: String(data.config.peso_lun), peso_mar: String(data.config.peso_mar), peso_mie: String(data.config.peso_mie),
    peso_jue: String(data.config.peso_jue), peso_vie: String(data.config.peso_vie), peso_sab: String(data.config.peso_sab),
    sabado_fin_normal: String(data.config.sabado_fin_normal), sabado_fin_alta: String(data.config.sabado_fin_alta),
    sabado_fin_baja: String(data.config.sabado_fin_baja), meses_temporada_alta: String(data.config.meses_temporada_alta),
  })
  const [recalc, startRecalc] = useTransition()
  const onRecalcProd = () =>
    startRecalc(async () => {
      const res = await recalcularProductividadAlmacen()
      if ("error" in res) { toast.error(res.error); return }
      const p = res.data
      setC((s) => ({ ...s,
        prod_bul_hh: p.picking ? String(p.picking.prod) : s.prod_bul_hh,
        prod_pal_h: p.maquinistas ? String(p.maquinistas.prod) : s.prod_pal_h,
        prod_clasif_pal_h: p.clasif ? String(p.clasif.prod) : s.prod_clasif_pal_h,
        prod_reempaque_bul_hh: p.reempaque ? String(p.reempaque.prod) : s.prod_reempaque_bul_hh,
      }))
      toast.success(`Real del mes — Picking ${p.picking?.prod ?? "s/d"} · Maquinistas ${p.maquinistas?.prod ?? "s/d"} · Clasif ${p.clasif?.prod ?? "s/d"} · Reempaque ${p.reempaque?.prod ?? "s/d"}. Revisá y Guardá.`)
    })
  const guardar = () => run(() => guardarConfigDim({
    ...data.config,
    prod_bul_hh: Number(c.prod_bul_hh), util_pickeros: Number(c.util_pickeros), dotacion_almacen: Number(c.dotacion_almacen),
    prod_clasif_pal_h: Number(c.prod_clasif_pal_h), util_clasif: Number(c.util_clasif), dotacion_clasif: Number(c.dotacion_clasif),
    prod_reempaque_bul_hh: Number(c.prod_reempaque_bul_hh), util_reempaque: Number(c.util_reempaque), dotacion_reempaque: Number(c.dotacion_reempaque),
    prod_pal_h: Number(c.prod_pal_h), util_maquinistas: Number(c.util_maquinistas), dotacion_maquinistas: Number(c.dotacion_maquinistas),
    horas_turno: Number(c.horas_turno), ausentismo_almacen: Number(c.ausentismo_almacen),
    peso_lun: Number(c.peso_lun), peso_mar: Number(c.peso_mar), peso_mie: Number(c.peso_mie),
    peso_jue: Number(c.peso_jue), peso_vie: Number(c.peso_vie), peso_sab: Number(c.peso_sab),
    sabado_fin_normal: Number(c.sabado_fin_normal), sabado_fin_alta: Number(c.sabado_fin_alta),
    sabado_fin_baja: Number(c.sabado_fin_baja), meses_temporada_alta: c.meses_temporada_alta,
  }), "Datos de almacén guardados")

  const rolesHoy = a ? [
    { n: "Pickeros", r: a.pickeros, u: "bultos", pico: false, hl: false, real: null as number | null,
      fuente: "Demanda: bultos despachados del depósito por día (líneas de venta de Chess). Productividad: promedio YTD del Árbol del Sueño (deposito-esteban), con override editable." },
    { n: "Clasificadores", r: a.clasificadores, u: "HL", pico: false, hl: true, real: a.clasificadores.prodRealPalHH,
      fuente: `Demanda: camiones de cerveza retornable presupuestados para retirar de Quilmes (${data.retornable.fuente === "presupuesto" ? "hoja ACARREO PXQ del presupuesto anual" : "constantes 2026 en código; importá el presupuesto"}) × ${fmt(data.retornable.paletasPorViaje)} paletas por camión, repartidos uniforme entre los días hábiles del mes — por eso promedio y pico son iguales. Conversión: ${fmt(data.retornable.hlPorPaleta)} HL por paleta.` },
    { n: "Tareas generales", r: a.reempaque, u: "horas", pico: false, hl: false, real: null as number | null,
      fuente: `PUESTO FIJO: 1 persona que hace tareas que no dependen del volumen (limpieza, prensa, orden, apoyo); lo que no hace un día lo hace al otro, así que no genera horas extra (ni por volumen ni los sábados) ni cuenta como sobrante. Lo único que se mide por productividad es el reempaque: bultos por día (deposito-esteban) ÷ ${fmt(data.config.prod_reempaque_bul_hh)} bul/HH = horas de su día que ocupa.` },
    { n: "Maquinistas", r: a.maquinistas, u: "pallets", pico: false, hl: false, real: null as number | null,
      fuente: `Demanda: pallets de acarreo descargado (recepcion_acarreos) + carga a distribución (deposito-esteban) × (1 + factor de retorno ${fmt(a.maquinistas.factorRetorno)}). Promedios del mes: ${fmt(a.maquinistas.palAcarreoProm)} pal de acarreo y ${fmt(a.maquinistas.palCargaProm)} pal de carga por día.` },
  ] : []
  // Compara contra la dotación EFECTIVA (descontado el ausentismo). Debajo del umbral de
  // ocupación (necesarios ÷ dotación efectiva) → capacidad ociosa: la alerta por exceso.
  const umbralAlm = data.config.umbral_ocupacion_ociosa
  const estadoHoy = (r: RolFte) => {
    if (r.puestoFijo && r.fteNecesariosProm <= r.dotacionEfectiva) return { txt: "Puesto fijo", cls: "text-slate-700" }
    if (r.fteNecesariosProm > r.dotacionEfectiva) return { txt: `Faltan ${fmt(Math.round((r.fteNecesariosProm - r.dotacionEfectiva) * 10) / 10)}`, cls: "text-red-700 font-semibold" }
    if (r.fteNecesariosPico > r.dotacionEfectiva) return { txt: "Extras en pico", cls: "text-amber-700" }
    const oc = r.dotacionEfectiva > 0 ? r.fteNecesariosProm / r.dotacionEfectiva : 1
    if (oc > 0 && oc < umbralAlm) return { txt: `Capacidad ociosa (${Math.round(oc * 100)} %)`, cls: "text-sky-700 font-semibold" }
    return { txt: "Cubre", cls: "text-emerald-700" }
  }

  return (
    <div className="space-y-6">
      {/* ════ SECCIÓN 1 — DATOS DE ENTRADA ════ */}
      {canEdit && (
        <Card className="border-sky-200">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">1 · Datos de entrada</CardTitle>
            <Button size="sm" variant="outline" disabled={recalc} onClick={onRecalcProd}>
              {recalc ? "Calculando…" : "↻ Traer productividad real (deposito-esteban)"}
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Rol</TableHead><TableHead>Dotación</TableHead><TableHead>Productividad</TableHead><TableHead>Utilización (0–1)</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {PARAM_ROLES.map((pr) => (
                  <TableRow key={pr.n}>
                    <TableCell className="font-medium">{pr.n}</TableCell>
                    <TableCell><Input type="number" step="1" className="h-8 w-20" value={c[pr.dot]} onChange={(e) => setC((s) => ({ ...s, [pr.dot]: e.target.value }))} /></TableCell>
                    <TableCell className="flex items-center gap-1"><Input type="number" step={pr.stepProd} className="h-8 w-24" value={c[pr.prod]} onChange={(e) => setC((s) => ({ ...s, [pr.prod]: e.target.value }))} /><span className="text-xs text-muted-foreground">{pr.u}</span></TableCell>
                    <TableCell><Input type="number" step="0.025" className="h-8 w-20" value={c[pr.util]} onChange={(e) => setC((s) => ({ ...s, [pr.util]: e.target.value }))} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-end gap-3">
              <div><Label className="text-xs">Horas / turno</Label><Input type="number" step="0.1" className="h-8 w-20" value={c.horas_turno} onChange={(e) => setC((s) => ({ ...s, horas_turno: e.target.value }))} /></div>
              <div><Label className="text-xs">Ausentismo (0–1)</Label><Input type="number" step="0.01" className="h-8 w-20" value={c.ausentismo_almacen} onChange={(e) => setC((s) => ({ ...s, ausentismo_almacen: e.target.value }))} /></div>
              <span className="self-center text-xs font-medium text-muted-foreground">Peso de volumen por día:</span>
              {([["peso_lun", "Lun"], ["peso_mar", "Mar"], ["peso_mie", "Mié"], ["peso_jue", "Jue"], ["peso_vie", "Vie"], ["peso_sab", "Sáb"]] as const).map(([k, l]) => (
                <div key={k}><Label className="text-xs">{l}</Label><Input type="number" step="0.05" className="h-8 w-16" value={c[k]} onChange={(e) => setC((s) => ({ ...s, [k]: e.target.value }))} /></div>
              ))}
              <Button size="sm" disabled={isPending} onClick={guardar}>Guardar</Button>
            </div>
            <div className="flex flex-wrap items-end gap-3 rounded-md border border-slate-200 bg-slate-50 p-2">
              <span className="self-center text-xs font-medium text-muted-foreground">Sábados (horas extra al 100 %):</span>
              <div><Label className="text-xs">Fin del turno normal (h)</Label><Input type="number" step="0.5" className="h-8 w-20" value={c.sabado_fin_normal} onChange={(e) => setC((s) => ({ ...s, sabado_fin_normal: e.target.value }))} /></div>
              <div><Label className="text-xs">Fin real temporada alta (h)</Label><Input type="number" step="0.5" className="h-8 w-20" value={c.sabado_fin_alta} onChange={(e) => setC((s) => ({ ...s, sabado_fin_alta: e.target.value }))} /></div>
              <div><Label className="text-xs">Fin real temporada baja (h)</Label><Input type="number" step="0.5" className="h-8 w-20" value={c.sabado_fin_baja} onChange={(e) => setC((s) => ({ ...s, sabado_fin_baja: e.target.value }))} /></div>
              <div><Label className="text-xs">Meses de temporada alta</Label><Input type="text" className="h-8 w-32" value={c.meses_temporada_alta} placeholder="1,2,3,11,12" onChange={(e) => setC((s) => ({ ...s, meses_temporada_alta: e.target.value }))} /></div>
              <Button size="sm" disabled={isPending} onClick={guardar}>Guardar</Button>
              <p className="w-full text-xs text-muted-foreground">
                El sábado todos entran a las 7 y el turno normal termina a las {c.sabado_fin_normal} h; lo que sigue es hora extra al 100 %. La operación cierra a las {c.sabado_fin_alta} h en temporada alta (meses {c.meses_temporada_alta}) y a las {c.sabado_fin_baja} h en baja → <b>{fmt(Math.max(0, Number(c.sabado_fin_alta) - Number(c.sabado_fin_normal)))} h</b> y <b>{fmt(Math.max(0, Number(c.sabado_fin_baja) - Number(c.sabado_fin_normal)))} h</b> extra por persona y sábado, para toda la dotación efectiva. Los sábados no se calcula además el excedente por volumen.
              </p>
            </div>
            <RetornableCard ret={data.retornable} run={run} isPending={isPending} />
            {proy && (
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Volumen proyectado (HL/mes) — del presupuesto anual + escenario</p>
                <VolumenProyectadoTable proy={proy} saved={data.proyeccion} escenario={escenario} canEdit={canEdit} run={run} isPending={isPending} />
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Productividad y volumen vienen vinculados: «↻ Traer productividad real» toma el promedio del mes de <b>deposito-esteban</b> (picking/maquinistas/reempaque) y de la tabla de clasificación de <b>dpo-app</b>; el volumen sale del <b>presupuesto anual</b>. Todo es editable como override. <b>Utilización</b> = fracción del turno aplicada a la tarea pura: picking 0,80 (decisión del 22/09/2026; Casa Central asume 2 h netas sobre 8). <b>Ausentismo</b> = fracción de la dotación que en promedio no está (vacaciones, licencias, faltas); la dotación efectiva = dotación × (1 − ausentismo) es la que se compara contra la demanda. <b>Tareas generales</b> es un puesto fijo: 1 persona con tareas que no dependen del volumen; sólo el reempaque se mide por productividad y no genera horas extra de lunes a viernes. Los <b>pesos por día</b> salen del volumen real de los cierres de ruteo 2026 (lun 0,14 · mar 0,15 · mié 0,22 · jue 0,21 · vie 0,13 · sáb 0,15). Tras recalcular, revisá y tocá <b>Guardar</b>.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ════ SECCIÓN 2 — RESULTADOS ════ */}
      {data.almacenError && <p className="text-sm text-red-600">Error: {data.almacenError}</p>}
      {!a && !data.almacenError && <p className="text-sm text-muted-foreground">Sin datos de volumen este mes.</p>}

      {a && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">2 · Resultado — dotación vs demanda ({a.mes})</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow>
                <TableHead>Rol</TableHead><TableHead className="text-right">Dotación</TableHead><TableHead className="text-right">Prod.</TableHead>
                <TableHead className="text-right">Util.</TableHead><TableHead className="text-right">Cap/día</TableHead>
                <TableHead className="text-right">Vol/día</TableHead><TableHead className="text-right">Necesarios</TableHead><TableHead>Estado</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rolesHoy.map(({ n, r, u, pico, hl, real, fuente }) => {
                  const e = estadoHoy(r)
                  const unidadProd = hl ? "HL/HH" : (u === "paletas" || u === "pallets") ? "pal/HH" : "bul/HH"
                  const paletas = (v: number) => fmt(Math.round(v / 6)) // 6 HL/paleta retornable
                  const capTotal = Math.round(r.capDiariaFte * r.dotacionEfectiva)
                  const vol = pico ? r.volumenPico : r.volumenProm
                  return (
                    <TableRow key={n}>
                      <TableCell className="font-medium">{n}</TableCell>
                      <TableCell className="text-right">
                        {fmt(r.dotacion)}
                        {r.dotacionEfectiva < r.dotacion ? (
                          <span className="block text-[10px] text-muted-foreground">
                            −{fmt(Math.round((r.dotacion - r.dotacionEfectiva) * 100) / 100)} ausent. = {fmt(r.dotacionEfectiva)}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right">
                        {fmt(r.productividad)} {unidadProd}
                        {hl && real != null && (
                          <span className="block text-xs text-muted-foreground">real {a!.mes.slice(5)}: {fmt(real)} pal/HH</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">{Math.round(r.utilizacion * 100)}%</TableCell>
                      <TableCell className="text-right">
                        {fmt(capTotal)} {u}
                        {hl && <span className="text-xs text-muted-foreground"> ({paletas(capTotal)} pal)</span>}
                      </TableCell>
                      <TableCell className="text-right">
                        {fmt(vol)} {hl ? "HL" : ""}
                        {hl
                          ? <span className="text-xs text-muted-foreground"> ({paletas(vol)} pal/día)</span>
                          : <span className="text-xs text-muted-foreground"> (pico {fmt(r.volumenPico)})</span>}
                      </TableCell>
                      <TableCell className="text-right font-semibold">{fmt(r.fteNecesariosProm)}{r.fteNecesariosPico > r.fteNecesariosProm ? ` (pico ${fmt(r.fteNecesariosPico)})` : ""}</TableCell>
                      <TableCell className="p-0">
                        <Dialog>
                          <DialogTrigger className={`block w-full cursor-pointer px-3 py-2 text-left underline decoration-dotted underline-offset-4 hover:brightness-95 ${e.cls}`}>
                            {e.txt} <span className="text-[10px] font-normal text-muted-foreground">¿por qué?</span>
                          </DialogTrigger>
                          <DetalleHoyAlmacenModal nombre={n} r={r} mes={a!.mes} unidad={u} esHL={hl} horasTurno={data.config.horas_turno} ausentismo={data.config.ausentismo_almacen} fuente={fuente} />
                        </Dialog>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <p className="mt-2 text-xs text-muted-foreground">Cap/día = dotación <b>efectiva</b> (descontado el ausentismo) × productividad × horas/turno × utilización. Clasificadores: la demanda son los HL de cerveza retornable presupuestados para retirar de Quilmes (acarreo-rdf) repartidos entre los días hábiles del mes; se convierten a paletas con 6 HL/paleta. Productividad = estándar de junio (4,35 pal/HH ≈ 26 HL/HH). Tareas generales: puesto fijo (1 persona, tareas que no dependen del volumen); sólo se mide el reempaque en horas/día (bultos ÷ bul/HH), sin horas extra por volumen ni sobrantes. «Cubre» = alcanza incluso en el pico · «Extras en pico» = alcanza en promedio, el pico requiere horas extra · «Faltan N» = no alcanza ni en promedio · «Capacidad ociosa» = los necesarios usan menos del {Math.round(umbralAlm * 100)} % de la dotación efectiva (alerta por exceso, SOP §3). Los <b>necesarios van con un decimal</b> (no redondeados hacia arriba) para que sean comparables con la dotación efectiva: 2,7 necesarios contra 2,76 efectivos <b>cubre</b>. <b>Tocá el estado</b> para ver el cálculo paso a paso, la fuente de cada dato y qué significa la brecha.</p>
          </CardContent>
        </Card>
      )}

      {proy && proy.almacen.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Proyección a diciembre — horas extra, sobrantes y temporales por mes (dotación fija)</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Rol</TableHead>{proy.meses.map((m) => (<TableHead key={m.mes} className="text-right">{mesLabel(m.mes)}</TableHead>))}</TableRow></TableHeader>
              <TableBody>
                {proy.almacen.map((r) => (
                  <TableRow key={r.rol}>
                    <TableCell className="font-medium">{r.rol} <span className="text-xs text-muted-foreground">({fmt(r.dotacion)})</span></TableCell>
                    {r.horasExtra.map((hh, i) => {
                      const falta = r.faltanPico[i]
                      const sobran = r.sobran?.[i] ?? 0
                      const temporales = r.temporales?.[i] ?? 0
                      const nec = r.necesariosProm?.[i] ?? 0
                      const ociosa = hh === 0 && r.dotacion > 0 && nec > 0 && nec / r.dotacion < umbralAlm
                      const cls = hh > 0 ? (falta > 0 ? "bg-red-50 text-red-700 font-semibold" : "bg-amber-50 text-amber-700") : ociosa ? "text-sky-700" : "text-emerald-700"
                      return (
                        <TableCell key={i} className="p-0">
                          <Dialog>
                            <DialogTrigger className={`block w-full cursor-pointer px-3 py-2 text-right hover:brightness-95 ${cls}`}>
                              {hh > 0 ? `${fmt(hh)} h` : "✓"}
                              {(r.horasSabado?.[i] ?? 0) > 0 ? <span className="block text-[10px] font-normal text-muted-foreground">sáb. {fmt(r.horasSabado[i])} h</span> : null}
                              {falta > 0 ? <span className="block text-[10px] font-normal">el día pico pide {falta} más</span> : null}
                              {temporales > 0
                                ? <span className="block text-[10px] font-semibold text-red-700">faltan {fmt(temporales)} en el mes</span>
                                : falta === 0 && sobran > 0 ? <span className={`block text-[10px] ${ociosa ? "font-semibold" : "font-normal text-muted-foreground"}`}>sobran {fmt(sobran)}</span> : null}
                            </DialogTrigger>
                            <DetalleCeldaModal rol={r} mes={proy.meses[i]} pesos={proy.pesos} horasExtraMes={hh} volDiaMes={r.volPicoDia[i]} />
                          </Dialog>
                        </TableCell>
                      )
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-2 text-xs text-muted-foreground">Hora-hombre extra estimadas cuando el volumen del día de lunes a viernes (volumen del presupuesto repartido por el peso del día de semana) supera la capacidad de la dotación fija, <b>más la regla de sábado</b> («sáb. N h» = dotación efectiva × horas después del turno normal × sábados del mes; ya incluidas en el total). Cada celda tiene dos lecturas: la del <b>día pico</b> («el día pico pide N más» = personas que harían falta el día más cargado para no hacer horas extra; si no aparece, el pico se cubre) y la del <b>mes</b> («faltan N en el mes» = necesarios del día promedio llevados a nómina, ÷ (1 − ausentismo), por encima de la dotación; «sobran N» = lo contrario, y sólo se muestra cuando tampoco aprieta el pico). Cuando el promedio sobra pero el pico pide más, lo que sale son horas extra, no un temporal; en <span className="font-medium text-sky-700">azul</span> cuando la ocupación del rol queda por debajo del {Math.round(umbralAlm * 100)} % (capacidad ociosa: vacaciones, reasignar o no reponer bajas, SOP §6). <span className="text-emerald-700">✓</span> = cubre sin extras. <b>Tocá cualquier celda</b> para ver el desglose por día de ese mes.</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

const MES_ABBR = ["", "Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]
const mesLabel = (s: string) => MES_ABBR[Number(s.split("-")[1])] ?? s

// Volumen proyectado (HL/mes) del presupuesto + % de ajuste de escenario editable por mes.
// Los % viven en el estado compartido (escenario) → la proyección de flota/almacén de la
// página se recalcula EN VIVO mientras se tipea; «Guardar escenario» solo lo persiste.
function VolumenProyectadoTable({ proy, saved, escenario, canEdit, run, isPending }: {
  proy: ProyeccionData; saved: ProyeccionData | null; escenario: PctEscenario; canEdit: boolean; run: RunFn; isPending: boolean
}) {
  // El mes base también es ajustable: su escenario recalibra el índice de TODOS los meses.
  const { pct, setPct } = escenario
  const pctDe = (mes: string) => Number(pct[mes]) || 0
  // proy.meses ya incluye el mes base (arranca en el mes en curso): se lo filtra
  // para no mostrarlo dos veces, porque acá va como columna «(base)» aparte.
  const todos = [{ mes: proy.mesBase, hlPresupuesto: proy.hlBasePresupuesto }, ...proy.meses.filter((m) => m.mes !== proy.mesBase)]
  const savedPct = new Map<string, number>(saved ? [[saved.mesBase, saved.ajusteBasePct], ...saved.meses.map((m): [string, number] => [m.mes, m.ajustePct])] : [])
  const hayAjuste = todos.some((m) => pctDe(m.mes) !== 0)
  const sinGuardar = todos.some((m) => pctDe(m.mes) !== (savedPct.get(m.mes) ?? 0))
  const guardar = () => run(() => guardarAjustesVolumen(todos.map((m) => ({
    anio: Number(m.mes.split("-")[0]), mes: Number(m.mes.split("-")[1]), ajustePct: pctDe(m.mes),
  }))), "Escenario de volumen guardado")
  return (
    <div className="space-y-2">
      <Table>
        <TableHeader><TableRow>
          <TableHead>Mes</TableHead><TableHead className="text-right">{mesLabel(proy.mesBase)} (base)</TableHead>
          {proy.meses.map((m) => (<TableHead key={m.mes} className="text-right">{mesLabel(m.mes)}</TableHead>))}
        </TableRow></TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="font-medium">HL presupuesto</TableCell>
            {todos.map((m) => (<TableCell key={m.mes} className="text-right">{fmt(Math.round(m.hlPresupuesto))}</TableCell>))}
          </TableRow>
          {canEdit && (
            <TableRow>
              <TableCell className="font-medium">Ajuste escenario (%)</TableCell>
              {todos.map((m) => (
                <TableCell key={m.mes} className="text-right">
                  <Input type="number" step="1" className="h-8 w-16 text-right" value={pct[m.mes] ?? "0"}
                    onChange={(e) => setPct((s) => ({ ...s, [m.mes]: e.target.value }))} />
                </TableCell>
              ))}
            </TableRow>
          )}
          {hayAjuste && (
            <TableRow>
              <TableCell className="font-medium">HL escenario</TableCell>
              {todos.map((m) => (
                <TableCell key={m.mes} className={`text-right ${pctDe(m.mes) !== 0 ? "font-semibold text-sky-700" : ""}`}>
                  {fmt(Math.round(m.hlPresupuesto * (1 + pctDe(m.mes) / 100)))}
                </TableCell>
              ))}
            </TableRow>
          )}
          <TableRow className="bg-slate-50">
            <TableCell className="font-medium">HL a distribuir <span className="text-xs font-normal text-muted-foreground">(× {Math.round(proy.pctDistribuido * 100)} %)</span></TableCell>
            {todos.map((m) => (
              <TableCell key={m.mes} className="text-right font-semibold">
                {fmt(Math.round(m.hlPresupuesto * (1 + pctDe(m.mes) / 100) * proy.pctDistribuido))}
              </TableCell>
            ))}
          </TableRow>
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        El presupuesto es venta facturada; lo que se pickea y sale con flota propia es el <b>{Math.round(proy.pctDistribuido * 100) } %</b> (parámetro en Parámetros de cálculo). La proyección se dimensiona sobre esos HL a distribuir: el volumen base de flota y almacén se ancla al presupuesto a distribuir del mes en curso
        {" "}({fmt(proy.pptoDistDiaBase)} HL/día hábil contra {fmt(proy.realDistDiaBase)} HL/día distribuidos reales → <b className={proy.anclaje > 1.05 ? "text-amber-700" : proy.anclaje < 0.95 ? "text-sky-700" : ""}>factor ×{proy.anclaje.toFixed(2).replace(".", ",")}</b>), y cada mes escala por su volumen por día hábil.
      </p>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={isPending} onClick={guardar}>Guardar escenario</Button>
          {sinGuardar && <span className="text-xs text-amber-600">La proyección ya refleja estos % — guardá para fijarlos (si recargás sin guardar, vuelve a lo guardado).</span>}
          <p className="w-full text-xs text-muted-foreground">
            Escenario de volumen: cargá un % de aumento (o de baja, con signo −) sobre el HL del presupuesto en cualquier mes, incluido el base. <b>La proyección de flota y almacén se recalcula al instante mientras tipeás</b> (también en la otra solapa); «Guardar escenario» lo persiste para todos. Ojo: ajustar el <b>mes base</b> recalibra el índice de todos los meses (sube el base → bajan los índices futuros, y viceversa).
          </p>
        </div>
      )}
    </div>
  )
}

// Retornables a clasificar: viajes de cerveza retornable presupuestados por mes × paletas por
// viaje ÷ días hábiles = paletas/día. Se importa del presupuesto anual (hoja ACARREO PXQ) o se edita.
function RetornableCard({ ret, run, isPending }: { ret: DimData["retornable"]; run: RunFn; isPending: boolean }) {
  const [viajes, setViajes] = useState<Record<number, string>>(() => Object.fromEntries(ret.meses.map((m) => [m.mes, String(m.viajes)])))
  const [pal, setPal] = useState(String(ret.paletasPorViaje))
  const [imp, startImp] = useTransition()
  const v = (m: number) => Number(viajes[m]) || 0
  const p = Number(pal) || 26
  const onImportar = () => startImp(async () => {
    const r = await importarRetornablePresupuesto(ret.anio)
    if ("error" in r) { toast.error(r.error); return }
    setViajes(Object.fromEntries(r.data.viajes.map((x, i) => [i + 1, String(x)])))
    setPal(String(r.data.paletasPorViaje))
    toast.success(`Presupuesto ${ret.anio} importado: ${r.data.viajes.reduce((s, x) => s + x, 0)} viajes de retornable en el año · ${r.data.paletasPorViaje} paletas por viaje.`)
  })
  const guardar = () => run(() => guardarRetornablePresupuesto(ret.anio, ret.meses.map((m) => ({ mes: m.mes, viajes: v(m.mes) })), p), "Retornables guardados")
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-2">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          Retornables a clasificar {ret.anio} — camiones presupuestados por mes × paletas por camión
          {ret.fuente === "codigo" ? <span className="ml-2 text-amber-700">(sin presupuesto cargado para {ret.anio}: usa los valores fijos de 2026)</span> : null}
        </p>
        <div className="flex items-center gap-2">
          <Label className="text-xs">Paletas por camión</Label>
          <Input type="number" step="1" className="h-8 w-16" value={pal} onChange={(e) => setPal(e.target.value)} />
          <Button size="sm" variant="outline" disabled={imp} onClick={onImportar}>{imp ? "Importando…" : "↻ Importar del presupuesto"}</Button>
          <Button size="sm" disabled={isPending} onClick={guardar}>Guardar</Button>
        </div>
      </div>
      <Table>
        <TableHeader><TableRow>
          <TableHead></TableHead>
          {ret.meses.map((m) => <TableHead key={m.mes} className="text-right">{MES_ABBR[m.mes]}</TableHead>)}
          <TableHead className="text-right">Año</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="text-xs font-medium">Camiones</TableCell>
            {ret.meses.map((m) => (
              <TableCell key={m.mes} className="text-right">
                <Input type="number" step="1" className="h-8 w-16 text-right" value={viajes[m.mes] ?? ""} onChange={(e) => setViajes((s) => ({ ...s, [m.mes]: e.target.value }))} />
              </TableCell>
            ))}
            <TableCell className="text-right text-xs font-semibold">{fmt(ret.meses.reduce((s, m) => s + v(m.mes), 0))}</TableCell>
          </TableRow>
          <TableRow className="text-xs text-muted-foreground">
            <TableCell>Paletas / día hábil</TableCell>
            {ret.meses.map((m) => (
              <TableCell key={m.mes} className="text-right">{m.diasHabiles > 0 ? fmt(Math.round((v(m.mes) * p) / m.diasHabiles * 10) / 10) : "—"}<span className="block text-[10px]">{m.diasHabiles} días</span></TableCell>
            ))}
            <TableCell className="text-right">{fmt(ret.meses.reduce((s, m) => s + v(m.mes) * p, 0))} pal</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <p className="mt-1 text-xs text-muted-foreground">
        «Importar» lee la hoja <b>ACARREO PXQ</b> del presupuesto anual cargado en Presupuesto (fila «Q - Cantidad de viajes → Cervezas CMQ Retornable» y «Q - Paletas x viaje»). Es la demanda de los clasificadores: paletas por día = camiones × paletas ÷ días hábiles del mes (lun-sáb sin feriados). Se edita y se guarda por año, así 2027 se carga cuando esté el presupuesto.
      </p>
    </div>
  )
}

function ConfigCard({ config, run, isPending }: { config: DimConfig; run: RunFn; isPending: boolean }) {
  const [c, setC] = useState<DimConfig>(config)
  const [recalc, startRecalc] = useTransition()
  const onRecalcular = () =>
    startRecalc(async () => {
      const res = await recalcularFactorCeq()
      if ("error" in res) { toast.error(res.error); return }
      setC((s) => ({ ...s, factor_ceq_bulto: res.data.factor }))
      toast.success(`Factor ${res.data.factor} · ${res.data.periodo.desde}→${res.data.periodo.hasta} · ${res.data.skusConPallet} SKUs (sin envases)`)
    })
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Parámetros de cálculo</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-end gap-4">
        <div>
          <Label className="text-xs">Factor CEq por bulto</Label>
          <div className="flex items-center gap-1">
            <Input type="number" step="0.001" className="h-8 w-28" value={c.factor_ceq_bulto}
              onChange={(e) => setC((s) => ({ ...s, factor_ceq_bulto: Number(e.target.value) }))} />
            <Button size="sm" variant="outline" disabled={recalc} onClick={onRecalcular} title="Recalcular desde Chess (mes anterior, sin envases)">
              {recalc ? "Calculando…" : "↻ Recalcular"}
            </Button>
          </div>
        </div>
        <div>
          <Label className="text-xs">Viajes por día (por unidad)</Label>
          <Input type="number" step="0.1" className="h-8 w-28" value={c.viajes_por_dia}
            onChange={(e) => setC((s) => ({ ...s, viajes_por_dia: Number(e.target.value) }))} />
        </div>
        <div>
          <Label className="text-xs">Días operativos / mes</Label>
          <Input type="number" className="h-8 w-28" value={c.dias_operativos_mes}
            onChange={(e) => setC((s) => ({ ...s, dias_operativos_mes: Number(e.target.value) }))} />
        </div>
        <div>
          <Label className="text-xs">% del presupuesto que se distribuye (0–1)</Label>
          <Input type="number" step="0.01" className="h-8 w-28" value={c.pct_distribuido}
            onChange={(e) => setC((s) => ({ ...s, pct_distribuido: Number(e.target.value) }))} />
        </div>
        <div>
          <Label className="text-xs">Umbral capacidad ociosa (0–1)</Label>
          <Input type="number" step="0.05" className="h-8 w-28" value={c.umbral_ocupacion_ociosa}
            onChange={(e) => setC((s) => ({ ...s, umbral_ocupacion_ociosa: Number(e.target.value) }))} />
        </div>
        <Button size="sm" disabled={isPending} onClick={() => run(() => guardarConfigDim(c), "Parámetros guardados")}>
          Guardar
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          El factor convierte los bultos ruteados a cajas equivalentes (CEq = bultos × factor). «↻ Recalcular» lo recomputa con el mix del mes anterior cerrado en Chess, excluyendo envases (CEq = 120 × bultos / bultosPallet).
          {" "}<b>% del presupuesto que se distribuye</b>: el presupuesto es venta facturada; esta fracción es lo que se pickea y sale con flota propia (0,80; el cuadro anual muestra el % real de cada mes para calibrarlo). La proyección se dimensiona sobre presupuesto × este %.
          {" "}<b>Umbral de capacidad ociosa</b>: si la ocupación de la flota (CEq ÷ capacidad instalada) o la de un rol (necesarios ÷ dotación) queda por debajo, el estado pasa a «Capacidad ociosa» — la alerta por exceso del SOP (70 %).
        </p>
      </CardContent>
    </Card>
  )
}

function FlotaTable({ flota, canEdit, run, isPending }: { flota: FlotaUnidad[]; canEdit: boolean; run: RunFn; isPending: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Dominio</TableHead>
          <TableHead>Tipo</TableHead>
          <TableHead className="text-right">Capacidad (CEq)</TableHead>
          <TableHead className="text-right">Capacidad (kg)</TableHead>
          <TableHead>Estado</TableHead>
          {canEdit && <TableHead></TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {flota.map((u) => <FlotaRow key={u.dominio} u={u} canEdit={canEdit} run={run} isPending={isPending} />)}
      </TableBody>
    </Table>
  )
}

function FlotaRow({ u, canEdit, run, isPending }: { u: FlotaUnidad; canEdit: boolean; run: RunFn; isPending: boolean }) {
  const [ceq, setCeq] = useState(String(u.capacidad_ceq))
  const [kg, setKg] = useState(u.capacidad_kg != null ? String(u.capacidad_kg) : "")
  const [activo, setActivo] = useState(u.activo)
  return (
    <TableRow>
      <TableCell className="font-medium">{u.dominio}{u.descripcion ? <span className="ml-1 text-xs text-muted-foreground">{u.descripcion}</span> : null}</TableCell>
      <TableCell className="text-sm capitalize">{u.tipo ?? "—"}</TableCell>
      <TableCell className="text-right">
        {canEdit ? <Input type="number" className="h-8 w-24 text-right" value={ceq} onChange={(e) => setCeq(e.target.value)} /> : fmt(u.capacidad_ceq)}
      </TableCell>
      <TableCell className="text-right">
        {canEdit ? <Input type="number" className="h-8 w-24 text-right" value={kg} onChange={(e) => setKg(e.target.value)} placeholder="—" /> : (u.capacidad_kg ?? "—")}
      </TableCell>
      <TableCell>
        {activo ? <Badge className="bg-emerald-500 hover:bg-emerald-500">Operativa</Badge> : <Badge variant="secondary">Inactiva</Badge>}
      </TableCell>
      {canEdit && (
        <TableCell className="space-x-2 whitespace-nowrap text-right">
          <Button size="sm" variant="ghost" onClick={() => setActivo((v) => !v)}>{activo ? "Desactivar" : "Activar"}</Button>
          <Button size="sm" disabled={isPending}
            onClick={() => run(() => guardarCapacidadFlota(u.dominio, Number(ceq), kg.trim() === "" ? null : Number(kg), activo), "Capacidad guardada")}>
            Guardar
          </Button>
        </TableCell>
      )}
    </TableRow>
  )
}

function KpiObjetivosTable({ data, canEdit, run, isPending }: { data: DimData; canEdit: boolean; run: RunFn; isPending: boolean }) {
  const m = data.metricas
  const real: Record<string, number | null> = {
    dropsize: m?.dropsizeCeqPromedio ?? null,
    pct_no_ruteado: m?.pctNoRuteadoPromedio ?? null,
    ocupacion_pct: m?.ocupacionPromedio ?? null,
    entregas_por_viaje: null,
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>KPI</TableHead>
          <TableHead className="text-right">Real (mes)</TableHead>
          <TableHead className="text-right">Objetivo</TableHead>
          <TableHead>Estado</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.objetivos.map((o) => {
          const r = real[o.kpi]
          const cumple = r == null ? null : o.mejor_si === "mayor" ? r >= o.objetivo : r <= o.objetivo
          return <KpiObjRow key={o.kpi} o={o} real={r} cumple={cumple} canEdit={canEdit} run={run} isPending={isPending} />
        })}
      </TableBody>
    </Table>
  )
}

function KpiObjRow({ o, real, cumple, canEdit, run, isPending }: {
  o: DimData["objetivos"][number]; real: number | null; cumple: boolean | null
  canEdit: boolean; run: RunFn; isPending: boolean
}) {
  const [obj, setObj] = useState(String(o.objetivo))
  const fmtVal = (v: number) => `${v.toString().replace(".", ",")} ${o.unidad}`.trim()
  return (
    <TableRow>
      <TableCell className="font-medium">{o.nombre}</TableCell>
      <TableCell className="text-right">{real == null ? "s/d" : fmtVal(real)}</TableCell>
      <TableCell className="text-right">
        {canEdit ? (
          <span className="inline-flex items-center gap-1">
            <Input type="number" className="h-8 w-20 text-right" value={obj} onChange={(e) => setObj(e.target.value)} />
            <Button size="sm" variant="ghost" disabled={isPending} onClick={() => run(() => guardarObjetivoKpi(o.kpi, Number(obj)), "Objetivo guardado")}>✓</Button>
          </span>
        ) : fmtVal(o.objetivo)}
      </TableCell>
      <TableCell>
        {cumple == null ? <span className="text-muted-foreground">—</span>
          : cumple ? <Badge className="bg-emerald-500 hover:bg-emerald-500">OK</Badge>
          : <Badge variant="destructive">Fuera</Badge>}
      </TableCell>
    </TableRow>
  )
}

const ESTADO_LABEL: Record<DimPlan["estado"], string> = {
  pendiente: "Pendiente", en_curso: "En curso", completado: "Completado",
}

function NuevoPlanForm({ run, isPending }: { run: RunFn; isPending: boolean }) {
  const [f, setF] = useState({ que: "", por_que: "", quien: "", donde: "", cuando: "", como: "", cuanto: "" })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }))
  return (
    <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
      <div className="sm:col-span-2"><Label className="text-xs">Qué *</Label><Textarea className="min-h-16" value={f.que} onChange={set("que")} /></div>
      <div><Label className="text-xs">Por qué</Label><Input value={f.por_que} onChange={set("por_que")} /></div>
      <div><Label className="text-xs">Quién</Label><Input value={f.quien} onChange={set("quien")} /></div>
      <div><Label className="text-xs">Dónde</Label><Input value={f.donde} onChange={set("donde")} /></div>
      <div><Label className="text-xs">Cuándo</Label><Input type="date" value={f.cuando} onChange={set("cuando")} /></div>
      <div><Label className="text-xs">Cómo</Label><Input value={f.como} onChange={set("como")} /></div>
      <div><Label className="text-xs">Cuánto</Label><Input value={f.cuanto} onChange={set("cuanto")} /></div>
      <div className="sm:col-span-2">
        <Button size="sm" disabled={isPending || !f.que.trim()}
          onClick={() => run(async () => {
            const res = await crearPlanDim({ ...f, cuando: f.cuando || null })
            if (!("error" in res)) setF({ que: "", por_que: "", quien: "", donde: "", cuando: "", como: "", cuanto: "" })
            return res
          }, "Plan creado")}>
          Agregar plan
        </Button>
      </div>
    </div>
  )
}

function PlanesTable({ planes, canEdit, run, isPending }: { planes: DimPlan[]; canEdit: boolean; run: RunFn; isPending: boolean }) {
  if (!planes.length) return <p className="text-sm text-muted-foreground">Sin planes cargados.</p>
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Qué</TableHead>
          <TableHead>Quién</TableHead>
          <TableHead>Cuándo</TableHead>
          <TableHead>Estado</TableHead>
          {canEdit && <TableHead></TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {planes.map((p) => (
          <TableRow key={p.id}>
            <TableCell className="max-w-[320px] text-sm">{p.que}</TableCell>
            <TableCell className="text-sm">{p.quien ?? "—"}</TableCell>
            <TableCell className="text-sm">{p.cuando ?? "—"}</TableCell>
            <TableCell>
              {canEdit ? (
                <Select value={p.estado} onValueChange={(v) => run(() => actualizarEstadoPlanDim(p.id, v as DimPlan["estado"]), "Estado actualizado")}>
                  <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(["pendiente", "en_curso", "completado"] as const).map((e) => (
                      <SelectItem key={e} value={e}>{ESTADO_LABEL[e]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : <Badge variant="secondary">{ESTADO_LABEL[p.estado]}</Badge>}
            </TableCell>
            {canEdit && (
              <TableCell className="text-right">
                <Button size="sm" variant="ghost" disabled={isPending} onClick={() => run(() => eliminarPlanDim(p.id), "Plan eliminado")}>Eliminar</Button>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
