/**
 * PDF de las alertas de pedidos de una fecha, el que se baja de la pantalla.
 * Sólo dibujo. Va en vertical porque se reparte por WhatsApp y se lee en el celular.
 *
 * Lleva las alertas vigentes; lo que ya no figura se cuenta al pie.
 */
import PDFDocument from "pdfkit"
import {
  COLOR_ACCENT, COLOR_BORDER, COLOR_HEADER_BG, COLOR_MUTED, COLOR_TEXT,
  drawFooters, drawHeader, drawKPIs, drawSectionTitle, ensureSpace,
  formatFechaCorta, formatFechaLarga, formatInt, type Doc,
} from "@/app/api/rechazos/_pdf-helpers"
import { cantidad, hora, LEYENDA_ORIGEN, num, nroPedido } from "./formato"
import type { AlertaAtipico, AlertaDuplicado, AlertasFecha, FotoDia } from "./leer"
import {
  EXCESO_MIN_BULTOS, TOLERANCIA_DUPLICADO, VECES_PROMEDIO, VENTANA_PROMEDIO_DIAS,
} from "./reglas"

const COLOR_VENTAS = "#92400e"

export const nombrePdf = (fecha: string) => `alertas-pedidos-${fecha}.pdf`

export async function renderAlertasPdf(
  fecha: string,
  datos: AlertasFecha & { foto: FotoDia },
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 36,
      bufferPages: true,
      info: { Title: `Alertas de pedidos ${fecha}`, Author: "Mercosur Distribuciones" },
    })
    const chunks: Buffer[] = []
    doc.on("data", (c: Buffer) => chunks.push(c))
    doc.on("end", () => resolve(Buffer.concat(chunks)))
    doc.on("error", reject)
    try {
      dibujar(doc, fecha, datos)
      drawFooters(doc)
      doc.end()
    } catch (err) {
      reject(err)
    }
  })
}

function dibujar(doc: Doc, fecha: string, { foto, ...d }: AlertasFecha & { foto: FotoDia }) {
  const duplicados = d.duplicados.filter((a) => a.vigente)
  const atipicos = d.atipicos.filter((a) => a.vigente)
  const retiradas = d.duplicados.length + d.atipicos.length - duplicados.length - atipicos.length

  drawHeader(
    doc, "Alertas de pedidos", `Entrega ${formatFechaCorta(fecha)}`,
    foto.leido_en ? `Pedidos leídos de Chess el ${hora(foto.leido_en)}` : "",
  )
  parrafo(doc, formatFechaLarga(fecha), { size: 12, bold: true, color: COLOR_TEXT })
  drawKPIs(doc, [
    { label: "Duplicados", value: formatInt(duplicados.length), sub: "clientes", color: COLOR_ACCENT },
    { label: "Cantidad atípica", value: formatInt(atipicos.length), sub: "clientes", color: COLOR_VENTAS },
    { label: "Pedidos del día", value: formatInt(foto.pedidos), sub: `${formatInt(foto.clientes)} clientes` },
  ])

  drawSectionTitle(doc, `Posibles duplicados (${duplicados.length})`)
  parrafo(doc,
    `Dos o más pedidos para el mismo día que repiten algún artículo en cantidad similar (hasta ${TOLERANCIA_DUPLICADO * 100} % de diferencia). ` +
    `Se muestra sólo lo repetido, con los bultos de cada pedido. ${LEYENDA_ORIGEN}.`)
  if (duplicados.length === 0) parrafo(doc, "Sin pedidos duplicados.", { size: 10, color: COLOR_TEXT })
  for (const a of duplicados) bloque(doc, a, renglonesDuplicado(a))

  doc.y += 12
  drawSectionTitle(doc, `Cantidad atípica (${atipicos.length})`)
  parrafo(doc,
    `Piden ${VECES_PROMEDIO} veces o más su promedio de ${VENTANA_PROMEDIO_DIAS} días, con al menos ${EXCESO_MIN_BULTOS} bultos de más; o Ventas marcó algún artículo.`)
  if (atipicos.length === 0) parrafo(doc, "Sin cantidades atípicas.", { size: 10, color: COLOR_TEXT })
  for (const a of atipicos) bloque(doc, a, renglonesAtipico(a))

  if (retiradas > 0) {
    doc.y += 8
    parrafo(doc,
      retiradas === 1
        ? "1 alerta de lecturas anteriores ya no figura y no se incluye."
        : `${retiradas} alertas de lecturas anteriores ya no figuran y no se incluyen.`)
  }
}

interface Renglon {
  texto: string
  size: number
  bold?: boolean
  color: string
  /** Espacio antes del renglón. */
  aire?: number
}

