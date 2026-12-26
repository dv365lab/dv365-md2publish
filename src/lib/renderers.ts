import { parseFenceInfo, parseLineMarkers, type LineDecorations } from './codeMeta'
import { headingLevel, headingParts, type HeadingLevel } from './articleHeadings'
import { articleStyles, articleTable, headingBlockStyle, inlineCss } from './articleTypography'
import { diagramKey, parseMarkdown, type InlineContent, type ListItemBlock, type TableContent } from './markdown'
import { buildRichArticleNodes, renderWechatRichHtml, resolveArticleImageSource, type RichArticleBlock } from './richArticle'
export { buildRichArticleNodes, buildRichArticleViews, layoutRichTables, renderSourceMarkdownHtml, insertRichIntoMarkdown } from './richArticle'

export type Platform = 'zsxq' | 'wechat'
export type ImageSourceMap = Readonly<Record<string, string>>

export type RenderNode =
  | RichArticleBlock
  | { type: 'heading'; text: string; level: HeadingLevel }
  | { type: 'paragraph'; text: string; content?: InlineContent[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItemBlock[] }
  | { type: 'quote'; lines: string[]; content?: InlineContent[][]; calloutLabel?: string; continued?: boolean }
  | {
      type: 'code'
      label: string
      /** Code with inline `[!code …]` markers removed. */
      code: string
      trailingColon: boolean
      /** Language without fence options, e.g. `sv` for ```sv:42. */
      lang?: string
      /** Displayed number of this node's first line. */
      startLine?: number
      decorations?: LineDecorations
      /** True when any line of the block is marked `focus`; other lines are dimmed. */
      focus?: boolean
      /** Set on split chunks: last line number and widest line of the whole block, so chunks share gutter width and font size. */
      blockEndLine?: number
      maxLineWidth?: number
      /** Set on split chunks: whole-block source and first line, for highlighting with full context. */
      blockCode?: string
      blockStartLine?: number
    }
  | { type: 'thematicBreak'; marker: string }
  | {
      type: 'image'; title: string; metaLabel: string; urlLabel: string; alt: string; url: string; src: string
      /** Set on rendered diagrams, which have no caption or source address. */
      caption?: false
    }
  | ({ type: 'table'; header: string[]; rows: string[][] } & Partial<TableContent>)

const styles = articleStyles()

// Quill reads the size from an inline element and the line height from the
// paragraph. Keep the CSS as well for editors that ignore these classes.
const quillLineClass = (height: string) => 'ql-line-height-' + height.replace('.', '_')
const quillRun = (html: string, style: Record<string, string>, tag: 'strong' | 'span' = 'span') => {
  const { fontFamily, fontSize, color, fontWeight } = style
  const typography = { fontFamily, fontSize, color, ...(fontWeight ? { fontWeight } : {}) }
  return `<${tag} class="ql-size-${fontSize}" style="${inlineCss(typography)}">${html}</${tag}>`
}

const calloutLabels: Record<string, string> = {
  NOTE: '说明',
  TIP: '提示',
  IMPORTANT: '重要提示',
  WARNING: '注意',
  CAUTION: '警告',
}

const inlineValue = (part: InlineContent) => part.type === 'text' ? part.value : part.text

const sliceInline = (content: InlineContent[], start: number, end = Infinity) => {
  let offset = 0
  return content.flatMap((part) => {
    const value = inlineValue(part)
    const sliced = value.slice(Math.max(0, start - offset), Math.max(0, end - offset))
    offset += value.length
    if (!sliced) return []
    return [part.type === 'text' ? { ...part, value: sliced } : { ...part, text: sliced }]
  })
}

export const normalizeQuote = (source: InlineContent[][]) => {
  const content = source.flatMap((paragraph) => {
    const text = paragraph.map(inlineValue).join('')
    let offset = 0
    return text.split('\n').flatMap((line) => {
      const start = offset + line.length - line.trimStart().length
      const end = offset + line.trimEnd().length
      offset += line.length + 1
      return line.trim() ? [sliceInline(paragraph, start, end)] : []
    })
  })
  const normalizedLines = content.map((line) => line.map(inlineValue).join(''))
  const marker = normalizedLines[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/iu)

  if (!marker) {
    return { lines: normalizedLines, content }
  }

  const firstLine = normalizedLines[0].replace(marker[0], '').trim()
  content[0] = sliceInline(content[0], normalizedLines[0].length - firstLine.length)
  return {
    lines: [firstLine, ...normalizedLines.slice(1)].filter(Boolean),
    content: firstLine ? content : content.slice(1),
    calloutLabel: calloutLabels[marker[1].toUpperCase()],
  }
}

const explicitSectionNumberPattern = /^[一二三四五六七八九十百千万0-9]+[、.．)\]]+\s*/u
const chineseDigits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九']

