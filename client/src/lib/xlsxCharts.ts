// Native Excel charts for lib/xlsx.ts: they stay sharp, and can be edited or copied into a slide.

export interface ChartSeries {
  name: string
  /** Cells the numbers are in, e.g. 'Data'!$B$2:$B$8. The values are also stored, for viewers that don't calculate. */
  ref: string
  values: number[]
  color: string
  /** Colour of the number written on the bar; left out = no numbers. */
  label?: string
}

export interface Chart {
  kind: 'columns' | 'bars' | 'line' | 'doughnut'
  /** Bars on top of each other instead of side by side. */
  stacked?: boolean
  /** Read aloud by screen readers. */
  title: string
  categories: { ref: string; values: string[] }
  series: ChartSeries[]
  /** Doughnut only: one colour per slice. */
  colors?: string[]
  /** Top left and bottom right cell, counted from 0. The bottom right one is not covered. */
  from: [col: number, row: number]
  to: [col: number, row: number]
}

const INK = '33251D'
const MUTED = '76665B'
const LINE = 'EFE3D9'

export const esc = (s: string) =>
  s
    // Characters XML 1.0 does not allow.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const hex = (c: string) => c.replace('#', '').toUpperCase()
const fill = (c: string) => `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>`
/** Without this, Excel draws Tamil in charts with its letters pulled apart. */
const INDIC_FONT = '<a:cs typeface="Nirmala UI"/>'
const text = (color: string, bold = false, size = 1000) =>
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}">${fill(color)}${INDIC_FONT}</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`
const NO_LINE = '<a:ln><a:noFill/></a:ln>'

const strings = (values: string[]) => `<c:strCache><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache>`
const numbers = (values: number[]) =>
  `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache>`

/** The longest bar: all its parts together when they are stacked. */
const longest = (chart: Chart) => Math.max(0, ...chart.categories.values.map((_, n) => chart.series.reduce((a, s) => (chart.stacked ? a + s.values[n]! : Math.max(a, s.values[n]!)), 0)))

/** Numbers on the bars. A zero is left blank, and so is a part too thin to hold its number. */
const labels = (chart: Chart, { label, values }: ChartSeries) => {
  if (!label) return ''
  const min = chart.stacked ? longest(chart) * 0.045 : 0
  const thin = values.map((v, n) => (v < min ? `<c:dLbl><c:idx val="${n}"/><c:delete val="1"/></c:dLbl>` : '')).join('')
  return (
    `<c:dLbls>${thin}<c:numFmt formatCode="#,##0;;;" sourceLinked="0"/><c:spPr><a:noFill/>${NO_LINE}</c:spPr>${text(label, true)}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`
  )
}

function seriesXml(chart: Chart, s: ChartSeries, i: number) {
  const { kind, categories, colors } = chart
  const look =
    kind === 'line'
      ? `<c:spPr><a:ln w="28575" cap="rnd">${fill(s.color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>`
      : kind === 'doughnut'
        ? ''
        : `<c:spPr>${fill(s.color)}${chart.stacked ? `<a:ln w="9525">${fill('FFFFFF')}</a:ln>` : NO_LINE}</c:spPr><c:invertIfNegative val="0"/>`
  const slices = (colors ?? []).map((c, n) => `<c:dPt><c:idx val="${n}"/><c:bubble3D val="0"/><c:spPr>${fill(c)}<a:ln w="19050">${fill('FFFFFF')}</a:ln></c:spPr></c:dPt>`).join('')
  return (
    `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${esc(s.name)}</c:v></c:tx>${look}${slices}${labels(chart, s)}` +
    `<c:cat><c:strRef><c:f>${esc(categories.ref)}</c:f>${strings(categories.values)}</c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>${esc(s.ref)}</c:f>${numbers(s.values)}</c:numRef></c:val>${kind === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`
  )
}

function plotXml(chart: Chart) {
  const series = chart.series.map((s, i) => seriesXml(chart, s, i)).join('')
  if (chart.kind === 'doughnut') return `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="58"/></c:doughnutChart>`
  const ids = '<c:axId val="1001"/><c:axId val="1002"/>'
  const bars = chart.kind === 'bars'
  const rows = chart.categories.values.length
  const body =
    chart.kind === 'line'
      ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${ids}</c:lineChart>`
      : `<c:barChart><c:barDir val="${bars ? 'bar' : 'col'}"/><c:grouping val="${chart.stacked ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${series}` +
        `<c:gapWidth val="${rows > 4 ? 50 : rows > 2 ? 100 : 300}"/>${chart.stacked ? '<c:overlap val="100"/>' : ''}${ids}</c:barChart>`
  return (
    body +
    // Side bars: the first row at the top, as in a list.
    `<c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="${bars ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${bars ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="9525">${fill(LINE)}</a:ln></c:spPr>${text(INK)}<c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx>` +
    `<c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="${bars ? 1 : 0}"/><c:axPos val="${bars ? 'b' : 'l'}"/>${bars ? '' : `<c:majorGridlines><c:spPr><a:ln w="6350">${fill(LINE)}</a:ln></c:spPr></c:majorGridlines>`}` +
    `<c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr>${NO_LINE}</c:spPr>${text(MUTED, false, 900)}<c:crossAx val="1001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>` +
    // Requests are whole numbers, so a quiet week must not get steps of 0.2.
    `${longest(chart) <= 5 ? '<c:majorUnit val="1"/>' : ''}</c:valAx>`
  )
}

export function chartXml(chart: Chart): string {
  const legend = chart.kind === 'doughnut' || chart.series.length > 1
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plotXml(chart)}<c:spPr><a:noFill/>${NO_LINE}</c:spPr></c:plotArea>` +
    (legend ? `<c:legend><c:legendPos val="${chart.kind === 'doughnut' ? 'r' : 't'}"/><c:overlay val="0"/>${text(INK, false, chart.kind === 'doughnut' ? 1100 : 1000)}</c:legend>` : '') +
    // The numbers are on a hidden sheet, and must show all the same.
    `<c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr>${fill('FFFFFF')}${NO_LINE}</c:spPr></c:chartSpace>`
  )
}

/** Where each chart sits on its sheet. Chart n is relationship rIdn. */
export function drawingXml(charts: Chart[]): string {
  const at = ([col, row]: [number, number]) => `<xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff>`
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    charts
      .map(
        (c, i) =>
          `<xdr:twoCellAnchor><xdr:from>${at(c.from)}</xdr:from><xdr:to>${at(c.to)}</xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}" descr="${esc(c.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
          '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
          `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${i + 1}"/>` +
          '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>',
      )
      .join('') +
    '</xdr:wsDr>'
  )
}
