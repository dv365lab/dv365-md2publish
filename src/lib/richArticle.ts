import { toHast } from 'mdast-util-to-hast'
import { toHtml } from 'hast-util-to-html'
import { visit } from 'unist-util-visit'
import { richHtmlText, sanitizeRichHtml } from './richPaste'
import { diagramKey, parseSourceMarkdown } from './markdown'
import { renderCodeCardHtml } from './codeImage'
import { columnWidths, type TableColumnWidths } from './tableColumns'
import { headingLevel, headingParts, headingStyle } from './articleHeadings'
import { articleStyles, articleTable, headingBlockStyle, inlineCss } from './articleTypography'
import { isDesignedPanel, isInsideArtwork, removeArticleSpacers } from './articleLayout'
import type { Platform } from './renderers'

/** A table whose columns have one width each, at its position among the article's tables. */
export type RichTable = { index: number; headers: string[]; widths: number[] }
export type RichArticleBlock = { type: 'richBlock'; html: string; text: string; sectionHeading?: true; tables?: RichTable[] }

const containers = 'article,main,section,div'
const blockElements = containers + ',h1,h2,h3,h4,h5,h6,p,blockquote,ul,ol,dl,dt,dd,pre,figure,figcaption,table,hr,aside,header,footer'

function templateFor(html: string) {
  const template = document.createElement('template')
  template.innerHTML = html
  return template
}

type ImageSources = Readonly<Record<string, string>>