const toChineseSectionNumber = (value: number) => {
  if (value < 10) {
    return chineseDigits[value]
  }

  if (value === 10) {
    return '十'
  }

  if (value < 100) {
    const tens = Math.floor(value / 10)
    const ones = value % 10
    return `${tens === 1 ? '' : chineseDigits[tens]}十${chineseDigits[ones]}`
  }

  return String(value)
}

const headingTextForPlatform = (
  depth: number,
  text: string,
  sectionNumber: number,
) => {
  if (depth <= 1) {
    return text
  }

  if (depth === 2) {
    return explicitSectionNumberPattern.test(text)
      ? text
      : `${toChineseSectionNumber(sectionNumber)}、${text}`
  }

  return text
}

const codeNode = (rawLang: string, rawCode: string, platform: Platform, meta?: string): RenderNode => {
  const { lang, startLine, highlightLines } = parseFenceInfo(rawLang, meta)
  const { code, decorations, focus } = parseLineMarkers(rawCode, startLine, highlightLines)
  return {
    type: 'code',
    label: lang ? `代码示例（${lang}）` : '代码示例',
    code,
    trailingColon: platform === 'zsxq',
    ...(lang ? { lang } : {}),
    ...(startLine === undefined ? {} : { startLine }),
    ...(Object.keys(decorations).length ? { decorations } : {}),
    ...(focus ? { focus } : {}),
  }
}

export const buildRenderNodes = (
  markdown: string,
  platform: Platform,
  imageSources: ImageSourceMap = {},
  { keepThematicBreaks = false, removeSourceAnnotations = true }: { keepThematicBreaks?: boolean; removeSourceAnnotations?: boolean } = {},
): RenderNode[] => {
  const blocks = parseMarkdown(markdown, { removeNumericCitations: platform === 'wechat', removeSourceAnnotations })
    .filter((block) => keepThematicBreaks || block.type !== 'thematicBreak')
  let sectionNumber = 0

  return blocks.flatMap<RenderNode>((block) => {
    switch (block.type) {
      case 'heading': {
        if (block.depth === 2) {
          sectionNumber += 1
        }

        return {
          type: 'heading',
          level: headingLevel(block.depth),
          text: headingTextForPlatform(block.depth, block.text, sectionNumber),
        }
      }
      case 'paragraph':
        return { type: 'paragraph', text: block.text, content: block.content }
      case 'list':
        return { type: 'list', ordered: block.ordered, start: block.start, items: block.items }
      case 'quote':
        return { type: 'quote', ...normalizeQuote(block.content) }
      case 'code': {
        const diagram = block.lang.toLowerCase() === 'mermaid' && imageSources[diagramKey(block.code)]
        return diagram
          ? { type: 'image', title: '图示', metaLabel: '', urlLabel: '', alt: '图示', url: '', src: diagram, caption: false }
          : codeNode(block.lang, block.code, platform, block.meta)
      }
      case 'image':
        return platform === 'zsxq'
          ? {
              type: 'image',
              title: '[图片]',
              metaLabel: '说明',
              urlLabel: '链接',
              alt: block.alt || '未命名图片',
              url: block.url,
              src: resolveArticleImageSource(block.url, imageSources),
            }
          : {
              type: 'image',
              title: '图片',
              metaLabel: '图注',
              urlLabel: '来源',
              alt: block.alt || '未命名图片',
              url: block.url,
              src: resolveArticleImageSource(block.url, imageSources),
            }
      case 'htmlMedia':
        return buildRichArticleNodes(block.html, imageSources, { removeSourceAnnotations, styleHeadings: false })
      case 'table':
        return { type: 'table', header: block.header, rows: block.rows, headerContent: block.headerContent, rowsContent: block.rowsContent }
      case 'thematicBreak':
        return { type: 'thematicBreak', marker: '---' }
      default:
        return { type: 'paragraph', text: '' }
    }
  })
}

