"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { MessageSquare, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  crearObservacionAlerta, eliminarObservacionAlerta,
  type AlertaAtipico, type AlertaDuplicado, type AlertasPedidosDia, type ObservacionAlerta,
} from "@/actions/alertas-pedidos"
import {
  EXCESO_MIN_BULTOS, MIN_COMPRAS, VECES_PROMEDIO, VENTANA_PROMEDIO_DIAS, type PedidoDetalle,
} from "@/lib/alertas-pedidos/reglas"

const num = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })
const money = (n: number) => "$" + Math.round(n).toLocaleString("es-AR")
const hora = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    timeZone: "America/Argentina/Buenos_Aires",
  })
const ORIGEN: Record<string, string> = { BEES: "BEES", GESTION: "Gestión", PREVENTA: "Preventa" }
const INICIAL_DOW = ["D", "L", "M", "X", "J", "V", "S"]

export function AlertasPedidosClient({ data }: { data: AlertasPedidosDia }) {
  const identicos = data.duplicados.filter((a) => a.detalle.identicos)
  const posibles = data.duplicados.filter((a) => !a.detalle.identicos)
  const obsDe = (id: number | null) => data.observaciones.filter((o) => o.id_cliente === id)
  const ctx = { fecha: data.fecha, editable: data.puede_editar }

  return (
    <div className="space-y-4">
      {data.aviso && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{data.aviso}</div>
      )}
      <Card>
        <CardContent className="pt-4"><RegistroMes data={data} /></CardContent>
      </Card>

      {!data.foto ? (
        <p className="rounded-lg border border-slate-200 p-4 text-sm text-muted-foreground">
          No hay foto de esta fecha: el dashboard de Ventas no tiene pedidos cargados para ese día.
        </p>
      ) : (
        <>
          <p className="text-sm text-slate-600">
            {data.foto.pedidos} pedidos de {data.foto.clientes} clientes
            {data.foto.leido_en && <> · leídos de Chess el {hora(data.foto.leido_en)}</>}
          </p>
          <Card>
            <CardContent className="pt-4">
              <Tabs defaultValue="duplicados">
                <TabsList>
                  <TabsTrigger value="duplicados">Idénticos y duplicados ({data.duplicados.length})</TabsTrigger>
                  <TabsTrigger value="atipicos">Cantidad atípica ({data.atipicos.length})</TabsTrigger>
                </TabsList>

                <TabsContent value="duplicados" className="space-y-5 pt-3">
                  <Seccion
                    titulo="Pedidos idénticos"
                    ayuda="El cliente tiene dos pedidos con los mismos artículos y las mismas cantidades."
                    vacio="No hay pedidos idénticos."
                    n={identicos.length}
                  >
                    {identicos.map((a) => (
                      <FilaDuplicado key={a.id} a={a} obs={obsDe(a.id_cliente)} {...ctx} />
                    ))}
                  </Seccion>
                  <Seccion
                    titulo="Posibles duplicados"
                    ayuda="El cliente tiene dos o más pedidos para el mismo día y repite algún artículo."
                    vacio="No hay posibles duplicados."
                    n={posibles.length}
                  >
                    {posibles.map((a) => (
                      <FilaDuplicado key={a.id} a={a} obs={obsDe(a.id_cliente)} {...ctx} />
                    ))}
                  </Seccion>
                </TabsContent>

                <TabsContent value="atipicos" className="space-y-3 pt-3">
                  <Seccion
                    titulo="Cantidad atípica"
                    ayuda={`Compra ${VECES_PROMEDIO} veces o más su promedio de los últimos ${VENTANA_PROMEDIO_DIAS} días, con al menos ${EXCESO_MIN_BULTOS} bultos de más; o Ventas marcó algún artículo.`}
                    vacio="No hay cantidades atípicas."
                    n={data.atipicos.length}
                  >
                    {data.atipicos.map((a) => (
                      <FilaAtipico key={a.id} a={a} obs={obsDe(a.id_cliente)} {...ctx} />
                    ))}
                  </Seccion>
                  {data.foto.sin_historia > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {data.foto.sin_historia} clientes tienen menos de {MIN_COMPRAS} compras en {VENTANA_PROMEDIO_DIAS} días:
                      no se comparan con su promedio.
                    </p>
                  )}
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </>
      )}

      <Card>
        <CardContent className="space-y-2 pt-4">
          <h2 className="text-sm font-semibold text-slate-900">Observación general del día</h2>
          <Observaciones obs={obsDe(null)} idCliente={null} {...ctx} />
        </CardContent>
      </Card>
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

function Seccion({
  titulo, ayuda, vacio, n, children,
}: {
  titulo: string; ayuda: string; vacio: string; n: number; children: React.ReactNode
}) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">{titulo} ({n})</h2>
        <p className="text-xs text-muted-foreground">{ayuda}</p>
      </div>
      {n === 0 ? <p className="text-sm text-muted-foreground">{vacio}</p> : <div className="space-y-3">{children}</div>}
    </section>
  )
}