export function resolveArticleImageSource(url: string, images: ImageSources): string {
  const path = url.split(/[?#]/, 1)[0].replace(/\\/g, '/').replace(/^\.\//, '')
  let decoded = path
  try { decoded = decodeURIComponent(path) } catch { /* Literal percent characters are valid in filenames. */ }
  return images[decoded] ?? images[url] ?? url
}

function sanitizeArticleHtml(html: string, imageSources?: ImageSources) {
  if (!imageSources || !Object.keys(imageSources).length) return sanitizeRichHtml(html)
  const template = templateFor(html)
  for (const image of template.content.querySelectorAll('img[src]')) {
    image.setAttribute('src', resolveArticleImageSource(image.getAttribute('src')!, imageSources))
  }
  return sanitizeRichHtml(template.innerHTML)
}

// Keep adjacent inline nodes together. A block per <span> would introduce
// line breaks between words and lose the spaces around emphasized text.
function childBlocks(parent: ParentNode): Node[][] {
  const groups: Node[][] = []
  let inline: Node[] = []
  const flush = () => {
    if (inline.some((node) => node.nodeType === 1 || node.textContent?.trim())) groups.push(inline)
    inline = []
  }
  for (const node of parent.childNodes) {
    if (node.nodeType === 1 && (node as Element).matches(blockElements)) {
      flush()
      groups.push([node])
    } else {
      inline.push(node)
    }
  }
  flush()
  return groups
}

function singleElement(nodes: Node[]): Element | undefined {
  return nodes.length === 1 && nodes[0].nodeType === 1 ? nodes[0] as Element : undefined
}

export function renderWechatRichHtml(html: string): string {
  if (!/<li\b/i.test(html)) return html
  const template = templateFor(html)
  for (const item of template.content.querySelectorAll('li')) {
    if (isInsideArtwork(item)) continue
    for (const nodes of childBlocks(item)) {
      if (singleElement(nodes)?.matches(blockElements)) continue
      // WeChat can split bare list-item inlines after <strong>. Give the
      // importer one paragraph, as in the platform Markdown renderer.
      const paragraph = document.createElement('p')
      paragraph.style.cssText = 'margin:0;padding:0;line-height:inherit;'
      item.insertBefore(paragraph, nodes[0])
      paragraph.append(...nodes)
    }
  }
  return template.innerHTML
}

function richBlock(nodes: Node[], parents: Element[] = []): RichArticleBlock {
  const template = document.createElement('template')
  let parent: ParentNode = template.content
  for (const element of parents) {
    const wrapper = element.cloneNode(false) as Element
    parent.append(wrapper)
    parent = wrapper
  }
  parent.append(...nodes.map((node) => node.cloneNode(true)))
  const html = template.innerHTML
  const heading = singleElement(nodes)?.matches('h1,h2,h3,h4,h5,h6')
  return { type: 'richBlock', html, text: richHtmlText(html), ...(heading ? { sectionHeading: true } : {}) }
}

// Clipboard HTML often puts the brackets, label and surrounding prose in
// different formatting spans. Walk through inline formatting only, so a
// bracket from another paragraph, table cell or code example cannot match.
const inlineFormatting = 'span,strong,b,em,i,u,s,del,ins,mark,sub,sup,small'
const inlineSelector = inlineFormatting + ',a,code,kbd,samp'

function citationBoundary(link: Element, before: boolean): { node: Text; offset: number } | undefined {
  let current: Node = link
  while (true) {
    const sibling: ChildNode | null = before ? current.previousSibling : current.nextSibling
    if (!sibling) {
      const parent = current.parentElement
      if (!parent?.matches(inlineFormatting)) return
      current = parent
      continue
    }
    current = sibling
    while (current.nodeType === Node.ELEMENT_NODE) {
      if (!(current as Element).matches(inlineFormatting)) return
      const child = before ? current.lastChild : current.firstChild
      if (!child) break
      current = child
    }
    if (current.nodeType !== Node.TEXT_NODE) continue
    const node = current as Text
    if (!node.data.trim()) continue
    const match = before ? /\[\s*$/u.exec(node.data) : /^\s*\]/u.exec(node.data)
    if (match) return { node, offset: before ? match.index : match[0].length }
    return
  }
}

function removeBracketedSources(root: DocumentFragment) {
  for (const link of root.querySelectorAll('a[href]')) {
    if (!/^https?:\/\//i.test(link.getAttribute('href')!) || !link.textContent?.trim() ||
      link.closest('pre,code,kbd,samp') || link.querySelector('img,br')) continue
    const start = citationBoundary(link, true)
    const end = citationBoundary(link, false)
    if (start && end) {
      const range = root.ownerDocument.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      range.deleteContents()
    } else if (/^\[[^[\]\n]+\]$/u.test(link.textContent.trim())) {
      // Some clipboard producers put both brackets inside the hyperlink.
      link.remove()
    }
  }
}

// CSSOM serializes common hex/HSL colours to rgb(a). Use the browser's colour
// parser for named colours and newer CSS colour spaces as well.
let lastCanvasColour: { source: string; rgba: number[] } | undefined
function rgbaChannels(color: string): number[] | undefined {
  if (!color.startsWith('rgb')) {
    if (lastCanvasColour?.source === color) return lastCanvasColour.rgba
    if (typeof OffscreenCanvas !== 'undefined') {
      const pixel = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
      if (pixel) {
        pixel.fillStyle = color
        pixel.fillRect(0, 0, 1, 1)
        const [r, g, b, alpha] = pixel.getImageData(0, 0, 1, 1).data
        lastCanvasColour = { source: color, rgba: [r, g, b, alpha / 255] }
        return lastCanvasColour.rgba
      }
    }
    const swatch = document.createElement('span')
    swatch.style.color = color
    color = getComputedStyle(swatch).color
  }
  const rgb = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(color)
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)] : undefined
}

function luminance(rgb: number[]) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const channel = rgb[i] / 255
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  }, 0)
}

function backdropLuminance(element: HTMLElement): number {
  const channels = [0, 0, 0]
  let remaining = 1
  // Transparent fills expose the parent and ultimately the white article page.
  for (let el: HTMLElement | null = element; el && remaining > 0; el = el.parentElement) {
    const color = el.style.backgroundColor
    if (!color || color === 'transparent') continue
    const rgba = rgbaChannels(color)
    if (!rgba) continue
    const alpha = rgba[3]
    for (let i = 0; i < 3; i++) channels[i] += remaining * alpha * rgba[i]
    remaining *= 1 - alpha
  }
  return luminance(channels.map(channel => channel + remaining * 255))
}

const darkThreshold = 0.215
const hasDarkBackdrop = (el: HTMLElement) => backdropLuminance(el) < darkThreshold

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

