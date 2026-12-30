/** PDF «De dónde sale» de un paquete de la formulación. Sólo dibujo. */
import PDFDocument from "pdfkit"
import type { FormulacionData, PaqueteFormulacion } from "@/actions/presupuesto-formulacion"
import {
  COLOR_BORDER, COLOR_MUTED, COLOR_TEXT,
  drawFooters, drawHeader, drawKPIs, drawSectionTitle, drawTable, ensureSpace,
  type Col, type Doc,
} from "@/app/api/rechazos/_pdf-helpers"
import {
  ORIGENES, PLANTAS, PRODUCTOS, PRODUCTO_LABELS, REAL_2026, SUPUESTOS_DEFAULT,
  calcularAcarreo, enMinuscula, coincideConPresupuesto,
} from "./acarreo-calculos"
import {
  AREA_LABELS, ESTADO_LABELS, MESES_CORTOS, importesLinea, sumar,
} from "./formulacion"
import type { CambioHistorial } from "./historial"

const n0 = (v: number) => Math.round(v).toLocaleString("es-AR")
const n2 = (v: number) => v.toLocaleString("es-AR", { maximumFractionDigits: 2 })
const pesos = (v: number) => `$ ${n0(v)}`
const millones = (v: number) =>
  `$ ${(v / 1e6).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M`
const enM = (v: number) =>
  (v / 1e6).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires",
  })

type Historial = { data: CambioHistorial[] } | { error: string }

export function renderDeDondeSalePdf(
  data: FormulacionData,
  paquete: PaqueteFormulacion,
  historial: Historial,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      layout: "landscape",
      margin: 36,
      bufferPages: true,
      info: {
        Title: `Presupuesto ${data.anio} ${AREA_LABELS[paquete.area]}: de dónde sale`,
        Author: "Mercosur Distribuciones",
      },
    })
    const chunks: Buffer[] = []
    doc.on("data", (c: Buffer) => chunks.push(c))
    doc.on("end", () => resolve(Buffer.concat(chunks)))
    doc.on("error", reject)
    try {
      dibujar(doc, data, paquete, historial)
      drawFooters(doc)
      doc.end()
    } catch (err) {
      reject(err)
    }
  })
}

/** Título que no queda solo al pie: pide lugar para algo más que él. */
function titulo(doc: Doc, texto: string) {
  ensureSpace(doc, 95)
  drawSectionTitle(doc, texto)
}

function parrafo(doc: Doc, texto: string, o: { size?: number; bold?: boolean; color?: string } = {}) {
  const x = doc.page.margins.left
  const width = doc.page.width - x * 2
  doc.font(o.bold ? "Helvetica-Bold" : "Helvetica").fontSize(o.size ?? 8.5)
  const alto = doc.heightOfString(texto, { width })
  ensureSpace(doc, alto)
  const y = doc.y
  doc.fillColor(o.color ?? COLOR_MUTED).text(texto, x, y, { width })
  doc.x = x
  doc.y = y + alto + 6
}

/** Tabla con celdas que pueden ocupar varios renglones (justificaciones). */
function tablaTexto(doc: Doc, encabezados: string[], anchos: number[], filas: string[][]) {
  const x0 = doc.page.margins.left
  const usable = doc.page.width - x0 * 2
  const total = sumar(anchos)
  const w = anchos.map((a) => (a / total) * usable)
  const pad = 4
  const fila = (celdas: string[], bold: boolean) => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8)
    const alto = Math.max(...celdas.map((t, i) => doc.heightOfString(t, { width: w[i] - pad * 2 }))) + pad * 2
    ensureSpace(doc, alto)
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8)
    const y = doc.y
    let x = x0
    celdas.forEach((t, i) => {
      doc.fillColor(bold ? COLOR_MUTED : COLOR_TEXT).text(t, x + pad, y + pad, { width: w[i] - pad * 2 })
      x += w[i]
    })
    doc.lineWidth(0.4).strokeColor(COLOR_BORDER).moveTo(x0, y + alto).lineTo(x0 + usable, y + alto).stroke()
    doc.x = x0
    doc.y = y + alto
  }
  fila(encabezados, true)
  for (const f of filas) fila(f, false)
  doc.y += 10
}

interface FilaMes { nombre: string; meses: number[] }

function tablaMeses(doc: Doc, primera: string, filas: FilaMes[], formato: (v: number) => string) {
  const cols: Col<FilaMes>[] = [
    { header: primera, width: 150, get: (f) => f.nombre },
    ...MESES_CORTOS.map((m, i): Col<FilaMes> => ({
      header: m, width: 45, align: "right", get: (f) => formato(f.meses[i]),
    })),
    { header: "Total", width: 60, align: "right", get: (f) => formato(sumar(f.meses)) },
  ]
  drawTable(doc, filas, cols)
}

