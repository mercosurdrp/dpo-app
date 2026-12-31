"use client"

import { useState, useTransition } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  guardarSupuestosAcarreo,
  pasarAcarreoAlPresupuesto,
  type FormulacionData,
  type LineaFormulacion,
} from "@/actions/presupuesto-formulacion"
import {
  ORIGENES,
  PLANTAS,
  PRODUCTOS,
  PRODUCTO_LABELS,
  REAL_2026,
  RUBRO_FLETE,
  RUBRO_RDF,
  SUPUESTOS_DEFAULT,
  calcularAcarreo,
  coincideConPresupuesto,
  enMinuscula,
  validarSupuestos,
  type SupuestosAcarreo,
} from "@/lib/presupuesto/acarreo-calculos"
import { MESES_CORTOS, sumar } from "@/lib/presupuesto/formulacion"
import { fmt$, fmtC, fmtM, fmtN } from "./formato"

const redondo = (v: number) => fmtN(Math.round(v))

/** Número editable: acepta coma decimal y avisa sólo cuando es válido. */
function Numero({
  valor,
  onChange,
  disabled,
  etiqueta,
  ancho = "w-24",
}: {
  valor: number
  onChange: (v: number) => void
  disabled: boolean
  etiqueta: string
  ancho?: string
}) {
  const [texto, setTexto] = useState(String(valor).replace(".", ","))
  const leido = texto.trim() === "" ? NaN : Number(texto.replace(",", "."))
  return (
    <Input
      aria-label={etiqueta}
      aria-invalid={!Number.isFinite(leido)}
      inputMode="decimal"
      className={`h-8 px-2 text-right text-xs ${ancho}`}
      value={texto}
      disabled={disabled}
      onChange={(e) => {
        setTexto(e.target.value)
        const n = e.target.value.trim() === "" ? NaN : Number(e.target.value.replace(",", "."))
        onChange(n)
      }}
    />
  )
}

function Fila({ nombre, meses, formato, fuerte, sub }: {
  nombre: string
  meses: number[]
  formato: (v: number) => string
  fuerte?: boolean
  sub?: string
}) {
  return (
    <tr className={`border-t ${fuerte ? "bg-slate-50 font-semibold" : ""}`}>
      <td className="whitespace-nowrap px-3 py-1.5 text-left">
        {nombre}
        {sub && <span className="ml-1 text-[10px] font-normal text-muted-foreground">{sub}</span>}
      </td>
      {meses.map((v, i) => (
        <td key={i} className="px-2 py-1.5 text-right" title={fmtN(v)}>{formato(v)}</td>
      ))}
      <td className="px-3 py-1.5 text-right font-semibold">{formato(sumar(meses))}</td>
    </tr>
  )
}