function readableAccent(color: string, background: number) {
  const rgba = color && rgbaChannels(color)
  if (!rgba || rgba[3] < 1) return false
  const [r, g, b] = rgba
  if (Math.max(r, g, b) - Math.min(r, g, b) < 40) return false
  return contrast(luminance(rgba), background) >= 4.5
}

function styleArticleHeading(heading: HTMLElement) {
  if (heading.textContent?.trim()) {
    const level = headingLevel(Number(heading.localName.slice(1)))
    const block = headingBlockStyle(level, hasDarkBackdrop(heading))
    const typography = { color: block.color, fontSize: block.fontSize, fontFamily: block.fontFamily,
      fontWeight: block.fontWeight, lineHeight: block.lineHeight, letterSpacing: block.letterSpacing }
    Object.assign(heading.style, block)

    // Some paste importers only read formatting from inline text runs. Reuse
    // an existing run when possible, and keep links and emphasis in place.
    let run = heading.firstElementChild as HTMLElement | null
    if (heading.childNodes.length !== 1 || !run?.matches(inlineSelector)) {
      run = document.createElement('span')
      run.append(...Array.from(heading.childNodes))
      heading.append(run)
    }
    run.classList.add(`ql-size-${block.fontSize}`)
    for (const inline of [run, ...run.querySelectorAll<HTMLElement>(inlineSelector)]) {
      // A selection may carry its source background on a span instead of the
      // heading or the page. Keep the level's colour legible on that surface.
      Object.assign(inline.style, typography, { color: headingStyle(level, hasDarkBackdrop(inline)).color })
      for (const node of Array.from(inline.childNodes)) {
        if (!(node instanceof Text) || !node.data.includes('-')) continue
        const parts = headingParts(node.data)
        if (!parts.some(part => part.keepTogether)) continue
        node.replaceWith(...parts.map(({ value, keepTogether }) => {
          if (!keepTogether) return value
          const term = document.createElement('span')
          term.style.whiteSpace = 'nowrap'
          term.textContent = value
          return term
        }))
      }
    }
  }
}

// A detached clipboard fragment can have bare text at its root, in a <div>,
// or directly inside a list/quote. Give each uninterrupted run one paragraph
// so that a paste importer doesn't split a line at a bold label or a link.
function wrapProse(parent: ParentNode) {
  for (const group of childBlocks(parent)) {
    if (singleElement(group)?.matches(blockElements) || !group.some(node => node.textContent?.trim())) continue
    const paragraph = document.createElement('p')
    parent.insertBefore(paragraph, group[0])
    paragraph.append(...group)
  }
}

type ProseRole = 'paragraph' | 'quoteText' | 'calloutLabel' | 'caption'

function styleProse(block: HTMLElement, role: ProseRole, platform: Platform) {
  const style = articleStyles(hasDarkBackdrop(block), platform)[role]
  const alignment = block.style.textAlign
  Object.assign(block.style, style)
  if (alignment) block.style.textAlign = alignment
  if (role !== 'calloutLabel' && block.parentElement?.matches('li,blockquote,[data-md-alert]')) {
    block.style.margin = block.nextElementSibling?.matches('p') ? '0 0 8px' : '0'
  }
  block.classList.add('ql-line-height-' + style.lineHeight.replace('.', '_'))

  // Quill imports the styling of text runs. Apply real pixel sizes and colours
  // to those runs as well as to the paragraph; retain links, breaks and bold.
  for (const child of Array.from(block.childNodes)) {
    if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
    const span = document.createElement('span')
    child.replaceWith(span)
    span.append(child)
  }
  const accents = new Map<Element, string>()
  // Walk in tree order so a nested span can inherit its parent's original accent.
  for (const run of block.querySelectorAll<HTMLElement>('*')) {
    if (!run.matches(inlineSelector) || isInsideArtwork(run, block)) continue
    // The browser paints a default yellow background for mark. Make it explicit
    // so both the clipboard and the contrast check use the same colour.
    if (run.localName === 'mark' && !run.style.backgroundColor) run.style.backgroundColor = '#fff2ae'
    const background = backdropLuminance(run)
    const palette = articleStyles(background < darkThreshold, platform)
    const base = palette[role]
    const accent = run.style.color || accents.get(run.parentElement!) || ''
    Object.assign(run.style, { color: base.color, fontFamily: base.fontFamily, fontSize: base.fontSize,
      lineHeight: base.lineHeight, letterSpacing: role === 'caption' ? '0' : palette.body.letterSpacing })
    if (role === 'calloutLabel') run.style.fontWeight = palette.calloutLabel.fontWeight
    if (role !== 'calloutLabel' && run.closest('strong,b')) Object.assign(run.style, palette.strong)
    if (run.closest('a[href]')) Object.assign(run.style, palette.link)
    if (run.closest('code,kbd,samp')) {
      const { fontSize, color, fontFamily } = palette.inlineCode
      Object.assign(run.style, run.matches('code,kbd,samp') ? palette.inlineCode : { fontSize, color, fontFamily })
    }
    if (!run.closest('a,code,kbd,samp,[data-md-alert-title]') && readableAccent(accent, background)) {
      run.style.color = accent
      accents.set(run, accent)
    }
    const ink = rgbaChannels(run.style.color)
    if (ink && contrast(luminance(ink), background) < 4.5) {
      run.style.color = contrast(0, background) > contrast(1, background) ? '#000' : '#fff'
    }
    run.classList.add('ql-size-' + run.style.fontSize)
  }
}