interface FilaProps { obs: ObservacionAlerta[]; fecha: string; editable: boolean }

function Encabezado({ a, children }: { a: AlertaDuplicado | AlertaAtipico; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-slate-900">{a.cliente ?? "Cliente"}</span>
        <span className="text-xs text-muted-foreground">
          {a.id_cliente}{a.vendedor ? ` · ${a.vendedor}` : ""}
        </span>
        {children}
        {!a.vigente && (
          <Badge variant="outline" title="Apareció en una lectura anterior. Pudo anularse, corregirse, cambiar de fecha o facturarse.">
            Ya no figura
          </Badge>
        )}
      </div>
      <span className="text-sm tabular-nums text-slate-700">{num(a.bultos)} bultos · {money(a.importe)}</span>
    </div>
  )
}

function FilaDuplicado({ a, ...r }: { a: AlertaDuplicado } & FilaProps) {
  return (
    <div className={`space-y-2 rounded-lg border border-slate-200 p-3 ${a.vigente ? "" : "opacity-70"}`}>
      <Encabezado a={a} />
      <Pedidos pedidos={a.detalle.pedidos} resaltar={a.detalle.repetidos} etiqueta="repetido" />
      <Observaciones idCliente={a.id_cliente} {...r} />
    </div>
  )
}

function FilaAtipico({ a, ...r }: { a: AlertaAtipico } & FilaProps) {
  const h = a.detalle.historia
  return (
    <div className={`space-y-2 rounded-lg border border-slate-200 p-3 ${a.vigente ? "" : "opacity-70"}`}>
      <Encabezado a={a}>
        {a.detalle.supera_promedio && h && (
          <Badge className="border-0 bg-red-100 text-red-800">
            {num(a.detalle.bultos_chess / h.promedio)} veces su promedio
          </Badge>
        )}
        {a.detalle.lineas_ventas.length > 0 && (
          <Badge className="border-0 bg-amber-100 text-amber-800">Marcado por Ventas</Badge>
        )}
      </Encabezado>
      <p className="text-sm text-slate-600">
        {h ? (
          <>
            Pide {num(a.detalle.bultos_chess)} bultos por Chess. Compra en promedio {num(h.promedio)} por vez;
            su máximo fue {num(h.maximo)} ({h.compras} compras en {VENTANA_PROMEDIO_DIAS} días).
          </>
        ) : (
          <>Sin compras suficientes en {VENTANA_PROMEDIO_DIAS} días para calcular su promedio.</>
        )}
      </p>
      <Pedidos pedidos={a.detalle.pedidos} resaltar={a.detalle.lineas_ventas} etiqueta="marcado por Ventas" />
      <Observaciones idCliente={a.id_cliente} {...r} />
    </div>
  )
}

/** Los pedidos del cliente lado a lado, con los artículos de la alerta resaltados. */
function Pedidos({ pedidos, resaltar, etiqueta }: { pedidos: PedidoDetalle[]; resaltar: number[]; etiqueta: string }) {
  const marcados = new Set(resaltar)
  return (
    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
      {pedidos.map((p) => (
        <div key={p.id_pedido} className="rounded border border-slate-100 bg-slate-50 p-2 text-xs">
          <div className="mb-1 flex justify-between gap-2 font-medium text-slate-700">
            <span>{p.id_pedido} · {ORIGEN[p.origen] ?? p.origen}</span>
            <span className="whitespace-nowrap tabular-nums">{num(p.bultos)} bultos</span>
          </div>
          <ul className="max-h-48 space-y-0.5 overflow-y-auto">
            {[...p.lineas]
              .sort((a, b) => Number(marcados.has(b.id_articulo)) - Number(marcados.has(a.id_articulo)) || b.bultos - a.bultos)
              .map((l, i) => (
                <li
                  key={`${l.id_articulo}-${i}`}
                  title={marcados.has(l.id_articulo) ? etiqueta : undefined}
                  className={`flex justify-between gap-2 rounded px-1 ${marcados.has(l.id_articulo) ? "bg-amber-100 font-medium text-amber-950" : "text-slate-600"}`}
                >
                  <span>{l.articulo}</span>
                  <span className="whitespace-nowrap tabular-nums">
                    {num(l.bultos)}{l.unidades > 0 ? ` + ${num(l.unidades)} un.` : ""}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function Observaciones({ obs, idCliente, fecha, editable }: FilaProps & { idCliente: number | null }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [texto, setTexto] = useState("")

  function guardar() {
    start(async () => {
      const r = await crearObservacionAlerta({ fecha, id_cliente: idCliente, texto })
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
            placeholder="Dejar una observación"
            aria-label="Observación"
            className="h-8"
          />
          <Button type="submit" size="sm" variant="outline" disabled={pending || !texto.trim()}>Guardar</Button>
        </form>
      )}
    </div>
  )
}