function renglonesDuplicado(a: AlertaDuplicado): Renglon[] {
  return a.detalle.repetidos.flatMap((art, i) => {
    const en = a.detalle.pedidos
      .map((p) => ({ p, lineas: p.lineas.filter((l) => l.id_articulo === art) }))
      .filter((x) => x.lineas.length > 0)
    return [
      { texto: en[0]?.lineas[0].articulo ?? `Artículo ${art}`, size: 9.5, color: COLOR_TEXT, aire: i > 0 ? 4 : 0 },
      {
        texto: en.map((x) => `${nroPedido(x.p)}: ${cantidad(x.lineas)}`).join("   ·   "),
        size: 9, bold: true, color: COLOR_ACCENT,
      },
    ]
  })
}

function renglonesAtipico(a: AlertaAtipico): Renglon[] {
  const { historia: h, bultos_chess, supera_promedio, lineas_ventas, pedidos } = a.detalle
  const lineas = pedidos.flatMap((p) => p.lineas)
  const out: Renglon[] = [{
    texto: `Pide ${num(bultos_chess)} bultos` +
      (supera_promedio && h ? `: ${num(bultos_chess / h.promedio)} veces su promedio` : ""),
    size: 9.5, bold: true, color: supera_promedio ? COLOR_ACCENT : COLOR_TEXT,
  }, {
    texto: h ? `Promedio ${num(h.promedio)} · Máximo ${num(h.maximo)}` : "Sin compras suficientes para comparar",
    size: 9, color: COLOR_MUTED,
  }]
  for (const art of lineas_ventas) {
    const ls = lineas.filter((l) => l.id_articulo === art)
    out.push({
      texto: `Marcado por Ventas: ${ls[0]?.articulo ?? `artículo ${art}`}, ${cantidad(ls)}`,
      size: 9, color: COLOR_VENTAS, aire: 2,
    })
  }
  return out
}

function fuente(doc: Doc, r: Pick<Renglon, "size" | "bold">) {
  return doc.font(r.bold ? "Helvetica-Bold" : "Helvetica").fontSize(r.size)
}

function parrafo(doc: Doc, texto: string, o: Partial<Renglon> = {}) {
  const r = { size: 8, color: COLOR_MUTED, ...o }
  const x = doc.page.margins.left
  const width = doc.page.width - x * 2
  const alto = fuente(doc, r).heightOfString(texto, { width })
  ensureSpace(doc, alto)
  const y = doc.y
  fuente(doc, r).fillColor(r.color).text(texto, x, y, { width })
  doc.y = y + alto + 6
}

const alto = (doc: Doc, rs: Renglon[], width: number) =>
  rs.reduce((t, r) => t + (r.aire ?? 0) + fuente(doc, r).heightOfString(r.texto, { width }), 0)

function columna(doc: Doc, rs: Renglon[], x: number, y0: number, width: number) {
  let y = y0
  for (const r of rs) {
    y += r.aire ?? 0
    const h = fuente(doc, r).heightOfString(r.texto, { width })
    doc.fillColor(r.color).text(r.texto, x, y, { width })
    y += h
  }
}

/**
 * Un cliente: a la izquierda quién es, a la derecha la alerta. Se mide antes de dibujar
 * para no partirlo entre hojas; si no entra en una hoja entera, sigue en la próxima
 * repitiendo el cliente.
 */
function bloque(doc: Doc, a: AlertaDuplicado | AlertaAtipico, derecha: Renglon[]) {
  const x = doc.page.margins.left
  const usable = doc.page.width - x * 2
  const pad = 7
  const wIzq = usable * 0.36 - pad * 2
  const xDer = x + usable * 0.36 + pad
  const wDer = usable * 0.64 - pad * 2
  const izquierda: Renglon[] = [
    { texto: a.cliente ?? "Cliente", size: 10, bold: true, color: COLOR_TEXT },
    { texto: `#${a.id_cliente}${a.vendedor ? ` · ${a.vendedor}` : ""}`, size: 8.5, color: COLOR_MUTED, aire: 1 },
  ]

  const maximo = doc.page.height - doc.page.margins.top - doc.page.margins.bottom - 30 - pad * 2
  const partes: Renglon[][] = [[]]
  for (const r of derecha) {
    const actual = partes[partes.length - 1]
    if (actual.length > 0 && alto(doc, [...actual, r], wDer) > maximo) partes.push([r])
    else actual.push(r)
  }

  for (const parte of partes) {
    const h = Math.max(alto(doc, izquierda, wIzq), alto(doc, parte, wDer)) + pad * 2
    ensureSpace(doc, h)
    const y = doc.y
    doc.save()
    doc.rect(x, y, usable * 0.36, h).fill(COLOR_HEADER_BG)
    doc.lineWidth(0.5).strokeColor(COLOR_BORDER).rect(x, y, usable, h).stroke()
    doc.restore()
    columna(doc, izquierda, x + pad, y + pad, wIzq)
    columna(doc, parte, xDer, y + pad, wDer)
    doc.x = x
    doc.y = y + h
  }
}