function styleArticleContent(root: DocumentFragment, platform: Platform) {
  function visitChildren(parent: ParentNode) {
    if (parent === root || (parent as Element).matches(containers + ',blockquote,aside,header,footer,li')) wrapProse(parent)
    for (const node of Array.from(parent.children)) {
      const el = node as HTMLElement
      if (el.matches('table,pre,svg,img') || isDesignedPanel(el)) continue
      const palette = articleStyles(hasDarkBackdrop(el), platform)
      if (el.matches('h1,h2,h3,h4,h5,h6')) {
        styleArticleHeading(el)
      } else if (el.matches('p,dt,dd,figcaption')) {
        const role = el.localName === 'figcaption' ? 'caption' : el.matches('[data-md-alert-title]') ? 'calloutLabel'
          : el.closest('blockquote,[data-md-alert]') ? 'quoteText' : 'paragraph'
        styleProse(el, role, platform)
      } else if (el.localName === 'hr') {
        Object.assign(el.style, palette.divider)
      } else if (el.localName === 'figure') {
        // A figure may be an entire hand-built infographic. Touch only the
        // caption of an ordinary picture, never its diagram or internal labels.
        if (!el.querySelector('img') || el.querySelector('table,pre,div,section,figure,h1,h2,h3,h4,h5,h6')) continue
        Object.assign(el.style, palette.figure)
        const caption = el.querySelector<HTMLElement>(':scope > figcaption')
        if (caption) styleProse(caption, 'caption', platform)
      } else {
        if (el.matches('blockquote,[data-md-alert]')) Object.assign(el.style, palette.quote)
        if (el.matches('ol,ul')) Object.assign(el.style, el.parentElement?.closest('ol,ul') ? palette.nestedList : palette.list)
        if (el.matches('li')) {
          Object.assign(el.style, palette.body, palette.item)
          if (!el.nextElementSibling) el.style.margin = '0'
        }
        visitChildren(el)
      }
    }
  }
  visitChildren(root)
}

function prepareRichArticle(html: string, imageSources?: ImageSources, removeSourceAnnotations = true) {
  const template = templateFor(sanitizeArticleHtml(html, imageSources))
  if (removeSourceAnnotations) removeBracketedSources(template.content)
  // Show code the way it is published: as a highlighted card.
  for (const pre of Array.from(template.content.querySelectorAll('pre'))) {
    if (pre.parentElement && isInsideArtwork(pre.parentElement)) continue
    const code = (pre.textContent ?? '').replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/u, '').replace(/(?:\n[ \t]*)+$/u, '')
    pre.replaceWith(templateFor(renderCodeCardHtml(code, pre.dataset.language)).content)
  }
  return template.content
}

