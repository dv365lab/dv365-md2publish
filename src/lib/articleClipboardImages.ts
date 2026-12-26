import html2canvas from 'html2canvas-pro'
import { renderCodeImages } from './codeImage'
import { uniquePngSource } from './pngSources'
import { articleStyles, articleTable, inlineCss } from './articleTypography'
import { isDesignedPanel, isInsideArtwork } from './articleLayout'
import { isIdColumn, tableImageWidth } from './tableColumns'
import type { Platform } from './renderers'

const svgData = /^data:image\/svg\+xml[;,]/i
const remoteImage = /^https?:\/\//i
const svgPath = /\.svg(?:[?#]|$)/i

export async function rasterizeSvgImage(src: string): Promise<string> {
  const image = new Image()
  if (remoteImage.test(src)) image.crossOrigin = 'anonymous'
  image.src = src
  await image.decode()
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('无法读取 SVG 尺寸。')

  // A vector with only a viewBox can report a small default size. Render at
  // article resolution while keeping the aspect ratio and bounding the canvas.
  const scale = Math.min(Math.max(2, 1600 / image.naturalWidth), 4096 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  try {
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法创建 SVG 绘图画布。')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = canvas.toDataURL('image/png')
    if (!png.startsWith('data:image/png;base64,')) throw new Error('SVG 转为 PNG 失败。')
    return png
  } finally {
    canvas.width = canvas.height = 0
  }
}

const dataUrlOf = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

async function portableSource(src: string, onExternalImage?: (src: string) => void) {
  if (svgData.test(src)) return rasterizeSvgImage(src)
  if (!remoteImage.test(src) && !src.startsWith('blob:')) return src

  let response: Response
  try {
    response = await fetch(src, { credentials: 'omit', signal: AbortSignal.timeout(10000) })
  } catch (error) {
    // Public raster URLs can still be uploaded by the destination editor when
    // the source server disallows CORS. A blob URL cannot leave its origin.
    if (!remoteImage.test(src) || svgPath.test(src)) throw error
    onExternalImage?.(src)
    return src
  }
  if (!response.ok) throw new Error('无法读取配图。')
  const blob = await response.blob()
  if (blob.type.split(';')[0].toLowerCase() === 'image/svg+xml' || svgPath.test(src)) {
    return rasterizeSvgImage(await dataUrlOf(blob.slice(0, blob.size, 'image/svg+xml')))
  }
  if (!/^image\/(?:png|jpe?g|gif|webp|avif|bmp)(?:;|$)/i.test(blob.type)) {
    throw new Error('无法识别配图格式。')
  }
  return dataUrlOf(blob)
}

// A table can also be the layout of an infographic. Use the compact layout
// only for rectangular data tables; keep artwork and merged cells together.
function dataTableHeaders(table: HTMLTableElement): string[] | undefined {
  const parent = table.parentElement
  if ((parent && isInsideArtwork(parent)) || isDesignedPanel(table) || table.matches('[role="presentation"]') ||
      table.querySelector('table,figure,svg,img,pre') ||
      Array.from(table.querySelectorAll<HTMLElement>('[style]')).some(isDesignedPanel)) return
  const rows = Array.from(table.rows)
  const count = rows[0]?.cells.length ?? 0
  if (count < 2 || rows.length < 2 || rows.some(row => row.cells.length !== count ||
    Array.from(row.cells).some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1))) return
  return Array.from(rows[0].cells, cell => cell.textContent ?? '')
}

async function pictureOfTable(table: HTMLTableElement) {
  const headers = dataTableHeaders(table)
  const width = headers ? tableImageWidth(headers.length) : 760
  const holder = document.createElement('div')
  holder.setAttribute('aria-hidden', 'true')
  holder.style.cssText = headers
    ? 'position:fixed;left:-99999px;top:0;pointer-events:none;' + inlineCss(articleStyles().body)
    : "position:fixed;left:-99999px;top:0;pointer-events:none;color:#1f2937;font:16px/1.75 'Microsoft YaHei',sans-serif;"
  holder.style.width = width + 'px'
  const target = table.cloneNode(true) as HTMLTableElement
  if (headers) {
    target.style.width = width + 'px'
    target.style.tableLayout = 'auto'
    for (const row of target.rows) {
      for (const cell of row.cells) {
        const id = isIdColumn(headers[cell.cellIndex])
        cell.style.whiteSpace = id ? 'nowrap' : 'normal'
        cell.style.overflowWrap = id ? 'normal' : 'anywhere'
        cell.style.wordBreak = 'normal'
        cell.style.padding = articleTable.td.padding
      }
    }
  }
  let root: Element = target
  // Keep inline styles inherited from the article, including on nested tables.
  for (let parent = table.parentElement; parent; parent = parent.parentElement) {
    const ancestor = parent.cloneNode(false) as Element
    ancestor.append(root)
    root = ancestor
  }
  holder.append(root)
  document.body.append(holder)
  try {
    const images = Array.from(target.querySelectorAll('img'))
    if (images.some((image) => !image.src.startsWith('data:'))) {
      throw new Error('表格中的配图无法嵌入，请先换成本地图片。')
    }
    await Promise.all(images.map((image) => image.decode()))
    await document.fonts?.ready
    let backgroundColor = '#ffffff'
    for (let parent = target.parentElement; parent && parent !== holder; parent = parent.parentElement) {
      const color = getComputedStyle(parent).backgroundColor
      if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') {
        backgroundColor = color
        break
      }
    }
    const rect = target.getBoundingClientRect()
    const captureWidth = headers ? Math.ceil(Math.max(rect.width, target.scrollWidth)) : rect.width
    const canvas = await html2canvas(target, {
      backgroundColor,
      ...(headers && captureWidth > 0 ? { width: captureWidth } : {}),
      scale: Math.min(2, 8192 / Math.max(1, captureWidth, rect.height)),
      logging: false,
    })
    const png = canvas.toDataURL('image/png')
    if (!png.startsWith('data:image/png;base64,')) throw new Error('表格图片生成失败，请重试。')
    return { png, width: captureWidth }
  } finally {
    holder.remove()
  }
}

export async function embedArticleImages(
  fragment: ParentNode,
  onExternalImage?: (src: string) => void,
  uniquePngs?: Set<string>,
) {
  const images = Array.from(fragment.querySelectorAll<HTMLImageElement>('img[src]'))
  const sources = new Map<string, Promise<string>>()
  await Promise.all(images.map(async (image) => {
    const src = image.getAttribute('src')!
    let source = sources.get(src)
    if (!source) {
      source = portableSource(src, onExternalImage)
      sources.set(src, source)
    }
    try {
      const portable = await source
      const final = uniquePngs && portable.startsWith('data:image/png;base64,')
        ? uniquePngSource(portable, uniquePngs)
        : portable
      image.setAttribute('src', final)
    } catch {
      throw new Error(`配图「${image.alt || '未命名'}」无法嵌入。请从原文复制图片，或改用 PNG / JPG 后重试。`)
    }
  }))
}

/** Takes the already sanitized article fragment; returns HTML with portable images. */
export async function prepareArticleClipboardHtml(html: string, platform: Platform, onExternalImage?: (src: string) => void) {
  if (!/<(?:img|table|pre)\b/i.test(html)) return html
  const template = document.createElement('template')
  template.innerHTML = html
  const seen = new Set<string>()
  await embedArticleImages(template.content, onExternalImage, platform === 'zsxq' ? seen : undefined)
  // Target editors drop the background and colors of pasted code. Publish
  // each code card as pictures. A card inside a table is part of its picture.
  const cards = Array.from(template.content.querySelectorAll<HTMLElement>('figure[data-code-block]'))
    .filter((card) => !card.closest('table'))
  if (cards.length) {
    const pictures = await renderCodeImages(
      cards.map((card) => card.querySelector('pre')?.textContent ?? ''),
      cards.map((card) => card.dataset.codeBlock || undefined),
    )
    cards.forEach((card, index) => {
      const pages = pictures[index]
      const name = card.dataset.codeBlock ? `代码（${card.dataset.codeBlock}）` : '代码'
      card.replaceWith(...pages.map((src, page) => {
        const image = document.createElement('img')
        image.src = src
        image.alt = pages.length > 1 ? `${name} ${page + 1}/${pages.length}` : name
        image.style.cssText = 'display:block;width:100%;max-width:100%;height:auto;margin:0 auto;'
        const figure = document.createElement('figure')
        figure.style.cssText = `margin:${page ? '0' : '1em'} 0 ${page === pages.length - 1 ? '1em' : '0'};text-align:center;`
        figure.append(image)
        return figure
      }))
    })
  }
  // Paste importers may flatten tables. Rasterize only outermost tables so a
  // nested table remains part of the same picture and figure captions survive.
  for (const table of Array.from(template.content.querySelectorAll('table')).filter((el) => !el.parentElement?.closest('table'))) {
    const { png, width } = await pictureOfTable(table)
    const image = document.createElement('img')
    image.src = platform === 'zsxq' ? uniquePngSource(png, seen) : png
    image.alt = table.caption?.textContent?.trim() || '表格'
    image.style.cssText = 'display:block;max-width:100%;height:auto;margin:0 auto;'
    if (width > 0) image.style.width = `${width}px`
    table.replaceWith(image)
  }
  return template.innerHTML
}
