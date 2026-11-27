"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Paperclip, X } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { createReporte, updateReporte } from "@/actions/reportes-seguridad"
import {
  CLASES_ACCIDENTE,
  CLASE_ACCIDENTE_AYUDA,
  CLASE_ACCIDENTE_LABELS,
  MARCA_IN_ITINERE,
  claseAccidenteDe,
  esInItinere,
  type ClaseAccidente,
} from "@/lib/seguridad/in-itinere"
import {
  REPORTE_SEGURIDAD_TIPO_LABELS,
  REPORTE_SEGURIDAD_LOCALIDAD_LABELS,
  REPORTE_SEGURIDAD_AREA_LABELS,
  REPORTE_SEGURIDAD_PUESTO_LABELS,
  REPORTE_SEGURIDAD_SIF_NO,
  REPORTE_SEGURIDAD_SIF_SELECCION_LABELS,
  REPORTE_SEGURIDAD_TIPO_ACCIDENTE_LABELS,
  sifSeleccionDeReporte,
  type ReporteSeguridad,
  type ReporteSeguridadTipo,
  type ReporteSeguridadLocalidad,
  type ReporteSeguridadArea,
  type ReporteSeguridadPuesto,
  type ReporteSeguridadSifSeleccion,
  type ReporteSeguridadTipoAccidente,
} from "@/types/database"

const BUCKET = "reportes-seguridad"

const TIPOS: ReporteSeguridadTipo[] = [
  "accidente",
  "incidente",
  "acto_inseguro",
  "ruta_riesgo",
  "acto_seguro",
]

const LOCALIDADES: ReporteSeguridadLocalidad[] = [
  "san_nicolas",
  "ramallo",
  "pergamino",
  "colon",
  "otro",
]

const AREAS: ReporteSeguridadArea[] = [
  "deposito",
  "distribucion",
  "ventas",
  "administracion",
]

const PUESTOS: ReporteSeguridadPuesto[] = [
  "ayudante_distribucion",
  "chofer_distribucion",
  "operario_deposito",
  "promotor_ventas",
  "repositor",
  "administracion",
  "mando_medio",
  "otro",
]

const TIPOS_SIF: ReporteSeguridadSifSeleccion[] = [
  "sif_actual",
  "sif_potencial",
  "sif_precursor",
  REPORTE_SEGURIDAD_SIF_NO,
]

const TIPOS_ACCIDENTE: ReporteSeguridadTipoAccidente[] = [
  "fat",
  "lti",
  "mdi",
  "mti",
  "fai",
  "sio",
  "sho",
]