function articleBlocks(root: DocumentFragment, platform?: Platform): RichArticleBlock[] {
  if (platform) styleArticleContent(root, platform)
  const expand = (nodes: Node[]): RichArticleBlock[] => {
    const element = singleElement(nodes)
    if (element?.matches(containers) && !element.attributes.length) {
      return childBlocks(element).flatMap(expand)
    }
    return [richBlock(nodes)]
  }
  return childBlocks(root).flatMap(expand)
}

export function buildRichArticleNodes(html: string, imageSources?: ImageSources, { removeSourceAnnotations = true, styleHeadings = true } = {}) {
  const root = prepareRichArticle(html, imageSources, removeSourceAnnotations)
  if (styleHeadings) removeArticleSpacers(root)
  return articleBlocks(root, styleHeadings ? 'wechat' : undefined)
}

// Sanitize and highlight code once. Each editor needs its own line heights
// on paragraphs, inline text runs and Quill classes, including in dark themes.
export function buildRichArticleViews(html: string) {
  const root = prepareRichArticle(html)
  removeArticleSpacers(root)
  return {
    zsxq: articleBlocks(root.cloneNode(true) as DocumentFragment, 'zsxq'),
    wechat: articleBlocks(root, 'wechat'),
  }
}

/**
 * Gives every regular table its column widths: the reader's adjustment, or
 * defaults from its contents. Tables are numbered in article order.
 */
export function layoutRichTables(nodes: readonly RichArticleBlock[], adjusted: TableColumnWidths = {}): RichArticleBlock[] {
  let index = 0
  return nodes.map((node) => {
    if (!/<table\b/i.test(node.html)) return node
    const template = templateFor(node.html)
    const tables: RichTable[] = []
    for (const table of template.content.querySelectorAll('table')) {
      if (table.parentElement?.closest('table')) continue
      const position = index++
      const rows = Array.from(table.rows, (row) => Array.from(row.cells))
      const count = rows[0]?.length ?? 0
      // Merged cells and uneven rows have no single width per column.
      if (count < 2 || rows.some((row) => row.length !== count || row.some((cell) => cell.colSpan !== 1 || cell.rowSpan !== 1))) continue
      const text = rows.map((row) => row.map((cell) => cell.textContent?.trim() ?? ''))
      const widths = columnWidths(text, adjusted[position])
      for (const group of Array.from(table.children)) if (group.localName === 'colgroup') group.remove()
      const columns = document.createElement('colgroup')
      for (const width of widths) columns.append(Object.assign(document.createElement('col'), { style: `width:${width}%` }))
      const caption = table.caption
      if (caption) caption.after(columns)
      else table.prepend(columns)
      tables.push({ index: position, headers: text[0], widths })
    }
    return tables.length ? { ...node, html: template.innerHTML, tables } : node
  })
}

// Called only when a styled container exceeds a platform's copy limit.
// Reopen styled wrappers in the pieces, preserving inherited color and
// typography. Keep figures, tables, callouts and inline runs together.
export function splitRichBlock(node: RichArticleBlock): RichArticleBlock[] {
  const template = templateFor(node.html)
  const parents: Element[] = []
  let groups = childBlocks(template.content)
  while (groups.length === 1) {
    const element = singleElement(groups[0])
    if (!element?.matches(containers) || /^(inline-)?(flex|grid)$/.test((element as HTMLElement).style.display)) return []
    parents.push(element)
    groups = childBlocks(element)
  }
  return groups.map((group) => richBlock(group, parents))
}

const markdownTableStyles: Record<string, string> = {
  table: inlineCss({ ...articleTable.table, margin: articleStyles().figure.margin }),
  th: inlineCss(articleTable.th),
  td: inlineCss(articleTable.td),
}

