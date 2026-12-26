import { rasterizeSvgImage } from './articleClipboardImages'

// Parse clipboard markup in a template so embedded resources and custom elements
// stay inert. Only newly constructed elements are ever returned to the editor.
const templateFrom = (html: string) => {
  const template = document.createElement('template')
  template.innerHTML = html
  return template
}

const htmlTags = new Set((
  'article section header footer main aside div span p br hr h1 h2 h3 h4 h5 h6 blockquote ' +
  'strong b em i u s del ins mark sub sup small a code pre kbd samp ul ol li dl dt dd ' +
  'figure figcaption img table caption colgroup col thead tbody tfoot tr th td'
).split(' '))
const omitTags = new Set((
  'head meta base link title style script noscript iframe frame object embed form input ' +
  'button select textarea video audio canvas template dialog nav math annotation-xml'
).split(' '))
const styleProperties = new Set((
  'color background-color font-family font-size font-weight font-style font-variant line-height ' +
  'letter-spacing word-spacing text-align text-decoration text-decoration-color text-decoration-line ' +
  'text-decoration-style text-indent text-transform white-space word-break overflow-wrap vertical-align ' +
  'margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right ' +
  'padding-bottom padding-left border border-top border-right border-bottom border-left border-width ' +
  'border-style border-color border-radius border-collapse border-spacing width max-width height ' +
  'min-height box-sizing box-shadow display list-style-type list-style-position flex flex-wrap ' +
  'flex-direction align-items justify-content gap grid-template-columns'
).split(' '))
// The generic monospace font on Chinese Windows is a Song typeface. Name code fonts first.
const codeFont = "Consolas,'SFMono-Regular',Menlo,'Microsoft YaHei','PingFang SC',monospace"
const defaults: Record<string, string> = {
  h1: 'font-size:1.75em;font-weight:700;line-height:1.35;margin:0.7em 0',
  h2: 'font-size:1.45em;font-weight:700;line-height:1.4;margin:1em 0 0.55em',
  h3: 'font-size:1.2em;font-weight:700;margin:1em 0 0.5em',
  p: 'margin:0.55em 0;line-height:1.65',
  blockquote: 'margin:0.9em 0;padding:0 0 0 1em;border-left:4px solid #8b949e',
  figure: 'margin:1em 0;text-align:center',
  figcaption: 'margin:0.4em 0;text-align:center;font-style:italic;font-size:0.9em',
  hr: 'margin:1.5em 0;border:0;border-top:1px solid #b8bec6',
  ul: 'padding-left:1.7em;list-style-type:disc', ol: 'padding-left:1.7em;list-style-type:decimal',
  a: 'color:#0969da;text-decoration:underline',
  code: `font-family:${codeFont};background-color:rgba(127,127,127,0.15);padding:0.08em 0.3em;border-radius:3px`,
  pre: `font-family:${codeFont};white-space:pre-wrap;overflow-wrap:anywhere`,
}
const alertColors: Record<string, string> = {
  note: '#0969da', tip: '#1a7f37', important: '#8250df', warning: '#9a6700', caution: '#cf222e',
}

function alertKind(element: Element) {
  const marker = element.getAttribute('data-md-alert') ?? ''
  if (Object.hasOwn(alertColors, marker)) return marker
  return Array.from(element.classList, token =>
    /^markdown-alert-(note|tip|important|warning|caution)$/i.exec(token)?.[1]?.toLowerCase()).find(Boolean)
}

