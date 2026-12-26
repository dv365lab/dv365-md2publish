import { rasterizeSvgImage } from './articleClipboardImages'
import { diagramKey, extractDiagramSources, extractImageReferences } from './markdown'
import type { ImageSourceMap } from './renderers'

// Articles written by local tools reference pictures by their place on this
// computer, e.g. C:/Users/me/notes/figure.svg or file:///home/me/figure.png.
const localImagePath = /^(?:file:\/\/|[a-z]:[\\/]|\/(?!\/))/i

export const isLocalImagePath = (reference: string) => localImagePath.test(reference)

export const LOCAL_IMAGE_ENDPOINT = '/__md2publish/local-image'

const dataUrlOf = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

/** Reads a picture from this computer through the md2publish local server. */
export async function loadLocalImage(reference: string) {
  const response = await fetch(`${LOCAL_IMAGE_ENDPOINT}?path=${encodeURIComponent(reference)}`)
  const blob = await response.blob()
  // A static deployment answers unknown paths with its HTML page.
  if (!response.ok || !blob.type.startsWith('image/')) throw new Error(`无法读取本地配图：${reference}`)
  return dataUrlOf(blob)
}

/** Names of the bar and line series of an xychart, in the order they are drawn. */
export function chartSeriesNames(code: string) {
  if (!/^[ \t]*xychart(?:-beta)?\b/im.test(code)) return []
  const count: Record<string, number> = {}
  return Array.from(code.matchAll(/^[ \t]*(bar|line)\b[ \t]*(?:"([^"\n]*)"|([^\s["][^[\n]*?))?[ \t]*\[/gim), (match) => {
    const kind = match[1].toLowerCase()
    count[kind] = (count[kind] ?? 0) + 1
    // Unnamed series get the names Markdown viewers show for them.
    return (match[2] ?? match[3])?.trim() || `${kind === 'bar' ? 'Bar' : 'Line'} ${count[kind]}`
  })
}

/** Mermaid draws each bar series at full width, one over another. Place them side by side. */
export function groupChartBars(chart: Element, horizontal: boolean) {
  const plots = chart.querySelectorAll('g.plot > g[class^="bar-plot-"]')
  const [start, size] = horizontal ? ['y', 'height'] : ['x', 'width']
  plots.forEach((plot, index) => {
    for (const bar of plot.querySelectorAll('rect')) {
      const band = Number(bar.getAttribute(size)) / plots.length
      bar.setAttribute(size, String(band))
      bar.setAttribute(start, String(Number(bar.getAttribute(start)) + index * band))
    }
  })
}

function svgElement(name: string, attributes: Record<string, string | number>) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value))
  return element
}

// Two or more series are told apart by a legend between the title and the plot.
function addChartLegend(root: SVGSVGElement, names: string[]) {
  const main = root.querySelector('g.main')
  if (!main || names.length < 2) return
  const legend = svgElement('g', { 'font-size': 14, fill: '#333' })
  main.append(legend)
  let width = 0
  for (const plot of root.querySelectorAll('g.plot > g')) {
    const series = /^(bar|line)-plot-(\d+)$/.exec(plot.getAttribute('class') ?? '')
    const name = series && names[Number(series[2])]
    if (!name) continue
    const bar = series[1] === 'bar'
    const color = bar ? plot.querySelector('rect')?.getAttribute('fill') : plot.querySelector('path')?.getAttribute('stroke')
    const label = svgElement('text', { x: width + 20, y: 7, 'dominant-baseline': 'central' }) as SVGTextElement
    label.textContent = name
    legend.append(svgElement('rect', {
      x: width, y: bar ? 0 : 5.5, width: 14, height: bar ? 14 : 3, rx: bar ? 2 : 0, fill: color ?? '#333',
    }), label)
    width += 20 + label.getComputedTextLength() + 24
  }
  const title = main.querySelector<SVGGElement>(':scope > g.chart-title')?.getBBox()
  legend.setAttribute('transform', `translate(${(root.viewBox.baseVal.width - width + 24) / 2} ${title ? title.y + title.height + 8 : 4})`)
  const chart = svgElement('g', { transform: 'translate(0 24)' })
  for (const part of Array.from(main.children)) {
    if (part !== legend && !part.matches('rect.background, g.chart-title')) chart.append(part)
  }
  main.append(chart)
}

