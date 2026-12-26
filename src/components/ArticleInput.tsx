import { useLayoutEffect, useRef, type ClipboardEvent, type RefObject } from 'react'
import { importRichPaste } from '../lib/richPaste'
import { insertRichIntoMarkdown, resolveArticleImageSource } from '../lib/richArticle'
import { extractImageReferences } from '../lib/markdown'
import { loadMarkdownBundle } from '../lib/markdownFiles'
import { renderSourceMarkdownHtml, type ImageSourceMap } from '../lib/renderers'

export type ArticleSource = { format: 'markdown' | 'formatted-markdown' | 'html'; value: string }

interface Props {
  source: ArticleSource
  example: boolean
  imageSources: ImageSourceMap
  revision: RefObject<number>
  onChange: (source: ArticleSource) => void
  onNotice: (message: string | null) => void
  onReading: (reading: boolean) => void
}

// Some source editors put syntax-coloured Markdown in a pre/div as text/html.
// In that case the plain representation contains the actual article structure.
const markdownBlock = /^(?:#{1,6}\s|>\s|[-*+]\s|\d+[.)]\s|\x60{3}|~~~|<figure\b|<svg\b)|!?\[[^\]\n]+\]\(|\*\*[^\n]+\*\*/im
const articleMarkup = /<(?:h[1-6]|blockquote|figure|figcaption|img|svg|table|ol|ul|strong|em|b|i|a|hr)\b/i
const htmlSource = /^\s*(?:<!doctype\s+html[^>]*>\s*)?<(?:html|body|article|section|main|div|h[1-6]|p|blockquote|figure|svg|img)\b/i

function selectionIn(editor: HTMLElement) {
  const selection = editor.ownerDocument.getSelection()
  if (selection?.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) {
    return selection.getRangeAt(0).cloneRange()
  }
  const end = document.createRange()
  end.selectNodeContents(editor)
  end.collapse(false)
  return end
}

function insertFragment(editor: HTMLElement, range: Range, fragment: DocumentFragment) {
  const selection = editor.ownerDocument.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  // The native editing command splits paragraphs and records a single undo step.
  if (typeof document.execCommand === 'function') {
    const template = document.createElement('template')
    template.content.append(fragment.cloneNode(true))
    if (document.execCommand('insertHTML', false, template.innerHTML)) return
  }
  range.deleteContents()
  const last = fragment.lastChild
  range.insertNode(fragment)
  if (last) range.setStartAfter(last)
  range.collapse(true)
  selection?.removeAllRanges()
  selection?.addRange(range)
}

// Clipboards can offer Markdown plus local picture files without any HTML.
async function readArticle(html: string, markdown: string, files: File[]) {
  if (html || !markdown || !files.length) return importRichPaste(html, { imageFiles: files })
  const bundle = await loadMarkdownBundle([new File([markdown], '粘贴.md'), ...files])
  const template = document.createElement('template')
  template.innerHTML = renderSourceMarkdownHtml(markdown, bundle.imageSources)
  const used = new Set(extractImageReferences(markdown).map(url => resolveArticleImageSource(url, bundle.imageSources)))
  for (const file of files) {
    const src = bundle.imageSources[file.name]
    if (!src || used.has(src)) continue
    const img = document.createElement('img')
    img.src = src
    img.alt = file.name
    template.content.append(img)
  }
  const result = await importRichPaste(template.innerHTML)
  if (result && bundle.unresolvedImageReferences.length) {
    result.warnings.push('仍缺少配图：' + bundle.unresolvedImageReferences.join('、'))
  }
  return result
}

export function ArticleInput({ source, example, imageSources, revision, onChange, onNotice, onReading }: Props) {
  const richEditor = useRef<HTMLDivElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const caret = useRef<number | null>(null)

  useLayoutEffect(() => {
    const editor = richEditor.current
    if (source.format === 'html' && editor && editor.innerHTML !== source.value) {
      editor.innerHTML = source.value
      editor.focus()
      const range = document.createRange()
      range.selectNodeContents(editor)
      range.collapse(false)
      const selection = document.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    if (textarea.current && caret.current !== null) {
      textarea.current.focus()
      textarea.current.setSelectionRange(caret.current, caret.current)
      caret.current = null
    }
  }, [source])

  const paste = async (event: ClipboardEvent<HTMLTextAreaElement | HTMLDivElement>) => {
    const target = event.currentTarget
    const input = target instanceof HTMLTextAreaElement ? target : null
    const html = event.clipboardData.getData('text/html')
    const md = event.clipboardData.getData('text/markdown')
    const plain = event.clipboardData.getData('text/plain') || md
    const files = Array.from(event.clipboardData.files ?? []).filter(file => file.type.startsWith('image/'))
    if (!files.length) {
      for (const item of Array.from(event.clipboardData.items ?? [])) {
        const file = item.kind === 'file' && item.getAsFile()
        if (file && file.type.startsWith('image/')) files.push(file)
      }
    }
    if (!html && !plain && !files.length) return
    const replaceExample = example && input && input.selectionStart === input.selectionEnd
    const start = input && !replaceExample ? input.selectionStart : 0
    const end = input && !replaceExample ? input.selectionEnd : source.value.length
    const range = input ? null : selectionIn(target)
    const isWhole = input ? start === 0 && end === source.value.length
      : !target.textContent && !target.querySelector('img') || (
        range && !range.collapsed && range.toString() === target.textContent &&
        range.cloneContents().querySelectorAll('img').length === target.querySelectorAll('img').length
      )
    let fallback = md || plain
    const markup = htmlSource.test(fallback) && (!html || !articleMarkup.test(html)) ? fallback
      : (articleMarkup.test(html) || (!md && !markdownBlock.test(plain))) ? html : ''
    // Let the textarea perform ordinary edits so native paste/undo keeps working.
    if (input && !replaceExample && !markup && !md && !files.length &&
      !(isWhole && markdownBlock.test(fallback))) return
    event.preventDefault()
    const ticket = ++revision.current

    try {
      if (markup || files.length) {
        onReading(true)
        onNotice('正在读取粘贴内容…')
        const imported = await readArticle(markup, fallback, files)
        if (ticket !== revision.current) return
        if (imported) {
          if (range) {
            const fragment = document.createElement('template')
            fragment.innerHTML = imported.html
            insertFragment(target, range, fragment.content)
            onChange({ format: 'html', value: target.innerHTML })
          } else {
            const value = input && !isWhole
              ? insertRichIntoMarkdown(source.value, start, end, imported.html, imageSources)
              : imported.html
            onChange({ format: 'html', value })
          }
          onNotice(['已载入富文本，可继续编辑或复制到发布平台。', ...imported.warnings].join(' '))
          return
        }
      }
    } catch (error) {
      if (ticket !== revision.current) return
      onNotice(error instanceof Error ? error.message : '读取富文本失败，请重新粘贴。')
      return
    } finally {
      if (ticket === revision.current) onReading(false)
    }
    if (!fallback) {
      onNotice('剪贴板中没有可导入的正文或图片。')
      return
    }
    onNotice(null)
    fallback = fallback.replace(/\r\n?/g, '\n')
    if (input || isWhole) {
      const value = input ? source.value.slice(0, start) + fallback + source.value.slice(end) : fallback
      caret.current = (input ? start : 0) + fallback.length
      const formatted = isWhole ? !!md || markdownBlock.test(fallback) : source.format === 'formatted-markdown'
      onChange({ format: formatted ? 'formatted-markdown' : 'markdown', value })
    } else if (range) {
      const fragment = document.createDocumentFragment()
      fallback.split('\n').forEach((line, index) => {
        if (index) fragment.append(document.createElement('br'))
        fragment.append(line)
      })
      insertFragment(target, range, fragment)
      onChange({ format: 'html', value: target.innerHTML })
    }
  }

  if (source.format === 'html') {
    return <div ref={richEditor} className="editor rich-editor" role="textbox"
      aria-label="富文本输入" aria-multiline="true" contentEditable suppressContentEditableWarning
      onDrop={event => event.preventDefault()}
      onPaste={paste} onInput={event => onChange({ format: 'html', value: event.currentTarget.innerHTML })} />
  }
  return <textarea ref={textarea} className="editor" aria-label="Markdown 输入" value={source.value}
    spellCheck={false} onPaste={paste}
    onChange={event => onChange({ ...source, value: event.target.value })} />
}