function Tabla({ primera, children }: { primera: string; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-xs tabular-nums">
        <thead className="bg-slate-50 text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">{primera}</th>
            {MESES_CORTOS.map((m) => <th key={m} className="px-2 py-2 text-right font-medium">{m}</th>)}
            <th className="px-3 py-2 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

/** Acarreo: supuestos editables y la cuenta de volumen a viajes, RDF y flete. */
export function AcarreoCalculo({
  data,
  paqueteId,
  lineas,
  bloqueado,
  onSaved,
}: {
  data: FormulacionData
  paqueteId: string
  lineas: LineaFormulacion[]
  bloqueado: boolean
  onSaved: () => void
}) {
  const { anio } = data
  const guardado = data.acarreo.supuestos
  const [s, setS] = useState<SupuestosAcarreo>(guardado)
  const [pending, startTransition] = useTransition()

  const volumen = data.lineas.filter((l) => l.tipo === "volumen")
  const cambiado = JSON.stringify(s) !== JSON.stringify(guardado)
  const hayVacios = JSON.stringify(s).includes("null") // NaN se serializa como null
  const invalido = hayVacios ? "Hay un supuesto vacío o que no es un número" : validarSupuestos(s)
  // Con un dato a medio escribir se sigue mostrando la última cuenta guardada.
  const vigente = invalido ? guardado : s
  const c = calcularAcarreo(volumen, vigente)
  const alDia = coincideConPresupuesto(calcularAcarreo(volumen, guardado), lineas)
  const reemplaza = lineas.filter((l) => l.rubro === RUBRO_FLETE || l.rubro === RUBRO_RDF)
  const sinAumentos = sumar(vigente.aumentoRdf) === 0 || sumar(vigente.aumentoFlete) === 0

  function correr(fn: () => Promise<{ error: string } | { data: unknown }>) {
    startTransition(async () => {
      const r = await fn()
      if ("error" in r) alert(r.error)
      else onSaved()
    })
  }

  function pasar() {
    const lista = reemplaza.map((l) => `• ${l.detalle ?? l.rubro}`).join("\n")
    if (
      confirm(
        `Se carga un renglón de flete y uno de RDF, con el total de todas las plantas.` +
          (reemplaza.length ? `\n\nReemplazan a estas líneas:\n${lista}` : ""),
      )
    ) {
      correr(() => pasarAcarreoAlPresupuesto(paqueteId))
    }
  }

  if (volumen.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
        Ventas todavía no cargó el volumen {anio}: sin eso no hay viajes que calcular.
      </p>
    )
  }

  const editable = { disabled: bloqueado || pending }
  const simples: { nombre: string; valor: number; base: number; unidad: string; origen: string; set: (v: number) => void }[] = [
    {
      nombre: "Cerveza retornable",
      valor: s.pctRetornable,
      base: SUPUESTOS_DEFAULT.pctRetornable,
      unidad: "% de los HL",
      origen: ORIGENES.pctRetornable,
      set: (v) => setS((x) => ({ ...x, pctRetornable: v })),
    },
    ...PRODUCTOS.map((p) => ({
      nombre: `Equipo de ${enMinuscula(p)}`,
      valor: s.hlEquipo[p],
      base: SUPUESTOS_DEFAULT.hlEquipo[p],
      unidad: "HL por viaje",
      origen: ORIGENES[p],
      set: (v: number) => setS((x) => ({ ...x, hlEquipo: { ...x.hlEquipo, [p]: v } })),
    })),
    ...PLANTAS.flatMap((p) =>
      p.producto === "ung"
        ? [{
            nombre: `UNG a ${p.nombre}`,
            valor: s.repartoUng[p.id],
            base: SUPUESTOS_DEFAULT.repartoUng[p.id],
            unidad: "% de los viajes",
            origen: ORIGENES.repartoUng,
            set: (v: number) => setS((x) => ({ ...x, repartoUng: { ...x.repartoUng, [p.id]: v } })),
          }]
        : [],
    ),
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-slate-50 p-3">
        <div className="text-sm">
          <p className="font-medium text-slate-900">
            {fmtN(sumar(c.totalViajes))} viajes · RDF {fmtM(sumar(c.rdf))} · flete {fmtM(sumar(c.flete))} · saldo{" "}
            {fmtM(sumar(c.saldo))}
          </p>
          <p className={`text-xs ${alDia ? "text-emerald-700" : "text-amber-800"}`}>
            {alDia
              ? "El presupuesto cargado coincide con el cálculo guardado."
              : "El presupuesto cargado no coincide con el cálculo guardado: falta pasarlo, o cambió el volumen de Ventas."}
          </p>
          {data.acarreo.guardadoAt && (
            <p className="text-xs text-muted-foreground">
              Supuestos guardados el {new Date(data.acarreo.guardadoAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}
              {data.acarreo.guardadoPor ? ` por ${data.acarreo.guardadoPor}` : ""}
            </p>
          )}
        </div>
        {!bloqueado && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={pending || !cambiado || !!invalido}
              onClick={() => correr(() => guardarSupuestosAcarreo(paqueteId, s))}
            >
              {pending && <Loader2 className="mr-1 size-4 animate-spin" />}
              Guardar supuestos
            </Button>
            <Button
              disabled={pending || cambiado || alDia}
              title={cambiado ? "Primero guardá los supuestos" : undefined}
              onClick={pasar}
            >
              Pasar al presupuesto
            </Button>
          </div>
        )}
      </div>
      {invalido && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{invalido}</p>}
      {sinAumentos && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Falta cargar los aumentos {anio} de RDF o de flete: hoy están en 0 %.
        </p>
      )}

      <section className="space-y-2">
        <h3 className="font-semibold text-slate-900">1. Supuestos</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-xs">
            <tbody>
              {simples.map((f) => (
                <tr key={f.nombre} className="border-t first:border-t-0">
                  <td className="whitespace-nowrap px-3 py-1.5 font-medium text-slate-900">{f.nombre}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    <span className="inline-flex items-center gap-2">
                      <Numero etiqueta={f.nombre} valor={f.valor} onChange={f.set} {...editable} />
                      {f.unidad}
                    </span>
                  </td>
                  <td className="min-w-72 px-3 py-1.5 text-muted-foreground">
                    {f.valor === f.base ? f.origen : `Modificado a mano. Valor original ${fmtN(f.base)}: ${f.origen}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Planta</th>
                <th className="px-3 py-2 text-left font-medium">Paletas por viaje</th>
                <th className="px-3 py-2 text-left font-medium">RDF por paleta ($)</th>
                <th className="px-3 py-2 text-right font-medium">RDF por viaje</th>
                <th className="px-3 py-2 text-left font-medium">Flete por viaje ($)</th>
              </tr>
            </thead>
            <tbody>
              {PLANTAS.map((p) => {
                const t = s.tarifas[p.id]
                const set = (k: keyof typeof t) => (v: number) =>
                  setS((x) => ({ ...x, tarifas: { ...x.tarifas, [p.id]: { ...x.tarifas[p.id], [k]: v } } }))
                return (
                  <tr key={p.id} className="border-t">
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <span className="font-medium text-slate-900">{p.nombre}</span>{" "}
                      <span className="text-muted-foreground">{PRODUCTO_LABELS[p.producto]}</span>
                    </td>
                    <td className="px-3 py-1.5"><Numero etiqueta={`${p.nombre}, paletas`} valor={t.paletas} onChange={set("paletas")} ancho="w-16" {...editable} /></td>
                    <td className="px-3 py-1.5"><Numero etiqueta={`${p.nombre}, RDF por paleta`} valor={t.rdfPaleta} onChange={set("rdfPaleta")} {...editable} /></td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{fmt$(t.paletas * t.rdfPaleta)}</td>
                    <td className="px-3 py-1.5"><Numero etiqueta={`${p.nombre}, flete`} valor={t.flete} onChange={set("flete")} {...editable} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">{ORIGENES.tarifas}</p>

        <div className="overflow-x-auto rounded-lg border">
          <table className="text-xs">
            <thead className="bg-slate-50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Aumento %</th>
                {MESES_CORTOS.map((m) => <th key={m} className="px-1 py-2 text-center font-medium">{m}</th>)}
              </tr>
            </thead>
            <tbody>
              {([["aumentoRdf", "RDF"], ["aumentoFlete", "Flete"]] as const).map(([k, nombre]) => (
                <tr key={k} className="border-t">
                  <td className="px-3 py-1.5 font-medium">{nombre}</td>
                  {s[k].map((v, i) => (
                    <td key={i} className="px-1 py-1.5">
                      <Numero
                        etiqueta={`Aumento ${nombre} ${MESES_CORTOS[i]}`}
                        valor={v}
                        ancho="w-14"
                        onChange={(n) => setS((x) => ({ ...x, [k]: x[k].map((y, j) => (j === i ? n : y)) }))}
                        {...editable}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">{ORIGENES.aumentos}</p>
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold text-slate-900">2. HL por producto</h3>
        <Tabla primera="HL">
          {PRODUCTOS.map((p) => <Fila key={p} nombre={PRODUCTO_LABELS[p]} meses={c.hl[p]} formato={redondo} />)}
        </Tabla>
        <p className="text-xs text-muted-foreground">
          Volumen que cargó Ventas. No generan viajes propios {redondo(sumar(c.hlSinViajes))} HL de vinos,
          adyacencias y marketplace.
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold text-slate-900">3. Viajes por planta (HL ÷ HL por equipo)</h3>
        <Tabla primera="Planta">
          {c.plantas.map((p) => (
            <Fila key={p.id} nombre={p.nombre} sub={PRODUCTO_LABELS[p.producto]} meses={p.viajes} formato={fmtN} />
          ))}
          <Fila nombre="Retornable" meses={c.retornable} formato={fmtN} fuerte />
          <Fila nombre="No retornable" meses={c.noRetornable} formato={fmtN} fuerte />
          <Fila nombre="Total" meses={c.totalViajes} formato={fmtN} fuerte />
        </Tabla>
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold text-slate-900">4. Pesos (viajes × valor por viaje)</h3>
        <Tabla primera="RDF que reconoce Quilmes">
          {c.plantas.map((p) => <Fila key={p.id} nombre={p.nombre} meses={p.rdf} formato={fmtC} />)}
          <Fila nombre="Total RDF" meses={c.rdf} formato={fmtC} fuerte />
        </Tabla>
        <Tabla primera="Flete que se paga">
          {c.plantas.map((p) => <Fila key={p.id} nombre={p.nombre} meses={p.flete} formato={fmtC} />)}
          <Fila nombre="Total flete" meses={c.flete} formato={fmtC} fuerte />
          <Fila nombre="Saldo (RDF − flete)" meses={c.saldo} formato={fmtC} fuerte />
        </Tabla>
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold text-slate-900">5. Control contra el real 2026</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-xs tabular-nums">
            <thead className="bg-slate-50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Enero a noviembre</th>
                <th className="px-3 py-2 text-right font-medium">Real 2026</th>
                <th className="px-3 py-2 text-right font-medium">Cálculo {anio}</th>
              </tr>
            </thead>
            <tbody>
              {PRODUCTOS.map((p) => (
                <tr key={p} className="border-t">
                  <td className="px-3 py-1.5">Viajes, {enMinuscula(p)}</td>
                  <td className="px-3 py-1.5 text-right">{REAL_2026.viajes[p]}</td>
                  <td className="px-3 py-1.5 text-right">{sumar(c.viajes[p].slice(0, 11))}</td>
                </tr>
              ))}
              <tr className="border-t">
                <td className="px-3 py-1.5">Viajes, otras plantas</td>
                <td className="px-3 py-1.5 text-right">{REAL_2026.otros}</td>
                <td className="px-3 py-1.5 text-right">0</td>
              </tr>
              <tr className="border-t">
                <td className="px-3 py-1.5">RDF</td>
                <td className="px-3 py-1.5 text-right">{fmtM(REAL_2026.rdf)}</td>
                <td className="px-3 py-1.5 text-right">{fmtM(sumar(c.rdf.slice(0, 11)))}</td>
              </tr>
              <tr className="border-t">
                <td className="px-3 py-1.5">Flete</td>
                <td className="px-3 py-1.5 text-right">{fmtM(REAL_2026.flete)}</td>
                <td className="px-3 py-1.5 text-right">{fmtM(sumar(c.flete.slice(0, 11)))}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Real de la base de Acarreo, a los precios de cada mes de 2026. No coincide exactamente con el EERR.
        </p>
      </section>
    </div>
  )
}