const MAX_FILE_BYTES = 25 * 1024 * 1024 // 25MB por archivo

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`
}

function sanitizeFileName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .slice(0, 120)
}

type DentroCD = "" | "dentro" | "fuera"

export function NuevoReporteDialog({
  open,
  onOpenChange,
  reporte,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** Si viene, el diálogo funciona en modo "editar". */
  reporte?: ReporteSeguridad | null
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const isEdit = !!reporte

  const [tipo, setTipo] = useState<ReporteSeguridadTipo>("incidente")
  const [fecha, setFecha] = useState<string>(todayISO())
  const [hora, setHora] = useState<string>("")
  const [lugar, setLugar] = useState<string>("")
  const [localidad, setLocalidad] = useState<ReporteSeguridadLocalidad | "">("")
  const [area, setArea] = useState<ReporteSeguridadArea | "">("")
  const [descripcion, setDescripcion] = useState<string>("")
  const [accionTomada, setAccionTomada] = useState<string>("")

  const [damnificadoNombre, setDamnificadoNombre] = useState<string>("")
  const [damnificadoPuesto, setDamnificadoPuesto] = useState<
    ReporteSeguridadPuesto | ""
  >("")
  const [dentroCD, setDentroCD] = useState<DentroCD>("")
  const [tipoSif, setTipoSif] = useState<ReporteSeguridadSifSeleccion | "">("")
  const [tipoAccidente, setTipoAccidente] = useState<
    ReporteSeguridadTipoAccidente | ""
  >("")

  const [quienQue, setQuienQue] = useState<string>("")
  // Sólo accidentes: laboral (suma a la pirámide) o in itinere (no suma).
  const [claseAccidente, setClaseAccidente] = useState<ClaseAccidente | "">("")

  const [files, setFiles] = useState<File[]>([])

  const esAccIncid = tipo === "accidente" || tipo === "incidente"

  // Cuando se abre, precargar datos en modo editar.
  useEffect(() => {
    if (!open) return
    if (reporte) {
      setTipo(reporte.tipo)
      setFecha(reporte.fecha)
      setHora(reporte.hora ?? "")
      setLugar(reporte.lugar ?? "")
      setLocalidad(reporte.localidad ?? "")
      setArea(reporte.area ?? "")
      setDescripcion(reporte.descripcion)
      setAccionTomada(reporte.accion_tomada ?? "")
      setDamnificadoNombre(reporte.damnificado_nombre ?? "")
      setDamnificadoPuesto(reporte.damnificado_puesto ?? "")
      setDentroCD(
        reporte.dentro_cd === true
          ? "dentro"
          : reporte.dentro_cd === false
            ? "fuera"
            : ""
      )
      setTipoSif(sifSeleccionDeReporte(reporte) ?? "")
      setTipoAccidente(reporte.tipo_accidente ?? "")
      // En accidentes `quien_que` guarda la marca in itinere, no texto libre.
      setClaseAccidente(
        reporte.tipo === "accidente" ? claseAccidenteDe(reporte) : ""
      )
      setQuienQue(esInItinere(reporte) ? "" : (reporte.quien_que ?? ""))
      setFiles([])
    } else {
      resetFields()
    }
  }, [open, reporte])

  function resetFields() {
    setTipo("incidente")
    setFecha(todayISO())
    setHora("")
    setLugar("")
    setLocalidad("")
    setArea("")
    setDescripcion("")
    setAccionTomada("")
    setDamnificadoNombre("")
    setDamnificadoPuesto("")
    setDentroCD("")
    setTipoSif("")
    setTipoAccidente("")
    setQuienQue("")
    setClaseAccidente("")
    setFiles([])
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  function handleFilesPick(picked: FileList | null) {
    if (!picked) return
    const arr = Array.from(picked)
    const validos: File[] = []
    for (const f of arr) {
      if (f.size > MAX_FILE_BYTES) {
        toast.error(`"${f.name}" supera 25MB`)
        continue
      }
      validos.push(f)
    }
    setFiles((prev) => [...prev, ...validos])
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  function removeFile(idx: number) {
    setFiles((prev) => prev.filter((_, i) => i !== idx))
  }

  async function uploadFiles(reporteId: string) {
    if (files.length === 0) return []
    const supabase = createClient()
    const uploaded: {
      storage_path: string
      mime_type: string
      tamano_bytes: number
    }[] = []

    for (const file of files) {
      const safeName = sanitizeFileName(file.name || "archivo")
      const path = `${reporteId}/${crypto.randomUUID()}-${safeName}`
      const mime = file.type || "application/octet-stream"
      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(path, file, { contentType: mime, upsert: false })
      if (error) {
        // Rollback de lo ya subido
        if (uploaded.length > 0) {
          await supabase.storage
            .from(BUCKET)
            .remove(uploaded.map((u) => u.storage_path))
        }
        throw new Error(`"${file.name}": ${error.message}`)
      }
      uploaded.push({
        storage_path: path,
        mime_type: mime,
        tamano_bytes: file.size,
      })
    }
    return uploaded
  }

  function handleSubmit() {
    if (!fecha) {
      toast.error("Seleccioná la fecha")
      return
    }
    if (!descripcion.trim()) {
      toast.error("Completá la descripción")
      return
    }
    // El área es la que abre las pirámides por sector (Almacén / Distribución)
    // y el PI de comportamientos inseguros del Árbol del Sueño: sin ella el
    // reporte solo suma al total.
    if (!area) {
      toast.error("Seleccioná el área")
      return
    }
    if (tipo === "accidente") {
      if (!claseAccidente) {
        toast.error("Indicá si es accidente laboral o in itinere")
        return
      }
      if (!tipoSif) {
        toast.error("Tipo de SIF es obligatorio para accidentes")
        return
      }
      if (!tipoAccidente) {
        toast.error("Tipo de Accidente es obligatorio para accidentes")
        return
      }
    }

    const input = {
      tipo,
      fecha,
      hora: hora || null,
      descripcion,
      accion_tomada: accionTomada || null,
      lugar: lugar || null,
      localidad: (localidad || null) as ReporteSeguridadLocalidad | null,
      area: (area || null) as ReporteSeguridadArea | null,
      damnificado_nombre: esAccIncid ? damnificadoNombre || null : null,
      damnificado_puesto: esAccIncid
        ? ((damnificadoPuesto || null) as ReporteSeguridadPuesto | null)
        : null,
      dentro_cd: esAccIncid
        ? dentroCD === "dentro"
          ? true
          : dentroCD === "fuera"
            ? false
            : null
        : null,
      // "No es SIF" no existe en el enum de la base: viaja como sif=false.
      sif: tipoSif ? tipoSif !== REPORTE_SEGURIDAD_SIF_NO : null,
      tipo_sif:
        tipoSif && tipoSif !== REPORTE_SEGURIDAD_SIF_NO ? tipoSif : null,
      tipo_accidente: (tipoAccidente || null) as ReporteSeguridadTipoAccidente | null,
      quien_que: !esAccIncid
        ? quienQue || null
        : tipo === "accidente" && claseAccidente === "in_itinere"
          ? MARCA_IN_ITINERE
          : null,
    }

    startTransition(async () => {
      try {
        if (isEdit && reporte) {
          // Editar: primero actualizamos datos; si hay archivos nuevos, los
          // subimos al bucket bajo el id del reporte y los registramos.
          const res = await updateReporte(reporte.id, input)
          if ("error" in res) {
            toast.error(res.error)
            return
          }
          if (files.length > 0) {
            const uploaded = await uploadFiles(reporte.id)
            const supabase = createClient()
            if (uploaded.length > 0) {
              const rows = uploaded.map((a) => ({
                reporte_id: reporte.id,
                storage_path: a.storage_path,
                mime_type: a.mime_type,
                "tamaño_bytes": a.tamano_bytes,
              }))
              const { error } = await supabase
                .from("reporte_seguridad_adjuntos")
                .insert(rows)
              if (error) {
                await supabase.storage
                  .from(BUCKET)
                  .remove(uploaded.map((u) => u.storage_path))
                toast.error(`Error registrando adjuntos: ${error.message}`)
                return
              }
            }
          }
          toast.success("Reporte actualizado")
        } else {
          // Crear: primero el reporte, después subimos archivos bajo su id.
          const res = await createReporte(input)
          if ("error" in res) {
            toast.error(res.error)
            return
          }
          const reporteId = res.data.id
          if (files.length > 0) {
            const uploaded = await uploadFiles(reporteId)
            const supabase = createClient()
            const rows = uploaded.map((a) => ({
              reporte_id: reporteId,
              storage_path: a.storage_path,
              mime_type: a.mime_type,
              "tamaño_bytes": a.tamano_bytes,
            }))
            const { error } = await supabase
              .from("reporte_seguridad_adjuntos")
              .insert(rows)
            if (error) {
              await supabase.storage
                .from(BUCKET)
                .remove(uploaded.map((u) => u.storage_path))
              toast.error(`Error registrando adjuntos: ${error.message}`)
              return
            }
          }
          toast.success("Reporte creado")
        }

        resetFields()
        onOpenChange(false)
        router.refresh()
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Error al procesar el reporte"
        )
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? "Editar reporte de seguridad" : "Nuevo reporte de seguridad"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Tipo + Fecha + Hora */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-1">
              <Label>Tipo *</Label>
              <Select
                value={tipo}
                onValueChange={(v) => {
                  const nuevo = (v ?? "incidente") as ReporteSeguridadTipo
                  setTipo(nuevo)
                  // Los actos inseguros suman a la pirámide como SHO: se
                  // sugiere por defecto si todavía no se eligió un escalón.
                  if (nuevo === "acto_inseguro" && !tipoAccidente) {
                    setTipoAccidente("sho")
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIPOS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {REPORTE_SEGURIDAD_TIPO_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Fecha *</Label>
              <Input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
              />
            </div>
            <div>
              <Label>Hora</Label>
              <Input
                type="time"
                value={hora}
                onChange={(e) => setHora(e.target.value)}
              />
            </div>
          </div>

          {/* Accidente laboral vs in itinere (manual DPO) */}
          {tipo === "accidente" && (
            <div className="space-y-2">
              <Label>Clase de accidente *</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CLASES_ACCIDENTE.map((c) => {
                  const activo = claseAccidente === c
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={activo}
                      onClick={() => {
                        setClaseAccidente(c)
                        // In itinere = trayecto casa ↔ trabajo: siempre fuera del CD.
                        if (c === "in_itinere") setDentroCD("fuera")
                      }}
                      className={`rounded-md border p-3 text-left transition-colors ${
                        activo
                          ? c === "in_itinere"
                            ? "border-sky-500 bg-sky-50 ring-1 ring-sky-500 dark:bg-sky-950/40"
                            : "border-orange-500 bg-orange-50 ring-1 ring-orange-500 dark:bg-orange-950/40"
                          : "hover:bg-muted/50"
                      }`}
                    >
                      <span className="block text-sm font-medium">
                        {CLASE_ACCIDENTE_LABELS[c]}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {CLASE_ACCIDENTE_AYUDA[c]}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Lugar / Localidad / Área */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-1">
              <Label>Lugar</Label>
              <Input
                value={lugar}
                onChange={(e) => setLugar(e.target.value)}
                placeholder="Dirección o referencia"
              />
            </div>
            <div>
              <Label>Localidad</Label>
              <Select
                value={localidad}
                onValueChange={(v) =>
                  setLocalidad((v ?? "") as ReporteSeguridadLocalidad | "")
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Seleccionar" />
                </SelectTrigger>
                <SelectContent>
                  {LOCALIDADES.map((l) => (
                    <SelectItem key={l} value={l}>
                      {REPORTE_SEGURIDAD_LOCALIDAD_LABELS[l]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Área *</Label>
              <Select
                value={area}
                onValueChange={(v) =>
                  setArea((v ?? "") as ReporteSeguridadArea | "")
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Seleccionar" />
                </SelectTrigger>
                <SelectContent>
                  {AREAS.map((a) => (
                    <SelectItem key={a} value={a}>
                      {REPORTE_SEGURIDAD_AREA_LABELS[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Clasificación SIF / Accidente — disponible para todos los tipos */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>
                  Tipo de SIF{tipo === "accidente" ? " *" : ""}
                </Label>
                <Select
                  value={tipoSif}
                  onValueChange={(v) =>
                    setTipoSif((v ?? "") as ReporteSeguridadSifSeleccion | "")
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Seleccionar" />
                  </SelectTrigger>
                  <SelectContent>
                    {TIPOS_SIF.map((s) => (
                      <SelectItem key={s} value={s}>
                        {REPORTE_SEGURIDAD_SIF_SELECCION_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>
                  Tipo de Accidente{tipo === "accidente" ? " *" : ""}
                </Label>
                <Select
                  value={tipoAccidente}
                  onValueChange={(v) =>
                    setTipoAccidente(
                      (v ?? "") as ReporteSeguridadTipoAccidente | ""
                    )
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Seleccionar" />
                  </SelectTrigger>
                  <SelectContent>
                    {TIPOS_ACCIDENTE.map((a) => (
                      <SelectItem key={a} value={a}>
                        {REPORTE_SEGURIDAD_TIPO_ACCIDENTE_LABELS[a]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

          {/* Campos específicos */}
          {esAccIncid ? (
            <div className="space-y-3 rounded-md border bg-muted/20 p-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Datos del damnificado
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <Label>Nombre</Label>
                  <Input
                    value={damnificadoNombre}
                    onChange={(e) => setDamnificadoNombre(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Puesto</Label>
                  <Select
                    value={damnificadoPuesto}
                    onValueChange={(v) =>
                      setDamnificadoPuesto(
                        (v ?? "") as ReporteSeguridadPuesto | ""
                      )
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Seleccionar" />
                    </SelectTrigger>
                    <SelectContent>
                      {PUESTOS.map((p) => (
                        <SelectItem key={p} value={p}>
                          {REPORTE_SEGURIDAD_PUESTO_LABELS[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>¿Dentro del CD?</Label>
                  <Select
                    value={dentroCD}
                    onValueChange={(v) => setDentroCD((v ?? "") as DentroCD)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Seleccionar" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="dentro">Dentro del CD</SelectItem>
                      <SelectItem value="fuera">Fuera del CD</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          ) : (
            <div>
              <Label>A quién / qué ves *</Label>
              <Input
                value={quienQue}
                onChange={(e) => setQuienQue(e.target.value)}
                placeholder="Persona, patente, número de cliente, zona, etc."
              />
            </div>
          )}

          {/* Descripción */}
          <div>
            <Label>Descripción / ¿qué pasó? *</Label>
            <Textarea
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              rows={4}
              placeholder="Describí lo sucedido u observado"
            />
          </div>

          {/* Acción tomada */}
          <div>
            <Label>Acción tomada / para que no se repita</Label>
            <Textarea
              value={accionTomada}
              onChange={(e) => setAccionTomada(e.target.value)}
              rows={3}
              placeholder="Qué se hizo o qué se propone hacer"
            />
          </div>

          {/* Adjuntos */}
          <div className="space-y-2">
            <Label>
              {isEdit
                ? "Agregar adjuntos (imagen / audio / video, máx 25MB c/u)"
                : "Adjuntos (imagen / audio / video, máx 25MB c/u)"}
            </Label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={isPending}
              >
                <Paperclip className="mr-2 size-4" />
                Agregar archivos
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,audio/*,video/*"
                className="hidden"
                onChange={(e) => handleFilesPick(e.target.files)}
              />
              <span className="text-xs text-muted-foreground">
                {files.length} archivo{files.length === 1 ? "" : "s"} seleccionado
                {files.length === 1 ? "" : "s"}
              </span>
            </div>

            {files.length > 0 && (
              <ul className="space-y-1 rounded-md border bg-muted/30 p-2 text-sm">
                {files.map((f, idx) => (
                  <li
                    key={`${f.name}-${idx}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {formatBytes(f.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFile(idx)}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label="Quitar archivo"
                    >
                      <X className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={() => {
                resetFields()
                onOpenChange(false)
              }}
              disabled={isPending}
            >
              Cancelar
            </Button>
            <Button onClick={handleSubmit} disabled={isPending}>
              {isPending
                ? isEdit
                  ? "Guardando..."
                  : "Creando..."
                : isEdit
                  ? "Guardar cambios"
                  : "Crear reporte"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
