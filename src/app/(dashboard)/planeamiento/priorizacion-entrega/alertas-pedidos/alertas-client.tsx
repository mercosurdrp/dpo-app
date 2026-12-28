"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { MessageSquare, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  crearObservacionAlerta, eliminarObservacionAlerta,
  type AlertaAtipico, type AlertaDuplicado, type AlertasPedidosDia, type ObservacionAlerta,
} from "@/actions/alertas-pedidos"
import {
  EXCESO_MIN_BULTOS, MIN_COMPRAS, TOLERANCIA_DUPLICADO, VECES_PROMEDIO, VENTANA_PROMEDIO_DIAS, type LineaPedido,
} from "@/lib/alertas-pedidos/reglas"

const num = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })
const pesos = (n: number) => `$ ${n.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`
const hora = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    timeZone: "America/Argentina/Buenos_Aires",
  })
const INICIAL_DOW = ["D", "L", "M", "X", "J", "V", "S"]

type Alerta = AlertaDuplicado | AlertaAtipico

export function AlertasPedidosClient({ data }: { data: AlertasPedidosDia }) {
  const [abierta, setAbierta] = useState<Alerta | null>(null)
  return (
    <div className="space-y-4">
      {data.aviso && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{data.aviso}</div>
      )}
      <Card>
        <CardContent className="pt-4"><RegistroMes data={data} /></CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-4">
          {!data.foto ? (
            <p className="text-sm text-muted-foreground">
              No hay foto de esta fecha: el dashboard de Ventas no tiene pedidos cargados para ese día.
            </p>
          ) : (
            <Tabs defaultValue="duplicados">
              <TabsList>
                <TabsTrigger value="duplicados">Duplicados ({data.duplicados.length})</TabsTrigger>
                <TabsTrigger value="atipicos">Cantidad atípica ({data.atipicos.length})</TabsTrigger>
              </TabsList>
              <TabsContent value="duplicados" className="space-y-2 pt-2">
                <p className="text-xs text-muted-foreground">
                  Clientes con dos o más pedidos para el mismo día que repiten algún artículo en cantidad similar (hasta{" "}
                  {TOLERANCIA_DUPLICADO * 100} % de diferencia). Se muestra sólo lo repetido; tocá un cliente para ver los pedidos completos.
                </p>
                <TablaDuplicados alertas={data.duplicados} onAbrir={setAbierta} />
              </TabsContent>
              <TabsContent value="atipicos" className="space-y-2 pt-2">
                <p className="text-xs text-muted-foreground">
                  Piden {VECES_PROMEDIO} veces o más su promedio de {VENTANA_PROMEDIO_DIAS} días, con al menos{" "}
                  {EXCESO_MIN_BULTOS} bultos de más; o Ventas marcó algún artículo.
                  {data.foto.sin_historia > 0 &&
                    ` ${data.foto.sin_historia} clientes con menos de ${MIN_COMPRAS} compras no se comparan con su promedio.`}{" "}
                  Tocá un cliente para ver el pedido completo.
                </p>
                <TablaAtipicos alertas={data.atipicos} onAbrir={setAbierta} />
              </TabsContent>
            </Tabs>
          )}
          {data.foto?.leido_en && (
            <p className="text-xs text-muted-foreground">Pedidos leídos de Chess el {hora(data.foto.leido_en)}.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-2 pt-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Cómo se resolvieron las alertas del {data.fecha.split("-").reverse().join("/")}
          </h2>
          <Observaciones obs={data.observaciones} fecha={data.fecha} editable={data.puede_editar} />
        </CardContent>
      </Card>
      {abierta && <PedidosDialog a={abierta} onCerrar={() => setAbierta(null)} />}
    </div>
  )
}

function RegistroMes({ data }: { data: AlertasPedidosDia }) {
  const router = useRouter()
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Registro del mes</h2>
          <p className="text-xs text-muted-foreground">
            Clientes con alerta por fecha de entrega. Tocá un día para verlo. El punto indica que tiene observación.
          </p>
        </div>
        <Input
          type="month"
          aria-label="Mes"
          defaultValue={data.fecha.slice(0, 7)}
          className="w-40"
          onChange={(e) => e.target.value && router.push(`?fecha=${e.target.value}-01`, { scroll: false })}
        />
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-center text-xs tabular-nums">
          <thead>
            <tr className="bg-slate-50 text-slate-500">
              <th className="px-3 py-1.5 text-left font-medium">Día</th>
              {data.mes.map((d) => (
                <th key={d.fecha} className="px-0.5 py-1 font-medium">
                  <Link
                    href={`?fecha=${d.fecha}`}
                    scroll={false}
                    aria-current={d.fecha === data.fecha ? "date" : undefined}
                    className={`relative block min-w-7 rounded px-1 py-0.5 ${d.fecha === data.fecha ? "bg-slate-900 text-white" : "hover:bg-slate-200"}`}
                  >
                    {Number(d.fecha.slice(8))}
                    <span className="block text-[10px] opacity-70">
                      {INICIAL_DOW[new Date(`${d.fecha}T12:00:00Z`).getUTCDay()]}
                    </span>
                    {d.observaciones > 0 && (
                      <span className="absolute right-0 top-0 size-1.5 rounded-full bg-blue-600" title="Con observación" />
                    )}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {([["Duplicados", "duplicados"], ["Cantidad atípica", "atipicos"]] as const).map(([label, k]) => (
              <tr key={k} className="border-t border-slate-100">
                <th className="whitespace-nowrap px-3 py-1.5 text-left font-medium text-slate-700">{label}</th>
                {data.mes.map((d) => (
                  <td key={d.fecha} className={d[k] > 0 ? "font-semibold text-amber-800" : "text-slate-300"}>
                    {d.tiene_foto ? d[k] : ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** El click lo atiende la fila; el botón está para poder abrirla con el teclado. */
function CeldaCliente({ a }: { a: Alerta }) {
  return (
    <TableCell className="align-top">
      <button type="button" className="text-left font-medium text-slate-900 underline-offset-2 hover:underline">
        {a.cliente ?? "Cliente"}
      </button>
      <div className="text-xs text-muted-foreground">
        #{a.id_cliente}{a.vendedor ? ` · ${a.vendedor}` : ""}
      </div>
      {!a.vigente && (
        <Badge variant="outline" title="Apareció en una lectura anterior. Pudo anularse, corregirse, cambiar de fecha o facturarse.">
          Ya no figura
        </Badge>
      )}
    </TableCell>
  )
}

const cantidad = (ls: LineaPedido[]) => {
  const b = ls.reduce((s, l) => s + l.bultos, 0)
  const un = ls.reduce((s, l) => s + l.unidades, 0)
  if (un > 0) return b > 0 ? `${num(b)} + ${num(un)} un.` : `${num(un)} un.`
  return num(b)
}

/** Los pedidos completos del cliente, uno por columna. Arriba, lo que disparó la alerta. */
function PedidosDialog({ a, onCerrar }: { a: Alerta; onCerrar: () => void }) {
  const { pedidos } = a.detalle
  const marcados = new Set("repetidos" in a.detalle ? a.detalle.repetidos : a.detalle.lineas_ventas)
  const historia = "historia" in a.detalle ? a.detalle.historia : null
  const filas = [...new Set(pedidos.flatMap((p) => p.lineas.map((l) => l.id_articulo)))]
    .map((art) => {
      const porPedido = pedidos.map((p) => p.lineas.filter((l) => l.id_articulo === art))
      const lineas = porPedido.flat()
      return {
        art,
        articulo: lineas[0].articulo,
        porPedido,
        lineas,
        marcado: marcados.has(art),
        enPedidos: porPedido.filter((ls) => ls.length > 0).length,
        bultos: lineas.reduce((s, l) => s + l.bultos, 0),
      }
    })
    .sort((x, y) =>
      Number(y.marcado) - Number(x.marcado) || y.enPedidos - x.enPedidos || y.bultos - x.bultos)
  const varios = pedidos.length > 1
  const celda = "px-3 py-1.5 text-right whitespace-nowrap tabular-nums"

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-4xl">
        <DialogHeader className="pr-16">
          <DialogTitle>{a.cliente ?? "Cliente"}</DialogTitle>
          <DialogDescription>
            #{a.id_cliente}{a.vendedor ? ` · ${a.vendedor}` : ""}
            {historia &&
              ` · Compra ${num(historia.promedio)} bultos en promedio, ${num(historia.maximo)} como máximo (${VENTANA_PROMEDIO_DIAS} días)`}
          </DialogDescription>
        </DialogHeader>
        {marcados.size > 0 && (
          <p className="text-xs text-muted-foreground">
            <span className="mr-1.5 inline-block size-3 rounded-sm bg-amber-100 align-[-2px] ring-1 ring-amber-300" />
            {"repetidos" in a.detalle ? "Repetido en cantidad similar" : "Marcado por Ventas"}
          </p>
        )}
        <div className="max-h-[65dvh] overflow-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-20 bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="sticky left-0 bg-slate-50 px-3 py-2 text-left align-bottom font-medium">Artículo (bultos)</th>
                {pedidos.map((p) => (
                  <th key={p.id_pedido} className={`${celda} align-bottom font-semibold text-slate-900`}>
                    {p.id_pedido}
                    <span className="block text-[11px] font-normal text-muted-foreground">{p.origen}</span>
                  </th>
                ))}
                {varios && <th className={`${celda} align-bottom font-medium`}>Total</th>}
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.art} className={`border-t border-slate-100 ${f.marcado ? "bg-amber-100 font-medium" : "bg-white"}`}>
                  <th className={`sticky left-0 z-10 min-w-40 bg-inherit px-3 py-1.5 text-left text-slate-800 ${f.marcado ? "font-medium" : "font-normal"}`}>
                    {f.articulo}
                  </th>
                  {f.porPedido.map((ls, i) => (
                    <td key={pedidos[i].id_pedido} className={`${celda} ${ls.length ? "" : "text-slate-300"}`}>
                      {ls.length ? cantidad(ls) : "—"}
                    </td>
                  ))}
                  {varios && <td className={`${celda} text-slate-500`}>{cantidad(f.lineas)}</td>}
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 z-20 bg-slate-50 font-semibold">
              <tr className="border-t border-slate-200">
                <th className="sticky left-0 bg-slate-50 px-3 py-1.5 text-left">Total</th>
                {pedidos.map((p) => <td key={p.id_pedido} className={celda}>{cantidad(p.lineas)}</td>)}
                {varios && <td className={celda}>{cantidad(pedidos.flatMap((p) => p.lineas))}</td>}
              </tr>
              <tr>
                <th className="sticky left-0 bg-slate-50 px-3 py-1.5 text-left">Importe sin impuestos</th>
                {pedidos.map((p) => <td key={p.id_pedido} className={celda}>{pesos(p.importe)}</td>)}
                {varios && <td className={celda}>{pesos(a.importe)}</td>}
              </tr>
            </tfoot>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Un renglón por cliente: los artículos repetidos y cuánto lleva cada pedido. */
function TablaDuplicados({ alertas, onAbrir }: { alertas: AlertaDuplicado[]; onAbrir: (a: Alerta) => void }) {
  if (alertas.length === 0) return <p className="text-sm text-muted-foreground">Sin pedidos duplicados.</p>
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Cliente</TableHead>
          <TableHead>Artículo repetido y bultos en cada pedido</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {alertas.map((a) => (
          <TableRow key={a.id} onClick={() => onAbrir(a)} className={`cursor-pointer ${a.vigente ? "" : "opacity-60"}`}>
            <CeldaCliente a={a} />
            <TableCell className="space-y-1 whitespace-normal align-top">
              {a.detalle.repetidos.map((art) => {
                const enPedidos = a.detalle.pedidos
                  .map((p) => ({ p, lineas: p.lineas.filter((l) => l.id_articulo === art) }))
                  .filter((x) => x.lineas.length > 0)
                return (
                  <div key={art}>
                    <span className="text-slate-800">{enPedidos[0]?.lineas[0].articulo}</span>
                    <span className="block text-xs tabular-nums text-muted-foreground">
                      {enPedidos.map((x) => `${x.p.id_pedido}: ${cantidad(x.lineas)}`).join("  ·  ")}
                    </span>
                  </div>
                )
              })}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function TablaAtipicos({ alertas, onAbrir }: { alertas: AlertaAtipico[]; onAbrir: (a: Alerta) => void }) {
  if (alertas.length === 0) return <p className="text-sm text-muted-foreground">Sin cantidades atípicas.</p>
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Cliente</TableHead>
          <TableHead className="text-right">Pide (bultos)</TableHead>
          <TableHead className="text-right">Promedio</TableHead>
          <TableHead className="text-right">Máximo</TableHead>
          <TableHead>Alerta</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {alertas.map((a) => {
          const { historia: h, bultos_chess, supera_promedio, lineas_ventas, pedidos } = a.detalle
          const lineas = pedidos.flatMap((p) => p.lineas)
          return (
            <TableRow key={a.id} onClick={() => onAbrir(a)} className={`cursor-pointer ${a.vigente ? "" : "opacity-60"}`}>
              <CeldaCliente a={a} />
              <TableCell className="text-right align-top font-semibold tabular-nums">{num(bultos_chess)}</TableCell>
              <TableCell className="text-right align-top tabular-nums">{h ? num(h.promedio) : "—"}</TableCell>
              <TableCell className="text-right align-top tabular-nums">{h ? num(h.maximo) : "—"}</TableCell>
              <TableCell className="space-y-1 whitespace-normal align-top">
                {supera_promedio && h && (
                  <div className="font-medium text-red-700">{num(bultos_chess / h.promedio)} veces su promedio</div>
                )}
                {lineas_ventas.map((art) => {
                  const ls = lineas.filter((l) => l.id_articulo === art)
                  return (
                    <div key={art} className="text-amber-800">
                      Marcado por Ventas: {ls[0]?.articulo ?? `artículo ${art}`}, {cantidad(ls)}
                    </div>
                  )
                })}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function Observaciones({
  obs, fecha, editable,
}: {
  obs: ObservacionAlerta[]; fecha: string; editable: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [texto, setTexto] = useState("")

  function guardar() {
    start(async () => {
      const r = await crearObservacionAlerta({ fecha, texto })
      if ("error" in r) return void toast.error(r.error)
      setTexto("")
      toast.success("Observación guardada")
      router.refresh()
    })
  }
  function borrar(id: string) {
    if (!confirm("¿Borrar esta observación?")) return
    start(async () => {
      const r = await eliminarObservacionAlerta(id)
      if ("error" in r) return void toast.error(r.error)
      router.refresh()
    })
  }

  return (
    <div className="space-y-1.5">
      {obs.map((o) => (
        <div key={o.id} className="flex items-start justify-between gap-2 rounded bg-blue-50 px-2 py-1.5 text-sm">
          <div className="flex gap-1.5">
            <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-blue-700" />
            <p className="whitespace-pre-wrap text-slate-800">
              {o.texto}
              <span className="ml-2 text-[11px] text-muted-foreground">{o.autor_nombre ?? "—"} · {hora(o.created_at)}</span>
            </p>
          </div>
          {editable && (
            <button type="button" onClick={() => borrar(o.id)} disabled={pending} aria-label="Borrar observación" className="text-slate-400 hover:text-red-600">
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      ))}
      {editable && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) guardar() }}>
          <Input
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            maxLength={2000}
            placeholder="Qué se hizo con las alertas de este día"
            aria-label="Observación"
            className="h-8"
          />
          <Button type="submit" size="sm" variant="outline" disabled={pending || !texto.trim()}>Guardar</Button>
        </form>
      )}
    </div>
  )
}