const normalizeBlockSpacing = (blocks: string[]) =>
  blocks
    .map((block) => block.trim())
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const inlineContentToText = (content: InlineContent[]) =>
  content
    .map((part) => {
      if (part.type === 'text') {
        return part.value
      }

      return part.text
    })
    .join('')
    .trim()

const listItemToPlainText = (item: ListItemBlock, depth: number, platform: Platform, clipboard: boolean): string => {
  return item.blocks.map((child, blockIndex) => {
    const indent = '  '.repeat(depth + 1)
    if (child.type === 'paragraph') {
      return `${blockIndex === 0 ? '' : indent}${inlineContentToText(child.content)}`
    }
    if (child.type === 'quote') {
      const quote = normalizeQuote(child.content)
      const prefix = platform === 'wechat' ? '引用：' : clipboard ? '' : '> '
      return [quote.calloutLabel, ...quote.lines.map((line) => `${prefix}${line}`)]
        .filter(Boolean)
        .map((line, index) => `${blockIndex === 0 && index === 0 ? '' : indent}${line}`)
        .join('\n')
    }
    return child.items.map((nestedItem, index) => {
      const marker = child.ordered ? `${child.start + index}. ` : '- '
      const nestedText = listItemToPlainText(nestedItem, depth + 1, platform, clipboard)
      return `${indent}${marker}${nestedText}`
    }).join('\n')
  }).filter(Boolean).join('\n')
}

const renderPlainList = (node: Extract<RenderNode, { type: 'list' }>, platform: Platform, clipboard = false) =>
  node.items
    .map((item, index) => {
      const marker = node.ordered
        ? `${node.start + index}. `
        : platform === 'wechat'
          ? '• '
          : '- '
      return `${marker}${listItemToPlainText(item, 0, platform, clipboard)}`
    })
    .join('\n')

export const renderArticle = (
  markdown: string,
  platform: Platform,
  imageSources: ImageSourceMap = {},
) => {
  const nodes = buildRenderNodes(markdown, platform, imageSources)

  const rendered = nodes.map((node) => {
    switch (node.type) {
      case 'richBlock':
        return node.text
      case 'heading':
        return node.level === 1 ? `【${node.text}】` : node.text
      case 'paragraph':
        return node.text
      case 'list':
        return renderPlainList(node, platform)
      case 'quote':
        return [
          node.calloutLabel,
          ...node.lines.map((line) => (platform === 'zsxq' ? `> ${line}` : `引用：${line}`)),
        ]
          .filter(Boolean)
          .join('\n')
      case 'code': {
        const indented = node.code
          .split('\n')
          .map((line) => (line ? `    ${line}` : ''))
          .join('\n')
        return node.trailingColon ? `${node.label}：\n${indented}` : `${node.label}\n${indented}`
      }
      case 'thematicBreak':
        return node.marker
      case 'image':
        return node.caption === false ? `[${node.title}]` : `${node.title}\n${node.metaLabel}：${node.alt}\n${node.urlLabel}：${node.url}`
      case 'table':
        return [
          node.header.join(' | '),
          node.header.map(() => '---').join(' | '),
          ...node.rows.map((row) => row.join(' | ')),
        ].join('\n')
      default:
        return ''
    }
  })

  return normalizeBlockSpacing(rendered)
}

export const renderClipboardArticle = (
  markdown: string,
  platform: Platform,
  imageSources: ImageSourceMap = {},
) => {
  const nodes = buildRenderNodes(markdown, platform, imageSources)
  return renderClipboardNodesText(nodes, platform)
}