// Markdown pasted from a source's Copy button can carry the actual document
// (including links and diagrams), even when the clipboard offers no HTML.
export function renderSourceMarkdownHtml(markdown: string, imageSources?: ImageSources): string {
  const tree = parseSourceMarkdown(markdown)
  visit(tree, 'code', (code, index, parent) => {
    const diagram = code.lang?.toLowerCase() === 'mermaid' && imageSources?.[diagramKey(code.value)]
    if (!diagram || index === undefined || !parent) return
    parent.children[index] = { type: 'paragraph', children: [{ type: 'image', url: diagram, alt: '图示' }] }
  })
  visit(tree, 'blockquote', (quote) => {
    const first = quote.children[0]
    const marker = first?.type === 'paragraph' && first.children[0]
    if (!marker || marker.type !== 'text') return
    const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?=\s|$)\s*/iu.exec(marker.value)
    if (!match) return
    const label = match[1].toUpperCase()
    marker.value = marker.value.slice(match[0].length)
    if (!marker.value) first.children.shift()
    if (!first.children.length) quote.children.shift()
    quote.data = { hName: 'div', hProperties: { className: ['markdown-alert', 'markdown-alert-' + label.toLowerCase()] } }
    quote.children.unshift({
      type: 'paragraph',
      data: { hProperties: { className: ['markdown-alert-title'] } },
      children: [{ type: 'text', value: label }],
    })
  })
  const article = toHast(tree, { allowDangerousHtml: true })
  // Keep generated Markdown tables aligned with the publication preview.
  visit(article, 'element', (element) => {
    const style = markdownTableStyles[element.tagName]
    // Header cells are centred by default. Follow the column instead.
    if (style) element.properties.style = element.tagName === 'th' && !element.properties.align ? `${style};text-align:left` : style
  })
  return sanitizeArticleHtml(toHtml(article, { allowDangerousHtml: true }), imageSources)
}

/** Replace a textarea selection without parsing the two halves of a link,
 * list, or emphasis run as independent Markdown documents. */
export function insertRichIntoMarkdown(source: string, start: number, end: number, safeHtml: string, imageSources?: ImageSources): string {
  const before = source.slice(0, start)
  const after = source.slice(end)
  let marker = 'md2publishPastePoint'
  while (source.includes(marker)) marker += 'x'
  // Isolate a marker at a block boundary so it cannot become the prefix of
  // the following heading or the last word of the preceding paragraph.
  const atStart = !before || /\n[ \t]*$/u.test(before)
  const atEnd = !after || /^[ \t]*\n/u.test(after)
  const marked = before + (atEnd && !atStart ? '\n\n' : '') + marker + (atStart && !atEnd ? '\n\n' : '') + after
  const template = templateFor(renderSourceMarkdownHtml(marked, imageSources))
  const incoming = templateFor(sanitizeRichHtml(safeHtml))
  const walker = template.ownerDocument.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
  let text: Node | null
  while ((text = walker.nextNode())) {
    const index = text.textContent?.indexOf(marker) ?? -1
    if (index === -1) continue
    const range = document.createRange()
    range.setStart(text, index)
    range.setEnd(text, index + marker.length)
    const host = text.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,figcaption,pre')
    if (host?.localName === 'pre') {
      range.deleteContents()
      range.insertNode(document.createTextNode(richHtmlText(incoming.innerHTML)))
    } else if (!host || !incoming.content.querySelector(blockElements)) {
      range.deleteContents()
      range.insertNode(incoming.content)
    } else {
      const left = range.cloneRange()
      left.selectNodeContents(host)
      left.setEnd(range.startContainer, range.startOffset)
      const right = range.cloneRange()
      right.selectNodeContents(host)
      right.setStart(range.endContainer, range.endOffset)
      // Split a paragraph (including nested <strong>/<a>), but keep a list
      // item or cell as one item or cell containing all three fragments.
      if (host.matches('p,h1,h2,h3,h4,h5,h6')) {
        const half = (segment: Range): Node[] => {
          const fragment = segment.cloneContents()
          if (!fragment.textContent && !fragment.querySelector('img,br,hr')) return []
          const copy = host.cloneNode(false) as Element
          copy.append(fragment)
          return [copy]
        }
        host.replaceWith(...half(left), incoming.content, ...half(right))
      } else {
        host.replaceChildren(left.cloneContents(), incoming.content, right.cloneContents())
      }
    }
    return template.innerHTML
  }
  // A selection inside non-visible syntax (for example a fence language or
  // link destination) may not result in a text node.
  return renderSourceMarkdownHtml(before, imageSources) + incoming.innerHTML + renderSourceMarkdownHtml(after, imageSources)
}
