"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle, Pencil, Truck, UserPlus, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { guardarMiFormacion, type MiFormacionData } from "@/actions/mi-formacion"
import { MAX_TEXTO_EVENTUAL, type Lugar, type RolFormacion } from "@/lib/salidas/formacion"

const EVENTUAL = "__eventual__"
const selectCls =
  "h-11 w-full rounded-lg border border-input bg-white px-3 text-base outline-none focus:ring-2 focus:ring-ring"

/** Un lugar de ayudante en el form. `modo` distingue "vacío" de "eventual sin escribir". */
interface LugarForm {
  modo: string // "" = nadie, EVENTUAL = por nombre, o el empleado_id
  texto: string
}

const aForm = (l: Lugar | undefined): LugarForm =>
  l?.empleadoId ? { modo: l.empleadoId, texto: "" } : l?.texto ? { modo: EVENTUAL, texto: l.texto } : { modo: "", texto: "" }

const aLugar = (l: LugarForm): Lugar =>
  l.modo === EVENTUAL ? { empleadoId: null, texto: l.texto } : { empleadoId: l.modo || null, texto: null }

/** «¿En qué camión salís?»: camión + rol, y el chofer carga a su equipo. */
export function MiFormacionCard({ datos }: { datos: MiFormacionData }) {
  const router = useRouter()
  const { miId, hoy, miLugar, sugerencia, companeros, patentes } = datos
  const miFila = miLugar ? hoy.find((f) => f.patente === miLugar.patente) : undefined

  /** Los que ya se anotaron hoy en ese camión; si no hay nadie, los de la última vez. */
  function equipoInicial(p: string): [LugarForm, LugarForm] {
    const fila = hoy.find((f) => f.patente === p)
    const anotados = (fila?.ayudantes ?? []).filter((l) => (l.empleadoId && l.empleadoId !== miId) || l.texto)
    const base =
      anotados.length > 0 || fila?.chofer === miId
        ? anotados
        : p === sugerencia?.patente && sugerencia.rol === "chofer"
          ? sugerencia.ayudantes
          : []
    return [aForm(base[0]), aForm(base[1])]
  }

  const [editando, setEditando] = useState(false)
  const [rol, setRol] = useState<RolFormacion | null>(miLugar?.rol ?? sugerencia?.rol ?? null)
  const [patente, setPatente] = useState(miLugar?.patente ?? sugerencia?.patente ?? "")
  const [equipo, setEquipo] = useState<[LugarForm, LugarForm]>(() =>
    equipoInicial(miLugar?.patente ?? sugerencia?.patente ?? ""),
  )
  const [avisos, setAvisos] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [pendiente, iniciar] = useTransition()

  const nombre = (id: string | null) => companeros.find((c) => c.id === id)?.nombre ?? "—"
  const nombreLugar = (l: Lugar) => (l.empleadoId ? nombre(l.empleadoId) : l.texto ? `${l.texto} (eventual)` : null)

  function limpiar() {
    setAvisos([])
    setError(null)
  }

  function elegirPatente(p: string) {
    limpiar()
    setPatente(p)
    // Cambia de camión y en el nuevo no hay nadie: el equipo se va con el chofer.
    const inicial = equipoInicial(p)
    if (inicial.some((l) => l.modo)) setEquipo(inicial)
  }

  function cambiarLugar(i: 0 | 1, cambio: Partial<LugarForm>) {
    limpiar()
    setEquipo((prev) => {
      const n: [LugarForm, LugarForm] = [prev[0], prev[1]]
      n[i] = { ...n[i], ...cambio }
      return n
    })
  }

  function abrirEdicion() {
    limpiar()
    setRol(miLugar?.rol ?? null)
    setPatente(miLugar?.patente ?? "")
    setEquipo(equipoInicial(miLugar?.patente ?? ""))
    setEditando(true)
  }

  function guardar(confirmado: boolean) {
    limpiar()
    if (!rol) return setError("Elegí si vas de chofer o de ayudante.")
    if (!patente) return setError("Elegí el camión.")
    if (rol === "chofer" && equipo.some((l) => l.modo === EVENTUAL && !l.texto.trim())) {
      return setError("Escribí el nombre del eventual, o dejá ese lugar sin ayudante.")
    }
    iniciar(async () => {
      const r = await guardarMiFormacion({ patente, rol, ayudantes: equipo.map(aLugar), confirmado })
      if ("error" in r) return setError(r.error)
      if ("confirmar" in r) return setAvisos(r.confirmar)
      setEditando(false)
      router.refresh()
    })
  }

  // ---------- Ya está cargado ----------
  if (miLugar && miFila && !editando) {
    const ayudantes = miFila.ayudantes.map(nombreLugar).filter(Boolean)
    return (
      <Card className="border-green-200 bg-green-50">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <Truck className="size-5" />
              Tu camión de hoy
            </CardTitle>
            <Badge className="bg-green-100 text-green-700">
              {miLugar.rol === "chofer" ? "Chofer" : "Ayudante"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-start gap-3">
            <CheckCircle className="mt-1 size-6 shrink-0 text-green-500" />
            <div>
              <p className="text-lg font-bold text-green-800">{miLugar.patente}</p>
              <p className="text-sm text-green-800">
                Chofer: <strong>{miFila.chofer ? nombre(miFila.chofer) : "todavía sin cargar"}</strong>
              </p>
              <p className="text-sm text-green-800">
                Ayudantes: <strong>{ayudantes.length ? ayudantes.join(" · ") : "ninguno"}</strong>
              </p>
            </div>
          </div>
          <Button variant="outline" size="lg" className="w-full bg-white" onClick={abrirEdicion}>
            <Pencil className="mr-2 size-4" />
            {miLugar.rol === "chofer" ? "Cambiar camión o equipo" : "No es así, cambiar"}
          </Button>
        </CardContent>
      </Card>
    )
  }

  // ---------- Form ----------
  const filaElegida = hoy.find((f) => f.patente === patente)
  return (
    <Card className="border-amber-300 bg-amber-50">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Truck className="size-5" />
          ¿En qué camión salís hoy?
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Rol">
          {(["chofer", "ayudante"] as const).map((r) => (
            <Button
              key={r}
              type="button"
              size="lg"
              variant={rol === r ? "default" : "outline"}
              aria-pressed={rol === r}
              className={rol === r ? "bg-blue-600 hover:bg-blue-700" : "bg-white"}
              onClick={() => {
                limpiar()
                setRol(r)
              }}
            >
              {r === "chofer" ? "Soy chofer" : "Soy ayudante"}
            </Button>
          ))}
        </div>

        <div>
          <label htmlFor="formacion-camion" className="mb-1 block text-sm font-medium text-slate-700">
            Camión
          </label>
          <select
            id="formacion-camion"
            value={patente}
            onChange={(e) => elegirPatente(e.target.value)}
            className={selectCls}
          >
            <option value="">— Elegir —</option>
            {patentes.map((p) => {
              const chofer = hoy.find((f) => f.patente === p)?.chofer
              return (
                <option key={p} value={p}>
                  {p}
                  {chofer && chofer !== miId ? ` · ${nombre(chofer)}` : ""}
                </option>
              )
            })}
          </select>
          {rol === "ayudante" && filaElegida && (
            <p className="mt-1 text-xs text-slate-600">
              Chofer: {filaElegida.chofer ? nombre(filaElegida.chofer) : "todavía sin cargar"}
            </p>
          )}
        </div>

        {rol === "chofer" && patente && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <Users className="size-4" /> Tu equipo
            </p>
            {([0, 1] as const).map((i) => {
              const otro = equipo[i === 0 ? 1 : 0].modo
              return (
                <div key={i} className="space-y-2">
                  <select
                    aria-label={`Ayudante ${i + 1}`}
                    value={equipo[i].modo}
                    onChange={(e) => cambiarLugar(i, { modo: e.target.value, texto: "" })}
                    className={selectCls}
                  >
                    <option value="">Ayudante {i + 1}: nadie</option>
                    <option value={EVENTUAL}>✎ No está en la lista (eventual)</option>
                    {companeros
                      .filter((c) => c.id !== miId && c.id !== otro)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nombre}
                        </option>
                      ))}
                  </select>
                  {equipo[i].modo === EVENTUAL && (
                    <div className="flex items-center gap-2">
                      <UserPlus className="size-5 shrink-0 text-slate-500" />
                      <input
                        aria-label={`Nombre del eventual ${i + 1}`}
                        value={equipo[i].texto}
                        maxLength={MAX_TEXTO_EVENTUAL}
                        onChange={(e) => cambiarLugar(i, { texto: e.target.value })}
                        placeholder="Apellido y nombre"
                        className={selectCls}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        {avisos.length > 0 ? (
          <div className="space-y-3 rounded-lg border border-amber-300 bg-white p-3">
            <ul className="space-y-1 text-sm text-slate-800">
              {avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" size="lg" onClick={limpiar} disabled={pendiente}>
                Volver
              </Button>
              <Button
                type="button"
                size="lg"
                className="bg-blue-600 hover:bg-blue-700"
                onClick={() => guardar(true)}
                disabled={pendiente}
              >
                {pendiente ? "Guardando..." : "Sí, guardar"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            {editando && (
              <Button type="button" variant="outline" size="lg" onClick={() => setEditando(false)} disabled={pendiente}>
                Cancelar
              </Button>
            )}
            <Button
              type="button"
              size="lg"
              className="flex-1 bg-blue-600 hover:bg-blue-700"
              onClick={() => guardar(false)}
              disabled={pendiente}
            >
              {pendiente ? "Guardando..." : "Guardar"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
