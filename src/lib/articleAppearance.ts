import html2canvas from 'html2canvas-pro'
import { embedArticleImages } from './articleClipboardImages'
import { uniquePngSource } from './pngSources'
import type { Platform } from './renderers'
import { articleStyles } from './articleTypography'

const pageHeight = 1500

// Find places where a cut would divide a short block, a diagram, or a line
// of a long paragraph. Coordinates are relative to the one continuous layout.
function protectedRows(article: HTMLElement, top: number) {
  const intervals: { start: number; end: number }[] = []
  const protect = (rect: Pick<DOMRect, 'top' | 'bottom'>, limit: number) => {
    const start = Math.max(0, Math.floor(rect.top - top))
    const end = Math.ceil(rect.bottom - top)
    if (end > start && end - start <= limit) intervals.push({ start, end })
  }
  for (const el of article.querySelectorAll('p,h1,h2,h3,h4,h5,h6,figure,img,li,pre,table,tr,blockquote')) {
    const rect = el.getBoundingClientRect()
    protect(rect, el.matches('figure,img,tr') ? 2 * pageHeight : pageHeight)
    // Keep a heading with the following short paragraph or first list item.
    if (el.matches('h1,h2,h3,h4,h5,h6')) {
      const next = el.nextElementSibling
      const lead = next?.matches('ul,ol') ? next.firstElementChild : next
      if (lead?.matches('p,li,blockquote')) {
        protect({ top: rect.top, bottom: lead.getBoundingClientRect().bottom }, pageHeight)
      }
    }
  }
  for (const layout of article.querySelectorAll<HTMLElement>('section[style],div[style]')) {
    if (/^(inline-)?(grid|flex)$/.test(layout.style.display)) protect(layout.getBoundingClientRect(), 2 * pageHeight)
  }
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (walker.nextNode()) {
    if (!walker.currentNode.textContent?.trim()) continue
    range.selectNodeContents(walker.currentNode)
    for (const rect of range.getClientRects()) protect(rect, pageHeight)
  }
  const merged: typeof intervals = []
  for (const interval of intervals.sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1)
    if (previous && interval.start < previous.end) previous.end = Math.max(previous.end, interval.end)
    else merged.push(interval)
  }
  return merged
}

/** Renders the entire sanitized fragment at a consistent reading width. */
export async function renderArticleAppearanceHtml(html: string, platform: Platform, width = 760) {
  const source = document.createElement('template')
  source.innerHTML = html
  // A remote raster shortcut is acceptable for rich text; here every image
  // must be drawable, or the clipboard would silently contain a blank area.
  await embedArticleImages(source.content, () => { throw new Error('配图无法跨域读取。') })
  // A picture cannot be scrolled sideways: long code lines continue on the next line.
  for (const code of source.content.querySelectorAll<HTMLElement>('figure[data-code-block] pre')) {
    code.style.whiteSpace = 'pre-wrap'
    code.style.overflowWrap = 'anywhere'
  }
  // html2canvas draws a tracked list marker one character at a time from
  // the right edge, putting its period on top of the first word. Keep the
  // marker together and leave the paragraph's own letter spacing intact.
  for (const item of source.content.querySelectorAll<HTMLElement>('ol > li')) {
    item.style.letterSpacing = '0'
  }
  const article = document.createElement('div')
  article.setAttribute('aria-hidden', 'true')
  article.style.cssText = 'position:absolute;left:-99999px;top:0;display:flow-root;box-sizing:border-box;background:white;pointer-events:none;'
  Object.assign(article.style, articleStyles(false, platform).body)
  article.style.width = `${Math.max(320, Math.min(1600, Math.round(width)))}px`
  article.append(source.content)
  document.body.append(article)
  try {
    await Promise.all(Array.from(article.querySelectorAll('img'), async (img) => {
      try { await img.decode() }
      catch { throw new Error(`配图「${img.alt || '未命名'}」未能载入，请更换图片后再复制。`) }
    }))
    await document.fonts?.ready
    const rect = article.getBoundingClientRect()
    const height = Math.ceil(Math.max(article.scrollHeight, rect.height))
    const captureWidth = Math.ceil(Math.max(article.scrollWidth, rect.width))
    if (height <= 0 || captureWidth <= 0) throw new Error('没有可生成图片的文章内容。')
    const intervals = height > pageHeight ? protectedRows(article, rect.top) : []
    const pictures = document.createElement('template')
    const seen = new Set<string>()
    let intervalIndex = 0
    for (let y = 0; y < height;) {
      let end = Math.min(y + pageHeight, height)
      while (intervalIndex < intervals.length && intervals[intervalIndex].end <= end) intervalIndex++
      const crossing = intervals[intervalIndex]
      if (crossing && crossing.start > y && crossing.start < end) end = crossing.start
      // A tall diagram can occupy its own longer image. Enormous elements
      // still use contiguous bounded slices to stay within canvas limits.
      else if (crossing && crossing.start <= y && crossing.end <= y + 2 * pageHeight) end = Math.min(height, crossing.end)

      const canvas = await html2canvas(article, {
        width: captureWidth,
        height: end - y,
        y,
        scale: Math.min(2, 8192 / captureWidth),
        backgroundColor: '#ffffff',
        logging: false,
      })
      const png = canvas.toDataURL('image/png')
      canvas.width = canvas.height = 0
      if (!png.startsWith('data:image/png;base64,')) throw new Error('文章图片生成失败，请重试。')
      const image = document.createElement('img')
      image.src = platform === 'zsxq' ? uniquePngSource(png, seen) : png
      image.alt = `正文图片 ${pictures.content.childElementCount + 1}`
      image.style.cssText = 'display:block;width:100%;max-width:100%;height:auto;margin:0;padding:0;'
      const paragraph = document.createElement('p')
      paragraph.style.cssText = 'margin:0;padding:0;line-height:0;'
      paragraph.append(image)
      pictures.content.append(paragraph)
      y = end
    }
    return pictures.innerHTML
  } finally {
    article.remove()
  }
}