let diagramCount = 0

/** Draws one Mermaid diagram as a PNG, the picture format every editor accepts. */
export async function renderDiagramImage(code: string) {
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'default',
    // Labels drawn as SVG text survive conversion to a picture.
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    // The default palette starts with a tint that is hard to see on white.
    themeVariables: { xyChart: { plotColorPalette: '#3b82f6,#f59e0b,#10b981,#8b5cf6,#ef4444,#06b6d4,#84cc16,#ec4899' } },
    xyChart: { showLegend: false },
    suppressErrorRendering: true,
    fontFamily: "'PingFang SC','Microsoft YaHei',sans-serif",
  })
  const { svg } = await mermaid.render(`md2publish-diagram-${++diagramCount}`, code)
  const holder = document.createElement('div')
  holder.setAttribute('aria-hidden', 'true')
  holder.style.cssText = 'position:fixed;left:-99999px;top:0;pointer-events:none;'
  holder.innerHTML = svg
  document.body.append(holder)
  try {
    const root = holder.querySelector('svg')
    if (!root) throw new Error('图示生成失败。')
    groupChartBars(root, /^[ \t]*xychart(?:-beta)?[ \t]+horizontal\b/im.test(code))
    addChartLegend(root, chartSeriesNames(code))
    // Mermaid sizes its drawing to the page and lets long labels overflow. A
    // picture needs its own size and has to contain everything that is drawn.
    const view = root.viewBox.baseVal
    const drawn = root.getBBox()
    const left = Math.min(view.x, drawn.x - 8)
    const top = Math.min(view.y, drawn.y - 8)
    const width = Math.max(view.x + view.width, drawn.x + drawn.width + 8) - left
    const height = Math.max(view.y + view.height, drawn.y + drawn.height + 8) - top
    if (!(width > 0 && height > 0)) throw new Error('图示生成失败。')
    root.setAttribute('viewBox', `${left} ${top} ${width} ${height}`)
    root.setAttribute('width', String(width))
    root.setAttribute('height', String(height))
    // An opaque background stays legible in a dark reading theme.
    root.setAttribute('style', 'background:#ffffff;')
    return await rasterizeSvgImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root)))
  } finally {
    holder.remove()
  }
}

export type PendingAssets = { images: string[]; diagrams: Map<string, string> }
export type ArticleAssets = { sources: Record<string, string>; failed: string[]; images: number; diagrams: number }

/**
 * Lists what an article still needs before it can be pasted and published
 * as is: pictures stored on this computer and diagrams written as Mermaid.
 * `skip` holds keys that already failed, so one broken asset is not retried
 * on every keystroke.
 */
export function findArticleAssets(markdown: string, known: ImageSourceMap, skip: ReadonlySet<string>): PendingAssets | null {
  const wanted = (key: string) => !known[key] && !skip.has(key)
  const images = [...new Set(extractImageReferences(markdown).filter(isLocalImagePath).filter(wanted))]
  const diagrams = new Map(extractDiagramSources(markdown).map((code) => [diagramKey(code), code]))
  for (const key of diagrams.keys()) if (!wanted(key)) diagrams.delete(key)
  return images.length || diagrams.size ? { images, diagrams } : null
}

export async function loadArticleAssets({ images, diagrams }: PendingAssets): Promise<ArticleAssets> {
  const assets: ArticleAssets = { sources: {}, failed: [], images: 0, diagrams: 0 }
  await Promise.all(images.map(async (reference) => {
    try {
      assets.sources[reference] = await loadLocalImage(reference)
      assets.images++
    } catch {
      assets.failed.push(reference)
    }
  }))
  // Mermaid lays out one diagram at a time.
  for (const [key, code] of diagrams) {
    try {
      assets.sources[key] = await renderDiagramImage(code)
      assets.diagrams++
    } catch {
      assets.failed.push(key)
    }
  }
  return assets
}