export const renderClipboardNodesText = (nodes: RenderNode[], platform: Platform) => {
  const rendered = nodes.map((node) => {
    switch (node.type) {
      case 'richBlock':
        return node.text
      case 'heading':
        return node.level === 1 ? node.text : node.text
      case 'paragraph':
        return node.text
      case 'list':
        return renderPlainList(node, platform, true)
      case 'quote':
        return [
          node.calloutLabel,
          ...node.lines.map((line) => (platform === 'zsxq' ? line : `引用：${line}`)),
        ]
          .filter(Boolean)
          .join('\n')
      case 'code': {
        const indented = node.code
          .split('\n')
          .map((line) => (line ? `    ${line}` : ''))
          .join('\n')
        return node.trailingColon ? `${node.label}：\n${indented}` : `${node.label}\n${indented}`
      }
      case 'thematicBreak':
        return node.marker
      case 'image':
        return node.caption === false ? `[${node.title}]` : `${node.title}\n${node.metaLabel}：${node.alt}\n${node.urlLabel}：${node.url}`
      case 'table':
        if (platform === 'zsxq') {
          return [
            '表格字段如下：',
            ...node.rows.map((row) =>
              row
                .map((cell, cellIndex) => `${node.header[cellIndex] ?? `第${cellIndex + 1}列`}：${cell}`)
                .join('\n'),
            ),
          ].join('\n\n')
        }

        return [
          node.header.join(' | '),
          node.header.map(() => '---').join(' | '),
          ...node.rows.map((row) => row.join(' | ')),
        ].join('\n')
      default:
        return ''
    }
  })

  return normalizeBlockSpacing(rendered)
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

export const renderInlineHtml = (content: InlineContent[]): string =>
  content
    .map((part) => {
      const html = part.type === 'link'
        ? `<a href="${escapeHtml(part.url)}" style="${inlineCss(styles.link)}">${part.content ? renderInlineHtml(part.content) : escapeHtml(part.text)}</a>`
        : part.inlineCode
          ? `<code style="${inlineCss(styles.inlineCode)}">${escapeHtml(part.inlineCode)}</code>`
          : escapeHtml(part.value)
      return part.bold ? `<strong style="${inlineCss(styles.strong)}">${html}</strong>` : html
    })
    .join('')

const splitInlineContentLines = (content: InlineContent[]): InlineContent[][] => {
  const lines: InlineContent[][] = [[]]
  for (const part of content) {
    if (part.type !== 'text') {
      lines.at(-1)!.push(part)
      continue
    }
    part.value.split('\n').forEach((value, index) => {
      if (index > 0) lines.push([])
      if (value) lines.at(-1)!.push({ ...part, value })
    })
  }
  return lines
}

const renderListHtml = (
  ordered: boolean,
  start: number,
  items: ListItemBlock[],
  platform: Platform,
  depth = 0,
  lastBlock = false,
): string => {
  const tag = ordered ? 'ol' : 'ul'
  const styles = articleStyles(false, platform)
  const startAttribute = ordered && start !== 1 ? ` start="${start}"` : ''
  const listStyle = depth ? styles.nestedList : styles.list
  const listItems = items
    .map((item, index) => {
      const contentHtml = item.blocks.map((child, blockIndex) => {
        if (child.type === 'list') {
          return renderListHtml(child.ordered, child.start, child.items, platform, depth + 1)
        }
        if (child.type === 'quote') {
          const quote = { type: 'quote' as const, ...normalizeQuote(child.content) }
          return renderClipboardQuote(quote, platform)
        }
        const inlineHtml = renderInlineHtml(child.content)
        if (platform === 'wechat') {
          // Give the paste importer one paragraph for the whole inline run,
          // so a bold label and its following punctuation stay together.
          const margin = blockIndex === 0 ? '0' : '8px 0 0'
          return `<p style="${inlineCss({ ...styles.paragraph, margin, padding: '0' })}">${inlineHtml}</p>`
        }
        const paragraphHtml = quillRun(inlineHtml, styles.body)
        return blockIndex === 0 ? paragraphHtml : `<p class="${quillLineClass(styles.body.lineHeight)}" style="${inlineCss({ ...styles.paragraph, margin: '8px 0 0' })}">${paragraphHtml}</p>`
      }).join('')
      const itemStyle = index === items.length - 1 ? { ...styles.item, margin: '0' } : styles.item
      const quillClass = platform === 'zsxq' ? ` class="${quillLineClass(styles.body.lineHeight)}"` : ''
      return `<li${quillClass} style="${inlineCss(itemStyle)}">${contentHtml}</li>`
    })
    .join('')

  return `<${tag}${startAttribute} style="${inlineCss(lastBlock ? { ...listStyle, marginBottom: '0' } : listStyle)}">${listItems}</${tag}>`
}

const wechatCodeFontFamily =
  "'SFMono-Regular','Cascadia Code',Consolas,'Liberation Mono',monospace"

const renderCodeScreenshotHtml = (sources: readonly string[], label: string, blockMargin: string) =>
  sources.map((src, index) => {
    const alt = sources.length > 1 ? `${label}（${index + 1}/${sources.length}）` : label
    const margin = index === sources.length - 1 ? blockMargin : '0'
    return `<figure style="${inlineCss({ ...styles.figure, margin })}"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" style="display:block;width:100%;max-width:100%;height:auto;" /></figure>`
  }).join('')

const renderWechatClipboardCode = (label: string, code: string, images?: readonly string[]) => {
  const boxStyle = `padding:18px 20px;box-sizing:border-box;max-width:100%;overflow-x:auto;border-radius:10px;background-color:#eff3f8;color:#1f2937;font-family:${wechatCodeFontFamily};font-size:14px;line-height:1.65;text-align:left;letter-spacing:normal;word-spacing:normal;tab-size:2;`
  const paragraphStyle = `margin:0;padding:0;color:inherit;font-family:inherit;font-size:inherit;line-height:inherit;white-space:pre-wrap;word-break:break-word;overflow-wrap:break-word;text-align:left;letter-spacing:normal;word-spacing:normal;`
  const body = images?.length
    ? renderCodeScreenshotHtml(images, label, '0')
    : `<section style="${boxStyle}"><p style="${paragraphStyle}">${escapeHtml(code).replace(/\n/g, '<br>')}</p></section>`
  return `<section style="margin:${styles.figure.margin};"><p style="${inlineCss(styles.codeLabel)}">${escapeHtml(label)}</p>${body}</section>`
}

const renderClipboardQuote = (
  node: Extract<RenderNode, { type: 'quote' }>,
  platform: Platform,
) => {
  const lines = node.lines.map((line, index) => node.content?.[index] ? renderInlineHtml(node.content[index]) : escapeHtml(line))
  const styles = articleStyles(false, platform)
  if (platform === 'zsxq') {
    const runs = lines.map(line => quillRun(line, styles.quoteText))
    if (node.calloutLabel) runs.unshift(quillRun(escapeHtml(node.calloutLabel), styles.calloutLabel, 'strong'))
    return `<p class="${quillLineClass(styles.quoteText.lineHeight)}" style="${inlineCss(styles.quote)}">${runs.join('<br>')}</p>`
  }
  const label = node.calloutLabel ? `<p style="${inlineCss(styles.calloutLabel)}">${escapeHtml(node.calloutLabel)}</p>` : ''
  const body = lines.map((line, index) => {
    const style = index === lines.length - 1 ? styles.quoteText : { ...styles.quoteText, marginBottom: '6px' }
    return `<p style="${inlineCss(style)}">${line}</p>`
  }).join('')
  return `<blockquote style="${inlineCss(styles.quote)}">${label}${body}</blockquote>`
}

const renderClipboardHeading = (
  node: Extract<RenderNode, { type: 'heading' }>,
  platform: Platform,
) => {
  const style = headingBlockStyle(node.level)
  const text = headingParts(node.text).map(({ value, keepTogether }) =>
    keepTogether ? `<span style="white-space:nowrap;">${escapeHtml(value)}</span>` : escapeHtml(value)
  ).join('')
  if (platform === 'zsxq') {
    return `<p class="${quillLineClass(style.lineHeight)}" style="${inlineCss(style)}">${quillRun(text, style, 'strong')}</p>`
  }
  const tag = `h${node.level}`
  const { fontFamily, fontWeight, color, fontSize } = style
  return `<${tag} style="${inlineCss(style)}"><strong style="${inlineCss({ fontFamily, fontWeight, color, fontSize })}">${text}</strong></${tag}>`
}

const renderZsxqClipboardCode = (
  label: string,
  code: string,
  trailingColon: boolean,
  blockMargin: string,
  images?: readonly string[],
) => {
  const labelText = `${label}${trailingColon ? '：' : ''}`
  const preStyle = 'padding:18px 20px;box-sizing:border-box;max-width:100%;overflow-x:auto;border-radius:14px;background-color:#eff3f8;font-size:14px;line-height:1.8;white-space:pre-wrap;word-break:break-word;'

  const body = images?.length
    ? renderCodeScreenshotHtml(images, label, blockMargin)
    : `<pre style="margin:${blockMargin};${preStyle}">${escapeHtml(code)}</pre>`
  return `<p class="${quillLineClass(styles.codeLabel.lineHeight)}" style="${inlineCss(styles.codeLabel)}">${quillRun(escapeHtml(labelText), styles.codeLabel, 'strong')}</p>${body}`
}

export const renderClipboardHtml = (
  markdown: string,
  platform: Platform,
  imageSources: ImageSourceMap = {},
  tableImageSources: readonly string[] = [],
  codeImageSources: readonly (readonly string[])[] = [],
) => {
  const nodes = buildRenderNodes(markdown, platform, imageSources)
  return renderClipboardNodesHtml(nodes, platform, tableImageSources, codeImageSources)
}

export const renderClipboardNodesHtml = (
  nodes: RenderNode[],
  platform: Platform,
  tableImageSources: readonly string[] = [],
  codeImageSources: readonly (readonly string[])[] = [],
) => {
  let tableIndex = 0
  let codeIndex = 0
  const styles = articleStyles(false, platform)

  return nodes
    .map((node, nodeIndex) => {
      const lastZsxqBlock = platform === 'zsxq' && nodeIndex === nodes.length - 1

      switch (node.type) {
        case 'richBlock':
          return platform === 'wechat' ? renderWechatRichHtml(node.html) : node.html
        case 'heading':
          return renderClipboardHeading(node, platform)
        case 'paragraph': {
          const lines = node.content
            ? splitInlineContentLines(node.content).map(renderInlineHtml)
            : node.text.split('\n').map(escapeHtml)
          return lines.map((line, index) => {
            const margin = index < lines.length - 1 || lastZsxqBlock ? '0' : styles.paragraph.margin
            const css = inlineCss({ ...styles.paragraph, margin })
            if (platform === 'zsxq') {
              return `<p class="${quillLineClass(styles.body.lineHeight)}" style="${css}">${quillRun(line || '<br>', styles.body)}</p>`
            }
            return `<p style="${css}">${line || '<br>'}</p>`
          }).join('')
        }
        case 'list': {
          return renderListHtml(
            node.ordered,
            node.start,
            node.items,
            platform,
            0,
            lastZsxqBlock,
          )
        }
        case 'quote':
          return renderClipboardQuote(node, platform)
        case 'code': {
          const images = codeImageSources[codeIndex++]
          return platform === 'wechat'
            ? renderWechatClipboardCode(node.label, node.code, images)
            : renderZsxqClipboardCode(node.label, node.code, node.trailingColon, lastZsxqBlock ? '0' : styles.paragraph.margin, images)
        }
        case 'thematicBreak':
          return `<hr style="${inlineCss(styles.divider)}">`
        case 'image':
          return `<figure style="${inlineCss(styles.figure)}"><img src="${escapeHtml(node.src)}" alt="${escapeHtml(node.alt)}" style="display:block;max-width:100%;width:auto;height:auto;margin:0 auto;object-fit:contain;" />${node.caption === false ? '' : `<figcaption style="${inlineCss(styles.caption)}">${escapeHtml(node.alt)}</figcaption>`}</figure>`
        case 'table':
          if (tableImageSources[tableIndex]) {
            const currentTableIndex = tableIndex
            const tableImageSource = tableImageSources[tableIndex]
            tableIndex += 1
            const imageStyle = platform === 'wechat'
              ? 'display:block;width:100%;max-width:100%;height:auto;margin:0 auto;border:1px solid #e5e7eb;border-radius:8px;object-fit:contain;'
              : 'display:block;max-width:100%;width:auto;height:auto;margin:0 auto;object-fit:contain;'
            return `<figure style="${inlineCss(styles.figure)}"><img src="${escapeHtml(tableImageSource)}" alt="表格 ${currentTableIndex + 1}" style="${imageStyle}" /></figure>`
          }

          tableIndex += 1
          return `<table border="1" cellspacing="0" cellpadding="8" style="${inlineCss(articleTable.table)}"><thead><tr>${node.header
            .map(
              (cell, cellIndex) =>
                `<th style="${inlineCss(articleTable.th)}text-align:left;">${node.headerContent?.[cellIndex] ? renderInlineHtml(node.headerContent[cellIndex]) : escapeHtml(cell)}</th>`,
            )
            .join('')}</tr></thead><tbody>${node.rows
            .map(
              (row, rowIndex) =>
                `<tr>${row
                  .map((cell, cellIndex) => `<td style="${inlineCss(articleTable.td)}text-align:left;">${node.rowsContent?.[rowIndex]?.[cellIndex] ? renderInlineHtml(node.rowsContent[rowIndex][cellIndex]) : escapeHtml(cell)}</td>`)
                  .join('')}</tr>`,
            )
            .join('')}</tbody></table>`
        default:
          return ''
      }
    })
    .filter(Boolean)
    .join('')
}
