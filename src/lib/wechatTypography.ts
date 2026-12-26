import { isInsideArtwork } from './articleLayout'
import { articleStyles } from './articleTypography'

// The editor can discard text-wrap:pretty. Keep a short Chinese ending
// together without inserting hard breaks or invisible characters into copy.
export const endingStyle = { whiteSpace: 'nowrap', wordBreak: 'keep-all' } as const
export const wechatWrapping = { textWrap: 'wrap', letterSpacing: '0' } as const

export function chineseEndingIndex(text: string) {
  if (text.length < 18) return -1
  const match = /\p{Script=Han}{4}[。！？；!?][”’」』）】]?\s*$/u.exec(text)
  return match?.index ?? -1
}

function keepEnding(paragraph: HTMLElement) {
  let last = paragraph.lastChild
  while (last instanceof HTMLElement && last.matches('span,strong,b,em,i')) last = last.lastChild
  if (!(last instanceof Text)) return
  const start = chineseEndingIndex(last.data)
  if (start < 0) return
  const ending = document.createElement('span')
  Object.assign(ending.style, endingStyle)
  const tail = last.splitText(start)
  tail.replaceWith(ending)
  ending.append(tail)
}

// Input is already sanitized. Use the same line-break hints for pasted
// Markdown/HTML in the preview and in the final editable WeChat fragment.
export function wechatArticleHtml(html: string, mode: 'preview' | 'clipboard') {
  if (!html.trim()) return ''
  if (mode === 'preview' && !/<p\b/i.test(html)) return html
  const template = document.createElement('template')
  template.innerHTML = html
  for (const p of template.content.querySelectorAll('p')) {
    if (isInsideArtwork(p) || p.style.whiteSpace.startsWith('pre')) continue
    keepEnding(p)
    // The editor's narrower column works better with the font's natural
    // spacing. Rich paste also carries our body tracking on individual runs.
    if (p.style.textWrap === 'pretty') p.style.textWrap = wechatWrapping.textWrap
    for (const run of [p, ...p.querySelectorAll<HTMLElement>('span,strong,b,em,i,a,mark')]) {
      if (run.style.letterSpacing === articleStyles().body.letterSpacing) run.style.letterSpacing = wechatWrapping.letterSpacing
    }
    if (mode === 'clipboard') {
      if (!p.style.padding) p.style.padding = '0'
      if (!p.style.textIndent) p.style.textIndent = '0'
    }
  }
  if (mode === 'preview') return template.innerHTML

  // A native blockquote gets an extra grey bar in the WeChat editor.
  // Keep our original border, padding, nested paragraphs and inline styles.
  for (const quote of template.content.querySelectorAll('blockquote')) {
    if (isInsideArtwork(quote)) continue
    const section = document.createElement('section')
    section.style.cssText = quote.style.cssText
    if (quote.dir) section.dir = quote.dir
    section.append(...Array.from(quote.childNodes))
    quote.replaceWith(section)
  }
  // Set the defaults once per copied part, never constrain a phone to the
  // desktop preview width. This wrapper isn't used for text or image copies.
  const article = document.createElement('section')
  Object.assign(article.style, articleStyles().body, wechatWrapping, {
    margin: '0', padding: '0', maxWidth: '100%', boxSizing: 'border-box',
    fontWeight: '400', textAlign: 'left', textIndent: '0', wordBreak: 'normal',
  })
  article.append(template.content)
  return article.outerHTML
}