function dibujar(doc: Doc, data: FormulacionData, pq: PaqueteFormulacion, historial: Historial) {
  const { anio } = data
  const lineas = data.lineas.filter((l) => l.paquete_id === pq.id)
  const gastos = lineas.filter((l) => l.tipo === "gasto")
  const volumen = lineas.filter((l) => l.tipo === "volumen")

  drawHeader(doc, `Presupuesto ${anio}: ${AREA_LABELS[pq.area]}`, "De dónde sale cada número")
  drawKPIs(doc, [
    { label: `Gasto ${anio}`, value: millones(sumar(gastos.map((l) => sumar(importesLinea(l))))), sub: "cargado en el presupuesto" },
    { label: "Líneas", value: String(lineas.length), sub: `${lineas.filter((l) => !l.justificacion).length} sin justificación` },
    { label: "Dueño", value: pq.responsable_nombre ?? "Sin asignar", sub: "del paquete" },
    { label: "Estado", value: ESTADO_LABELS[pq.estado], sub: pq.revisado_at ? `revisado el ${fechaHora(pq.revisado_at)}` : "sin revisar" },
  ])

  if (pq.area === "acarreo") dibujarAcarreo(doc, data, lineas)

  if (volumen.length > 0) {
    titulo(doc, `Volumen ${anio} (HL)`)
    tablaMeses(doc, "Categoría", volumen.map((l) => ({ nombre: l.detalle ?? "Sin detalle", meses: l.q })), n0)
  }

  titulo(doc, `Líneas cargadas (${lineas.length})`)
  if (lineas.length === 0) parrafo(doc, "Sin líneas cargadas.")
  else {
    tablaTexto(
      doc,
      ["Rubro y detalle", "Driver", `Total ${anio}`, "De dónde sale", "Última carga"],
      [27, 11, 14, 34, 14],
      lineas.map((l) => [
        `${l.rubro}\n${l.detalle ?? "Sin detalle"}`,
        l.driver ?? "—",
        l.tipo === "volumen" ? `${n0(sumar(l.q))} HL` : pesos(sumar(importesLinea(l))),
        l.justificacion ?? "Sin justificación",
        `${fechaHora(l.updated_at)}\n${l.updated_by_nombre ?? "—"}`,
      ]),
    )
  }

  titulo(doc, "Historial de cambios")
  if ("error" in historial) parrafo(doc, historial.error)
  else if (historial.data.length === 0) parrafo(doc, "Todavía no hay cambios registrados.")
  else {
    tablaTexto(
      doc,
      ["Fecha", "Quién", "Qué", "Detalle"],
      [13, 15, 30, 42],
      historial.data.map((h) => [fechaHora(h.fecha), h.usuario ?? "Sin usuario", h.titulo, h.cambios.join("\n").replaceAll("→", "a")]),
    )
  }
}

