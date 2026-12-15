"use client"

import { useMemo, useState, useTransition } from "react"
import { Loader2 } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { guardarLinea, type LineaFormulacion } from "@/actions/presupuesto-formulacion"
import {
  DRIVERS_SUGERIDOS,
  MESES_CORTOS,
  importesLinea,
  indexarPrecio,
  num,
  sumar,
  vacio12,
} from "@/lib/presupuesto/formulacion"
import { fmt$, fmtN } from "./formato"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  paqueteId: string
  tipo: "gasto" | "volumen"
  /** Rubro fijo (se abrió desde un rubro) o null para elegirlo. */
  rubro: string | null
  rubrosSugeridos: string[]
  linea: LineaFormulacion | null
  inflacionPct: number[]
  onSaved: () => void
}

/**
 * Texto del input → número; vacío = 0. Con coma se lee en formato argentino
 * («1.500,50»); sin coma, el punto es decimal (así se muestran los valores
 * guardados: «1500.5»).
 */
function parse(v: string): number {
  const s = v.trim()
  if (s.includes(",")) return num(s.replace(/\./g, "").replace(",", "."))
  return num(s)
}

export function LineaDialog({
  open,
  onOpenChange,
  paqueteId,
  tipo,
  rubro,
  rubrosSugeridos,
  linea,
  inflacionPct,
  onSaved,
}: Props) {
  // El diálogo se monta cada vez que se abre (el padre lo desmonta al cerrar),
  // así que el estado inicial sale de la línea que se edita.
  const [rubroSel, setRubroSel] = useState(linea?.rubro ?? rubro ?? "")
  const [detalle, setDetalle] = useState(linea?.detalle ?? "")
  const [driver, setDriver] = useState(linea?.driver ?? (tipo === "volumen" ? "HL" : ""))
  const [p, setP] = useState<string[]>((linea?.p ?? vacio12()).map((v) => (v ? String(v) : "")))
  const [q, setQ] = useState<string[]>((linea?.q ?? vacio12()).map((v) => (v ? String(v) : "")))
  const [base, setBase] = useState("")
  const [justificacion, setJustificacion] = useState(linea?.justificacion ?? "")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const pNum = useMemo(() => p.map(parse), [p])
  const qNum = useMemo(() => q.map(parse), [q])
  const importes = useMemo(() => importesLinea({ tipo, p: pNum, q: qNum }), [tipo, pNum, qNum])
  const esVolumen = tipo === "volumen"

  function setCelda(fila: "p" | "q", i: number, v: string) {
    const set = fila === "p" ? setP : setQ
    set((prev) => prev.map((x, j) => (j === i ? v : x)))
  }

  function repetirEnero(fila: "p" | "q") {
    const set = fila === "p" ? setP : setQ
    set((prev) => prev.map(() => prev[0]))
  }

  function indexar() {
    const b = parse(base)
    if (!b) return
    setP(indexarPrecio(b, inflacionPct).map(String))
  }

  function guardar() {
    setError(null)
    if (!rubroSel.trim()) {
      setError("Elegí el rubro")
      return
    }
    startTransition(async () => {
      const res = await guardarLinea({
        id: linea?.id,
        paquete_id: paqueteId,
        tipo,
        rubro: rubroSel,
        detalle,
        driver,
        p: pNum,
        q: qNum,
        justificacion,
      })
      if ("error" in res) {
        setError(res.error)
        return
      }
      onOpenChange(false)
      onSaved()
    })
  }

  const hayInflacion = inflacionPct.some((v) => v)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>
            {esVolumen
              ? linea
                ? "Editar volumen"
                : "Agregar volumen"
              : linea
                ? "Editar línea"
                : "Agregar línea"}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          {!esVolumen && (
            <div className="space-y-1">
              <Label>Rubro (cuenta del EERR)</Label>
              <Input
                list="rubros-formulacion"
                value={rubroSel}
                onChange={(e) => setRubroSel(e.target.value)}
                disabled={!!rubro && !linea}
                placeholder="Elegí o escribí el rubro"
              />
              <datalist id="rubros-formulacion">
                {rubrosSugeridos.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </div>
          )}
          <div className="space-y-1">
            <Label>{esVolumen ? "Categoría" : "Detalle"}</Label>
            <Input
              value={detalle}
              onChange={(e) => setDetalle(e.target.value)}
              placeholder={esVolumen ? "Ej. CERVEZAS" : "Ej. Estudio contable, Seguro AE-908-DF"}
            />
          </div>
          {!esVolumen && (
            <div className="space-y-1">
              <Label>Driver (qué es la Q)</Label>
              <Input
                list="drivers-formulacion"
                value={driver}
                onChange={(e) => setDriver(e.target.value)}
                placeholder="Ej. Viajes, HL, Dotación, Fijo mensual"
              />
              <datalist id="drivers-formulacion">
                {DRIVERS_SUGERIDOS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
          )}
        </div>

        {!esVolumen && (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-slate-50 p-2 text-xs">
            <div className="space-y-1">
              <Label className="text-xs">Precio base (dic. año anterior)</Label>
              <Input
                className="h-8 w-40"
                value={base}
                onChange={(e) => setBase(e.target.value)}
                placeholder="Ej. 150000"
              />
            </div>
            <Button size="sm" variant="outline" onClick={indexar} disabled={!hayInflacion || !base}>
              Indexar P por inflación
            </Button>
            <Button size="sm" variant="outline" onClick={() => repetirEnero("p")}>
              Repetir P de enero
            </Button>
            <Button size="sm" variant="outline" onClick={() => repetirEnero("q")}>
              Repetir Q de enero
            </Button>
            {!hayInflacion && (
              <span className="text-muted-foreground">
                Para indexar, primero hay que cargar la inflación del año.
              </span>
            )}
          </div>
        )}
        {esVolumen && (
          <div>
            <Button size="sm" variant="outline" onClick={() => repetirEnero("q")}>
              Repetir enero en todos los meses
            </Button>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-muted-foreground">
                <th className="w-14 text-left font-medium" />
                {MESES_CORTOS.map((m) => (
                  <th key={m} className="px-0.5 text-center font-medium">
                    {m}
                  </th>
                ))}
                <th className="px-1 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {!esVolumen && (
                <tr>
                  <td className="pr-1 font-medium">P ($)</td>
                  {p.map((v, i) => (
                    <td key={i} className="px-0.5 py-0.5">
                      <Input
                        className="h-8 min-w-20 px-1 text-right text-xs"
                        inputMode="decimal"
                        value={v}
                        onChange={(e) => setCelda("p", i, e.target.value)}
                      />
                    </td>
                  ))}
                  <td />
                </tr>
              )}
              <tr>
                <td className="pr-1 font-medium">{esVolumen ? "HL" : "Q"}</td>
                {q.map((v, i) => (
                  <td key={i} className="px-0.5 py-0.5">
                    <Input
                      className="h-8 min-w-16 px-1 text-right text-xs"
                      inputMode="decimal"
                      value={v}
                      onChange={(e) => setCelda("q", i, e.target.value)}
                    />
                  </td>
                ))}
                <td className="px-1 text-right font-medium">{fmtN(sumar(qNum))}</td>
              </tr>
              {!esVolumen && (
                <tr className="text-slate-700">
                  <td className="pr-1 font-medium">P × Q</td>
                  {importes.map((v, i) => (
                    <td key={i} className="px-1 py-1 text-right tabular-nums">
                      {v ? fmt$(v) : "—"}
                    </td>
                  ))}
                  <td className="px-1 text-right font-semibold tabular-nums">
                    {fmt$(sumar(importes))}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="space-y-1">
          <Label>Justificación / supuestos</Label>
          <Textarea
            rows={2}
            value={justificacion}
            onChange={(e) => setJustificacion(e.target.value)}
            placeholder="De dónde sale la Q y el P: contrato, cotización, histórico, iniciativa de ahorro…"
          />
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={pending}>
            {pending && <Loader2 className="mr-1 size-4 animate-spin" />}
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
