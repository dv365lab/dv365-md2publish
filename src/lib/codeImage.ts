import html2canvas from 'html2canvas-pro'
import { CODE_TAB_SIZE, displayWidth } from './codeMeta'
import { uniquePngSource } from './pngSources'
import { highlightCode, type CodeTokenPalette } from './xhsCode'

// 448 CSS pixels minus the border and side padding fits 46 monospace
// characters at 15px. Count and export use the same wrapping function.
const COLUMNS = 46
const LINES_PER_PAGE = 48
const IMAGE_WIDTH = 448
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
// Emoji and supplementary-plane characters can use a wider fallback font.
const wideFallback = /[\u{10000}-\u{10ffff}]|\p{Extended_Pictographic}/u

function wrapLine(line: string) {
  if (!wideFallback.test(line) && displayWidth(line) <= COLUMNS) return [line]
  const rows: string[] = []
  let row = ''
  let width = 0
  for (const { segment } of graphemes.segment(line)) {
    const columns = Math.max(displayWidth(segment), wideFallback.test(segment) ? 3 : 1)
    if (row && width + columns > COLUMNS) {
      rows.push(row)
      row = ''
      width = 0
    }
    row += segment
    width += columns
  }
  rows.push(row)
  return rows
}

export const countCodeImages = (code: string) => Math.ceil(code.split('\n').flatMap(wrapLine).length / LINES_PER_PAGE)

// A code editor in a dark theme. Target editors discard the background and
// colors of pasted code, so a block is published as a picture of this card.
const CARD = { background: '#1f2228', bar: '#272a31', border: '#363a43', text: '#dcdfe5', label: '#9aa2b1' }
const TOKENS: CodeTokenPalette = {
  keyword: '#f92672', string: '#a6e22e', comment: '#8b93a0', number: '#ae81ff',
  title: '#e6db74', type: '#66d9ef', builtIn: '#66d9ef', attr: '#f92672',
  meta: '#fd971f', operator: '#dcdfe5', punctuation: '#dcdfe5',
}
// Chinese comments use a sans-serif face: the generic monospace font on Windows draws them in Song type.
const CODE_FONT = "'JetBrains Mono','Cascadia Code','Cascadia Mono','SFMono-Regular',Consolas,Menlo,'Microsoft YaHei','PingFang SC','Noto Sans CJK SC',monospace"
const LABEL_FONT = "'PingFang SC','Microsoft YaHei',sans-serif"

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const cardHtml = (lines: readonly string[], lang: string | undefined, picture: boolean) => {
  const label = lang?.trim() ?? ''
  const bar = label
    ? `<div style="padding:6px 12px;border-bottom:1px solid ${CARD.border};background:${CARD.bar};color:${CARD.label};font-family:${LABEL_FONT};font-size:13px;line-height:1.6;">${escapeHtml(label)}</div>`
    : ''
  // A picture has a fixed width and cannot be scrolled sideways.
  const size = picture ? `width:${IMAGE_WIDTH}px;margin:0;` : 'max-width:100%;margin:1em 0;'
  const flow = picture ? 'white-space:pre-wrap;overflow-wrap:anywhere;' : 'white-space:pre;overflow-x:auto;overflow-wrap:normal;'
  return `<figure data-code-block="${escapeHtml(label)}" style="${size}box-sizing:border-box;padding:0;overflow:hidden;border:1px solid ${CARD.border};border-radius:10px;background:${CARD.background};color:${CARD.text};font-family:${CODE_FONT};font-size:${picture ? 15 : 14}px;line-height:1.7;text-align:left;letter-spacing:0;word-spacing:normal;">${bar}<pre style="margin:0;padding:12px;border-radius:0;background:transparent;color:inherit;font:inherit;${flow}word-break:normal;tab-size:${CODE_TAB_SIZE};">${lines.join('\n')}</pre></figure>`
}

/** A code block as shown in the preview: highlighted, with the language in its title bar. */
export const renderCodeCardHtml = (code: string, lang?: string) =>
  cardHtml(highlightCode(code, lang, TOKENS).lines, lang, false)

// Cuts one highlighted line into pieces that hold the given numbers of characters.
const cutHighlightedLine = (html: string, lengths: readonly number[]) => {
  const pieces: string[] = []
  const open: string[] = []
  let piece = ''
  let room = lengths[0] ?? Infinity
  const nextPiece = () => {
    pieces.push(piece + '</span>'.repeat(open.length))
    piece = open.join('')
    room = lengths[pieces.length] ?? Infinity
  }
  for (const [token] of html.matchAll(/<span[^>]*>|<\/span>|&(?:[a-z]+|#x?[\da-f]+);|[^<&]+|[<&]/gi)) {
    if (token.startsWith('<span')) {
      open.push(token)
      piece += token
    } else if (token === '</span>') {
      open.pop()
      piece += token
    } else if (token.length > 1 && token.startsWith('&') && token.endsWith(';')) {
      if (room < 1) nextPiece()
      piece += token
      room -= 1
    } else {
      let text = token
      while (text.length > room) {
        piece += text.slice(0, room)
        text = text.slice(room)
        nextPiece()
      }
      piece += text
      room -= text.length
    }
  }
  pieces.push(piece + '</span>'.repeat(open.length))
  return pieces
}

// Highlighted rows of the picture: long lines continue on the following row.
const codeRows = (code: string, lang?: string) => {
  const lines = highlightCode(code, lang, TOKENS).lines
  return code.split('\n').flatMap((line, index) => {
    const rows = wrapLine(line)
    const html = lines[index] ?? escapeHtml(line)
    return rows.length > 1 ? cutHighlightedLine(html, rows.map((row) => row.length)) : [html]
  })
}

const renderCodePage = async (rows: readonly string[], lang?: string) => {
  const holder = document.createElement('div')
  holder.setAttribute('aria-hidden', 'true')
  holder.style.cssText = 'position:fixed;left:-99999px;top:0;pointer-events:none;'
  holder.innerHTML = cardHtml(rows, lang, true)
  const target = holder.firstElementChild as HTMLElement
  document.body.append(holder)
  try {
    // A substituted font can wrap the preformatted rows again. Cap the
    // physical canvas height if browser layout needs more room than expected.
    const height = Math.max(1, Math.ceil(target.getBoundingClientRect().height))
    const scale = Math.min(2, 4096 / height)
    const canvas = await html2canvas(target, { scale, backgroundColor: null, logging: false })
    const image = canvas.toDataURL('image/png')
    if (!image.startsWith('data:image/png;base64,')) throw new Error('代码截图生成失败，请重试。')
    return image
  } finally {
    holder.remove()
  }
}

/** Pictures of each code block, highlighted for its language. Long blocks continue on further pictures. */
export const renderCodeImages = async (
  codes: readonly string[],
  languages: readonly (string | undefined)[] = [],
): Promise<string[][]> => {
  const images: string[][] = []
  const seen = new Set<string>()
  for (const [index, code] of codes.entries()) {
    const rows = codeRows(code, languages[index])
    const pages: string[] = []
    for (let i = 0; i < rows.length; i += LINES_PER_PAGE) {
      const image = await renderCodePage(rows.slice(i, i + LINES_PER_PAGE), languages[index])
      pages.push(uniquePngSource(image, seen))
    }
    images.push(pages)
  }
  return images
}