// Where Markdown renderers and web pages record the language of a code block.
const codeLanguage = (pre: Element) => {
  const code = pre.firstElementChild?.localName === 'code' ? pre.firstElementChild : null
  const wrapper = /(?:^|\s)highlight-source-([\w+#.-]+)/.exec(pre.parentElement?.getAttribute('class') ?? '')?.[1]
  for (const element of [pre, code]) {
    const name = element?.getAttribute('data-language') ?? element?.getAttribute('data-lang') ??
      /(?:^|\s)lang(?:uage)?-([\w+#.-]+)/.exec(element?.getAttribute('class') ?? '')?.[1]
    if (name && /^[\w+#.-]{1,24}$/.test(name)) return name.toLowerCase()
  }
  return wrapper?.slice(0, 24).toLowerCase()
}

const webUrl = (value: string | null, base?: string, isLink = false) => {
  if (!value?.trim()) return undefined
  try {
    const url = value.startsWith('//') && !base ? new URL('https:' + value) : new URL(value, base)
    if (url.protocol === 'http:' || url.protocol === 'https:' ||
        (isLink && (url.protocol === 'mailto:' || url.protocol === 'tel:'))) return url.href
  } catch { /* Relative clipboard URLs require an explicit source URL. */ }
  return undefined
}

const rasterData = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z\d+/=\s]+$/i
const svgData = /^data:image\/svg\+xml(?:;[^,]*)?,/i
const svgNamespace = 'http://www.w3.org/2000/svg'
const svgTags = new Set((
  'svg g defs symbol use title desc a style path rect circle ellipse line polyline polygon text ' +
  'tspan textPath image clipPath mask marker pattern linearGradient radialGradient stop filter ' +
  'feGaussianBlur feOffset feMerge feMergeNode feBlend feColorMatrix feFlood feComposite ' +
  'feDropShadow feComponentTransfer feFuncR feFuncG feFuncB feFuncA switch foreignObject'
).split(' '))

const unsafeCss = /[\\@]|\/\*|(?:url|expression|image-set|attr|var|paint|element)\s*\(/i
// An SVG is only ever shown as a picture, which cannot load anything from the
// network. Its own ids, custom properties and embedded fonts are self-contained.
const svgReference = /url\(\s*(["']?)(?:#[\w:.-]+|data:(?:font\/[\w.+-]+|application\/[\w.+-]*font[\w.+-]*)(?:;[\w=-]+)*;base64,[a-z\d+/=\s]*)\1\s*\)|\bvar\(\s*(?=--)|@(?:font-face|media|keyframes)\b/gi
const safeSvgValue = (value: string) => !unsafeCss.test(value.replace(svgReference, ''))

type ImportContext = {
  base?: string
  imageFile?: (src: string, base?: string) => string | undefined
  warnings?: Set<string>
}

function cleanSvg(source: Element): string | undefined {
  if (source.localName !== 'svg') return undefined
  function copySvg(element: Element): Element | null {
    if (element.namespaceURI !== svgNamespace || !svgTags.has(element.localName)) return null
    const result = document.createElementNS(svgNamespace, element.localName)
    for (const attr of Array.from(element.attributes)) {
      const key = attr.localName.toLowerCase()
      if (key.startsWith('on') || key === 'base' || key === 'xmlns' || attr.name.startsWith('xmlns:')) continue
      if (key === 'href') {
        if (/^#[\w:.-]+$/.test(attr.value) || (element.localName === 'image' && rasterData.test(attr.value))) {
          result.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
        }
      } else if (!attr.namespaceURI && /^[a-z_][\w.-]*$/i.test(attr.name) && safeSvgValue(attr.value)) {
        result.setAttribute(attr.name, attr.value)
      }
    }
    if (element.localName === 'style') {
      const css = (element.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ')
      if (safeSvgValue(css)) result.textContent = css
    } else {
      for (const child of Array.from(element.childNodes)) {
        if (element.localName === 'foreignObject') {
          // Mermaid uses XHTML labels inside its SVG. Keep the text and layout,
          // and prevent nested foreign objects from introducing active content.
          if (child.nodeType === 1 && (child as Element).namespaceURI === svgNamespace) continue
          result.appendChild(cleanHtmlNode(child, {}, true))
        } else if (child.nodeType === 3) result.append(document.createTextNode(child.textContent ?? ''))
        else if (child.nodeType === 1) {
          const node = copySvg(child as Element)
          if (node) result.append(node)
        }
      }
    }
    return result
  }
  const result = copySvg(source)
  return result ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(result)) : undefined
}

// Diagrams with embedded fonts are large, and an article is sanitized again
// on every edit. Remember the result for each picture.
const cleanedSvgSources = new Map<string, string | undefined>()

const cleanSvgSource = (src: string) => {
  try {
    const comma = src.indexOf(',')
    const body = src.slice(comma + 1)
    const xml = /;base64$/i.test(src.slice(0, comma))
      ? new TextDecoder().decode(Uint8Array.from(atob(body), char => char.charCodeAt(0)))
      : decodeURIComponent(body)
    return cleanSvg(new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement)
  } catch { return undefined }
}

const cleanImageSource = (raw: string, context: ImportContext) => {
  const src = raw.trim()
  if (svgData.test(src)) {
    if (!cleanedSvgSources.has(src)) {
      if (cleanedSvgSources.size >= 64) cleanedSvgSources.clear()
      cleanedSvgSources.set(src, cleanSvgSource(src))
    }
    return cleanedSvgSources.get(src)
  }
  return rasterData.test(src) ? src : webUrl(src, context.base)
}

function applyStyles(source: Element, target: HTMLElement, baseStyle: string) {
  target.style.cssText = baseStyle
  const style = (source as HTMLElement).style
  if (style?.length) {
    const keep = (key: string) => {
      const value = style.getPropertyValue(key)
      if (value && !unsafeCss.test(value) && target.style.getPropertyValue(key) !== value) {
        target.style.setProperty(key, value)
      }
    }
    for (let index = 0; index < style.length; index++) {
      if (styleProperties.has(style.item(index))) keep(style.item(index))
    }
    // Browsers list a shorthand such as `border` under its longhand names
    // only. Ask for every permitted property that was not listed by name.
    for (const key of styleProperties) keep(key)
    // Browsers and editors frequently use the background shorthand for a solid fill.
    if (style.backgroundColor && !unsafeCss.test(style.backgroundColor) && style.backgroundColor !== target.style.backgroundColor) {
      target.style.backgroundColor = style.backgroundColor
    }
  }
  const align = source.getAttribute('align')?.toLowerCase()
  if (!target.style.textAlign && align && ['left', 'center', 'right', 'justify'].includes(align)) target.style.textAlign = align
}

function cleanHtmlNode(node: Node, context: ImportContext, svgLabel = false): Node {
  if (node.nodeType === 3) return document.createTextNode(node.textContent ?? '')
  const fragment = document.createDocumentFragment()
  if (node.nodeType !== 1) return fragment
  const source = node as Element
  const name = source.localName
  if (omitTags.has(name) || source.hasAttribute('hidden') || source.getAttribute('aria-hidden') === 'true' ||
      (source as HTMLElement).style?.display === 'none' || (source as HTMLElement).style?.visibility === 'hidden') return fragment
  if (name === 'svg' && !svgLabel) {
    const src = cleanSvg(source)
    if (!src) return fragment
    const img = document.createElement('img')
    applyStyles(source, img, '')
    const width = source.getAttribute('width')?.trim()
    if (!img.style.width && width && /^\d+(?:\.\d+)?(?:px|%)?$/.test(width)) {
      img.style.width = /(?:px|%)$/.test(width) ? width : width + 'px'
    }
    img.style.maxWidth = '100%'
    img.style.height = 'auto'
    img.src = src
    img.alt = source.getAttribute('aria-label') ?? source.querySelector('title')?.textContent ?? '图示'
    return img
  }
  if (source.namespaceURI !== 'http://www.w3.org/1999/xhtml') return fragment
  const documentShell = name === 'html' || name === 'body'
  // A link to a file on the author's computer leads nowhere for readers.
  const deadLink = name === 'a' && !webUrl(source.getAttribute('href'), context.base, true)
  const tag = name === 'font' || deadLink ? 'span' : documentShell ? 'section' : name
  const alert = alertKind(source)
  const title = source.parentElement && (source.classList.contains('markdown-alert-title') ||
    source.hasAttribute('data-md-alert-title')) && alertKind(source.parentElement)
  const target = htmlTags.has(tag) ? document.createElement(tag) : fragment
  if (target instanceof HTMLElement) {
    const alertStyle = alert ? `border-left:4px solid ${alertColors[alert]};padding-left:1em;margin:1em 0` : ''
    const titleStyle = title ? `font-weight:700;color:${alertColors[title]}` : ''
    const inPre = tag === 'code' && source.parentElement?.localName === 'pre'
    applyStyles(source, target, [inPre ? '' : defaults[tag], alertStyle, titleStyle].filter(Boolean).join(';'))
    if (alert) target.setAttribute('data-md-alert', alert)
    if (title) target.setAttribute('data-md-alert-title', '')
    if (name === 'font' && source.getAttribute('color') && !target.style.color) target.style.color = source.getAttribute('color')!
    if (tag === 'pre') {
      const language = codeLanguage(source)
      if (language) target.setAttribute('data-language', language)
    }
    if (tag === 'img') {
      if (svgLabel) return fragment
      const srcAttr = source.getAttribute('src') || ''
      const lazy = source.getAttribute('data-src') || ''
      const raw = lazy && (!srcAttr || /^data:image\/gif;/i.test(srcAttr)) ? lazy : srcAttr
      const file = context.imageFile?.(raw, context.base)
      const src = cleanImageSource(file ?? raw, context) || cleanImageSource(source.getAttribute('data-src') ?? '', context)
      const alt = source.getAttribute('alt') ?? ''
      if (!src) {
        context.warnings?.add('部分配图没有可访问的地址或图片文件，请从原文单独复制配图。')
        return document.createTextNode(alt ? `[图片：${alt}]` : '[图片未载入]')
      }
      target.setAttribute('src', src)
      target.setAttribute('alt', alt)
      target.style.maxWidth = '100%'
      target.style.height = 'auto'
    }
    if (tag === 'a') {
      const href = webUrl(source.getAttribute('href'), context.base, true)
      if (href) target.setAttribute('href', href)
    }
    const numbers = tag === 'img' ? ['width'] : tag === 'ol' ? ['start'] : tag === 'li' ? ['value']
      : tag === 'td' || tag === 'th' ? ['colspan', 'rowspan'] : []
    for (const key of numbers) {
      const value = source.getAttribute(key)
      if (value && /^-?\d{1,6}$/.test(value)) target.setAttribute(key, value)
    }
    if (tag === 'ol' && source.hasAttribute('reversed')) target.setAttribute('reversed', '')
    if (tag === 'ol' && /^[1aAiI]$/.test(source.getAttribute('type') ?? '')) {
      target.setAttribute('type', source.getAttribute('type')!)
      if (!source.getAttribute('style')?.includes('list-style')) target.style.removeProperty('list-style-type')
    }
    const dir = source.getAttribute('dir')
    if (dir && ['rtl', 'ltr', 'auto'].includes(dir)) target.dir = dir
  }
  for (const child of Array.from(source.childNodes)) target.appendChild(cleanHtmlNode(child, context, svgLabel))
  if (target instanceof HTMLElement) {
    if (!target.style.length) target.removeAttribute('style')
    if (documentShell && !target.attributes.length) {
      fragment.append(...Array.from(target.childNodes))
      return fragment
    }
  }
  return target
}

// Some editors include their formatting as class rules in the clipboard.
// Materialize ordinary style rules before class names are removed. The sheet
// is never attached to a document; external sheets and at-rules are ignored.
function inlineClipboardRules(fragment: ParentNode) {
  const rules = new Map<Element, string[]>()
  for (const style of Array.from(fragment.querySelectorAll('style'))) {
    if (style.namespaceURI === svgNamespace || !style.textContent || typeof CSSStyleSheet === 'undefined') continue
    try {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(style.textContent)
      for (const rule of Array.from(sheet.cssRules)) {
        if (!('selectorText' in rule) || !('style' in rule)) continue
        const { selectorText, style: declarations } = rule as CSSStyleRule
        for (const match of Array.from(fragment.querySelectorAll(selectorText))) {
          if (match.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
          const matching = rules.get(match) ?? []
          matching.push(declarations.cssText)
          rules.set(match, matching)
        }
      }
    } catch { /* Some clipboard styles use vendor selectors or older CSS syntax. */ }
  }
  for (const [element, declarations] of rules) {
    declarations.push(element.getAttribute('style') ?? '')
    element.setAttribute('style', declarations.join(';'))
  }
}

function selectedFragment(content: DocumentFragment): DocumentFragment {
  const comments = document.createTreeWalker(content, NodeFilter.SHOW_COMMENT)
  let start: Node | undefined
  while (comments.nextNode()) {
    const comment = comments.currentNode
    if (comment.textContent?.trim() === 'StartFragment') start = comment
    if (comment.textContent?.trim() !== 'EndFragment' || !start) continue
    const range = document.createRange()
    range.setStartAfter(start)
    range.setEndBefore(comment)
    const selected = range.cloneContents()
    // Keep the selected fragment's formatting ancestors but omit surrounding
    // paragraphs outside the copied selection.
    let parent: Node | null = range.commonAncestorContainer
    while (parent?.nodeType === 1) {
      const wrapper = parent.cloneNode(false)
      wrapper.appendChild(selected)
      selected.appendChild(wrapper)
      parent = parent.parentNode
    }
    return selected
  }
  return content
}

const cleanFragment = (html: string, context: ImportContext) => {
  // Some native clipboard clients expose the Windows CF_HTML header verbatim.
  const header = /^Version:[\d.]+[\r\n][\s\S]*?(?=<)/i.exec(html)?.[0]
  const markup = header ? html.slice(header.length) : html
  let content: DocumentFragment
  // Fragment parsing drops <html>/<body> and their typography and background.
  // Keep them until selectors have been matched, then turn styled shells into
  // ordinary sections suitable for publishing inside another page.
  if (/<(?:html|body)(?:\s|>)/i.test(markup)) {
    const page = new DOMParser().parseFromString(markup, 'text/html')
    inlineClipboardRules(page)
    content = page.createDocumentFragment()
    content.append(page.documentElement)
  } else {
    content = templateFrom(markup).content
    inlineClipboardRules(content)
  }
  const headerUrl = header?.match(/^SourceURL:(.+)$/im)?.[1]?.trim()
  context.base = webUrl(content.querySelector('base[href]')?.getAttribute('href') ?? null, context.base || headerUrl) ||
    webUrl(context.base || headerUrl || null)
  const cleaned = document.createElement('template')
  const fragment = html.includes('StartFragment') ? selectedFragment(content) : content
  for (const child of Array.from(fragment.childNodes)) cleaned.content.append(cleanHtmlNode(child, context))
  return cleaned.innerHTML.trim()
}

export const sanitizeRichHtml = (html: string, baseUrl?: string): string => cleanFragment(html, { base: baseUrl })

export function richHtmlText(html: string): string {
  const blockTags = new Set('article aside blockquote caption dd div dl dt figcaption figure h1 h2 h3 h4 h5 h6 header footer main p pre section table tr ul ol'.split(' '))
  function extract(node: Node): string {
    if (node.nodeType === 3) return node.textContent ?? ''
    if (node.nodeType !== 1) return ''
    const el = node as Element
    if (el.localName === 'br' || el.localName === 'hr') return '\n'
    if (el.localName === 'img') return el.getAttribute('alt') || ''
    if (el.localName === 'ol' || el.localName === 'ul') {
      const reversed = el.hasAttribute('reversed')
      let index = Number(el.getAttribute('start') ?? (reversed ? el.children.length : 1))
      return '\n' + Array.from(el.children, li => {
        if (li.hasAttribute('value')) index = Number(li.getAttribute('value'))
        const marker = el.localName === 'ol' ? `${index}.` : '•'
        index += reversed ? -1 : 1
        return `${marker} ${extract(li).trim()}`
      }).join('\n') + '\n'
    }
    const content = Array.from(el.childNodes, extract).join('')
    if (el.localName === 'td' || el.localName === 'th') return content + '\t'
    return blockTags.has(el.localName) ? '\n' + content + '\n' : content
  }
  return Array.from(templateFrom(html).content.childNodes, extract).join('')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

const readImage = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(new Error(`无法读取图片 ${file.name}`))
  reader.readAsDataURL(file)
})

export async function importRichPaste(html: string, options: { baseUrl?: string; imageFiles?: File[] } = {}) {
  const files = (options.imageFiles ?? []).filter(file => /^image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/i.test(file.type))
  const images = await Promise.all(files.map(async file => ({ name: file.name, src: await readImage(file) })))
  const warnings = new Set<string>()
  const remaining = [...images]
  const assigned = new Map<string, string>()
  const cleaned = cleanFragment(html, {
    base: options.baseUrl, warnings,
    imageFile: (src, base) => {
      if (!images.length || /^data:/i.test(src)) return undefined
      if (assigned.has(src)) return assigned.get(src)
      let name = src.split(/[?#]/, 1)[0].split(/[\\/]/).pop()
      try { name = decodeURIComponent(name || '') } catch { /* Already a literal file name. */ }
      let index = remaining.findIndex(image => image.name === name)
      if (index < 0 && !webUrl(src, base)) index = 0
      const file = index >= 0 ? remaining.splice(index, 1)[0] : undefined
      if (file && src) assigned.set(src, file.src)
      return file?.src
    },
  })
  const result = templateFrom(cleaned)
  if (!result.content.textContent?.trim() && !result.content.querySelector('img,hr') && images.length) {
    for (const image of images) {
      const img = document.createElement('img')
      img.setAttribute('src', image.src)
      img.setAttribute('alt', image.name || '配图')
      result.content.append(cleanHtmlNode(img, { warnings }))
    }
  }
  if (!result.content.textContent?.trim() && !result.content.querySelector('img,hr')) return null
  for (const img of Array.from(result.content.querySelectorAll('img'))) {
    const src = img.getAttribute('src') || ''
    if (svgData.test(src)) {
      try { img.src = await rasterizeSvgImage(src) }
      catch { warnings.add('有矢量图暂时保留为 SVG，复制发布时会再次尝试转换。') }
    }
  }
  const output = result.innerHTML
  return { html: output, text: richHtmlText(output), warnings: Array.from(warnings) }
}