function dibujarAcarreo(doc: Doc, data: FormulacionData, lineas: FormulacionData["lineas"]) {
  const s = data.acarreo.supuestos
  const c = calcularAcarreo(data.lineas.filter((l) => l.tipo === "volumen"), s)
  const origen = (valor: number, base: number, texto: string) =>
    valor === base ? texto : `Modificado a mano. Valor original ${n2(base)}: ${texto}`

  titulo(doc, "Resultado del cálculo")
  parrafo(
    doc,
    `${n0(sumar(c.totalViajes))} viajes (${n0(sumar(c.retornable))} de retornable y ${n0(sumar(c.noRetornable))} de no retornable). ` +
      `RDF ${millones(sumar(c.rdf))}, flete ${millones(sumar(c.flete))}, saldo ${millones(sumar(c.saldo))}.`,
    { size: 10, color: COLOR_TEXT },
  )
  if (!coincideConPresupuesto(c, lineas)) {
    parrafo(doc, "El presupuesto cargado todavía no coincide con este cálculo.", { bold: true, color: "#92400e" })
  }
  if (sumar(s.aumentoRdf) === 0 || sumar(s.aumentoFlete) === 0) {
    parrafo(doc, `Falta cargar los aumentos ${data.anio} de RDF o de flete: están en 0 %.`, { bold: true, color: "#92400e" })
  }

  titulo(doc, "1. Supuestos")
  tablaTexto(doc, ["Supuesto", "Valor", "Origen"], [24, 16, 60], [
    ["Cerveza retornable", `${n2(s.pctRetornable)} % de los HL`, origen(s.pctRetornable, SUPUESTOS_DEFAULT.pctRetornable, ORIGENES.pctRetornable)],
    ...PRODUCTOS.map((p) => [
      `Equipo de ${enMinuscula(p)}`,
      `${n2(s.hlEquipo[p])} HL por viaje`,
      origen(s.hlEquipo[p], SUPUESTOS_DEFAULT.hlEquipo[p], ORIGENES[p]),
    ]),
    ...PLANTAS.flatMap((p) =>
      p.producto === "ung"
        ? [[`UNG a ${p.nombre}`, `${n2(s.repartoUng[p.id])} % de los viajes`, origen(s.repartoUng[p.id], SUPUESTOS_DEFAULT.repartoUng[p.id], ORIGENES.repartoUng)]]
        : [],
    ),
  ])
  tablaTexto(
    doc,
    ["Planta", "Qué se retira", "Paletas por viaje", "RDF por paleta", "RDF por viaje", "Flete por viaje"],
    [20, 20, 15, 15, 15, 15],
    PLANTAS.map((p) => {
      const t = s.tarifas[p.id]
      return [p.nombre, PRODUCTO_LABELS[p.producto], n2(t.paletas), pesos(t.rdfPaleta), pesos(t.paletas * t.rdfPaleta), pesos(t.flete)]
    }),
  )
  parrafo(doc, `Valores antes de aumentos. ${ORIGENES.tarifas}`)
  tablaMeses(doc, "Aumento %", [
    { nombre: "RDF", meses: s.aumentoRdf },
    { nombre: "Flete", meses: s.aumentoFlete },
  ], n2)

  titulo(doc, "2. HL por producto")
  tablaMeses(doc, "HL", PRODUCTOS.map((p) => ({ nombre: PRODUCTO_LABELS[p], meses: c.hl[p] })), n0)
  parrafo(doc, `Volumen que cargó Ventas. No generan viajes propios ${n0(sumar(c.hlSinViajes))} HL de vinos, adyacencias y marketplace.`)

  titulo(doc, "3. Viajes por planta")
  parrafo(
    doc,
    `HL del mes ÷ HL por equipo. Ejemplo, retornable de enero: ${n0(c.hl.retornable[0])} ÷ ${n2(s.hlEquipo.retornable)} = ${c.retornable[0]} viajes a Zárate.`,
  )
  tablaMeses(doc, "Planta", [
    ...c.plantas.map((p) => ({ nombre: `${p.nombre} (${PRODUCTO_LABELS[p.producto].replace("Cerveza ", "")})`, meses: p.viajes })),
    { nombre: "Total retornable", meses: c.retornable },
    { nombre: "Total no retornable", meses: c.noRetornable },
    { nombre: "Total", meses: c.totalViajes },
  ], n0)

  const z = c.plantas[0]
  titulo(doc, "4. RDF que reconoce Quilmes (millones de $)")
  parrafo(doc, `Viajes × paletas × tarifa por paleta. Ejemplo, ${z.nombre} en enero: ${z.viajes[0]} × ${pesos(z.rdfViaje[0])} = ${pesos(z.rdf[0])}.`)
  tablaMeses(doc, "Planta", [
    ...c.plantas.map((p) => ({ nombre: p.nombre, meses: p.rdf })),
    { nombre: "Total RDF", meses: c.rdf },
  ], enM)

  titulo(doc, "5. Flete que se paga (millones de $)")
  parrafo(doc, `Viajes × tarifa del viaje. Ejemplo, ${z.nombre} en enero: ${z.viajes[0]} × ${pesos(z.fleteViaje[0])} = ${pesos(z.flete[0])}.`)
  tablaMeses(doc, "Planta", [
    ...c.plantas.map((p) => ({ nombre: p.nombre, meses: p.flete })),
    { nombre: "Total flete", meses: c.flete },
    { nombre: "Saldo (RDF - flete)", meses: c.saldo },
  ], enM)

  titulo(doc, "6. Control contra el real 2026 (enero a noviembre)")
  tablaTexto(doc, ["", "Real 2026", `Cálculo ${data.anio}`], [40, 30, 30], [
    ...PRODUCTOS.map((p) => [`Viajes, ${enMinuscula(p)}`, n0(REAL_2026.viajes[p]), n0(sumar(c.viajes[p].slice(0, 11)))]),
    ["Viajes, otras plantas", n0(REAL_2026.otros), "0"],
    ["RDF", millones(REAL_2026.rdf), millones(sumar(c.rdf.slice(0, 11)))],
    ["Flete", millones(REAL_2026.flete), millones(sumar(c.flete.slice(0, 11)))],
  ])
  parrafo(doc, "Real de la base de Acarreo, a los precios de cada mes de 2026. No coincide exactamente con el EERR.")
}
