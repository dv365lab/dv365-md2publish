import { Fragment, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { chineseEndingIndex, endingStyle, wechatArticleHtml, wechatWrapping } from '../lib/wechatTypography'
import type { InlineContent, ListBlock } from '../lib/markdown'
import { normalizeQuote, type Platform, type RenderNode } from '../lib/renderers'
import { articleStyles, articleTable, headingBlockStyle } from '../lib/articleTypography'
import { headingParts } from '../lib/articleHeadings'
import { renderCodeCardHtml } from '../lib/codeImage'
import { columnWidths, isIdColumn, MIN_COLUMN_WIDTH, resizeColumn, type TableColumnWidths } from '../lib/tableColumns'

type ArticlePreviewProps = {
  nodes: RenderNode[]
  platform: Platform
  className?: string
  style?: CSSProperties
  testId?: string
  tableColumnWidths?: TableColumnWidths
  /** Receives the new widths of a table, or nothing when its default widths are restored. */
  onTableColumnWidthsChange?: (tableIndex: number, widths?: number[]) => void
}

function ColumnWidthInput({ label, value, max, onCommit }: {
  label: string
  value: number
  max: number
  onCommit: (width: number) => void
}) {
  // Keep unfinished digits on screen: "4" on the way to "40" is not a width yet.
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      type="number"
      min={MIN_COLUMN_WIDTH}
      max={max}
      step="1"
      aria-label={label}
      value={draft ?? value}
      onChange={(event) => {
        const text = event.currentTarget.value
        const width = Number(text)
        const valid = text !== '' && width >= MIN_COLUMN_WIDTH && width <= max
        setDraft(valid ? null : text)
        if (valid) onCommit(width)
      }}
      onBlur={() => setDraft(null)}
    />
  )
}

function ColumnWidthControls({ headers, widths, adjusted, onChange }: {
  headers: readonly string[]
  widths: readonly number[]
  adjusted: boolean
  onChange: (widths?: number[]) => void
}) {
  return (
    <details className="article-table-width-controls">
      <summary>调整列宽</summary>
      <div className="article-table-width-fields">
        {headers.map((header, column) => {
          const name = header || `第 ${column + 1} 列`
          return (
            <label key={column}>
              <span>{name}</span>
              <ColumnWidthInput
                label={`${name} 列宽 (%)`}
                value={widths[column]}
                max={100 - MIN_COLUMN_WIDTH * (widths.length - 1)}
                onCommit={(width) => onChange(resizeColumn(widths, column, width))}
              />
              <span>%</span>
            </label>
          )
        })}
        <button type="button" disabled={!adjusted} onClick={() => onChange()}>恢复默认</button>
      </div>
      <p className="article-table-width-hint">各列合计 100%。修改一列后，其余各列按比例让出或补足宽度。</p>
    </details>
  )
}

const typography = articleStyles()

function paragraphText(text: string, keepEnding: boolean) {
  const index = keepEnding ? chineseEndingIndex(text) : -1
  return index < 0 ? text : <>{text.slice(0, index)}<span style={endingStyle}>{text.slice(index)}</span></>
}

const renderInlineContent = (content: InlineContent[], wechat = false): ReactNode[] =>
  content.map((part, index) => {
    const value = part.type === 'link' ? (
      <a href={part.url} style={typography.link}>
        {part.content ? renderInlineContent(part.content) : part.text}
      </a>
    ) : part.inlineCode ? <code style={typography.inlineCode}>{part.inlineCode}</code>
      : paragraphText(part.value, wechat && index === content.length - 1)
    return part.bold
      ? <strong key={index} style={typography.strong}>{value}</strong>
      : <span key={index}>{value}</span>
  })

const renderQuote = (node: Extract<RenderNode, { type: 'quote' }>, key: string, wechat: boolean) => {
  const typography = articleStyles(false, wechat ? 'wechat' : 'zsxq')
  return (
    <blockquote key={key} className="article-block article-quote" style={typography.quote}>
      {node.calloutLabel ? (
        <strong style={{ ...typography.calloutLabel, display: 'block' }}>{node.calloutLabel}</strong>
      ) : null}
      {node.lines.map((line, lineIndex) => (
        <p key={`${key}-${lineIndex}`} style={{ ...typography.quoteText, ...(wechat && wechatWrapping), margin: lineIndex ? '8px 0 0' : '0' }}>
          {node.content?.[lineIndex] ? renderInlineContent(node.content[lineIndex], wechat) : paragraphText(line, wechat)}
        </p>
      ))}
    </blockquote>
  )
}

const renderList = (list: ListBlock, key: string, wechat: boolean, nested = false): ReactNode => {
  const Tag = list.ordered ? 'ol' : 'ul'
  const typography = articleStyles(false, wechat ? 'wechat' : 'zsxq')

  return (
    <Tag key={key} className="article-list" style={{ ...(nested ? typography.nestedList : typography.list), ...(wechat && wechatWrapping) }}
      start={list.ordered ? list.start : undefined}>
      {list.items.map((item, itemIndex) => (
        <li key={`${key}-${itemIndex}`} style={itemIndex === list.items.length - 1 ? { ...typography.item, margin: '0' } : typography.item}>
          {item.blocks.map((child, childIndex) => {
            const childKey = `${key}-${itemIndex}-child-${childIndex}`
            if (child.type === 'list') return renderList(child, childKey, wechat, true)
            if (child.type === 'quote') {
              return renderQuote({ type: 'quote', ...normalizeQuote(child.content) }, childKey, wechat)
            }
            return childIndex === 0
              ? <span key={childKey}>{renderInlineContent(child.content, wechat)}</span>
              : <p key={childKey} className="article-paragraph" style={{ margin: '8px 0 0' }}>{renderInlineContent(child.content, wechat)}</p>
          })}
        </li>
      ))}
    </Tag>
  )
}

export function ArticlePreview({
  nodes,
  platform,
  className,
  style,
  testId,
  tableColumnWidths,
  onTableColumnWidthsChange,
}: ArticlePreviewProps) {
  let tableIndex = 0
  const wechat = platform === 'wechat'
  const typography = articleStyles(false, platform)
  const previewNodes = useMemo(() => !wechat ? nodes : nodes.map(node =>
    node.type === 'richBlock' ? { ...node, html: wechatArticleHtml(node.html, 'preview') } : node
  ), [nodes, wechat])

  return (
    <div
      className={[className, `article-output-${platform}`].filter(Boolean).join(' ')}
      style={{ ...typography.body, ...(wechat && wechatWrapping), ...style }}
      data-testid={testId}
    >
      {previewNodes.map((node, index) => {
        const key = `${node.type}-${index}`

        switch (node.type) {
          case 'richBlock':
            // Rich article nodes contain only HTML from the shared paste sanitizer.
            return (
              <Fragment key={key}>
                {onTableColumnWidthsChange ? node.tables?.map((table) => (
                  <ColumnWidthControls
                    key={table.index}
                    headers={table.headers}
                    widths={table.widths}
                    adjusted={tableColumnWidths?.[table.index] !== undefined}
                    onChange={(widths) => onTableColumnWidthsChange(table.index, widths)}
                  />
                )) : null}
                <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: node.html }} />
              </Fragment>
            )
          case 'heading': {
            const Heading = `h${node.level}` as const
            return (
              <Heading
                key={key}
                className={`article-block article-heading article-heading-${node.level}`}
                style={headingBlockStyle(node.level)}
              >
                {headingParts(node.text).map(({ value, keepTogether }, i) =>
                  keepTogether ? <span key={i} style={{ whiteSpace: 'nowrap' }}>{value}</span> : value
                )}
              </Heading>
            )
          }
          case 'paragraph':
            return (
              <p key={key} className="article-block article-paragraph" style={{ ...typography.paragraph, ...(wechat && wechatWrapping) }}>
                {node.content ? renderInlineContent(node.content, wechat) : paragraphText(node.text, wechat)}
              </p>
            )
          case 'list':
            return renderList(node, key, wechat)
          case 'quote':
            return renderQuote(node, key, wechat)
          case 'code':
            return (
              <div key={key} className="article-block article-code">
                <div style={typography.codeLabel}>
                  {node.label}
                  {node.trailingColon ? '：' : ''}
                </div>
                <div dangerouslySetInnerHTML={{ __html: renderCodeCardHtml(node.code, node.lang) }} />
              </div>
            )
          case 'thematicBreak':
            return <hr key={key} style={typography.divider} />
          case 'image':
            return (
              <figure key={key} className="article-block article-image" style={typography.figure}>
                <img
                  src={node.src}
                  alt={node.alt}
                  style={{ display: 'block', maxWidth: '100%', width: 'auto', height: 'auto', margin: '0 auto' }}
                />
                {node.caption === false ? null : <figcaption style={typography.caption}>{node.alt}</figcaption>}
              </figure>
            )
          case 'table': {
            const currentTableIndex = tableIndex++
            const adjusted = tableColumnWidths?.[currentTableIndex]
            const widths = columnWidths([node.header, ...node.rows], adjusted)
            const columnStyle = (columnIndex: number, header = false): CSSProperties => ({
              ...(header ? articleTable.th : articleTable.td),
              textAlign: 'left',
              width: `${widths[columnIndex]}%`,
              ...(isIdColumn(node.header[columnIndex] ?? '') ? { whiteSpace: 'nowrap', wordBreak: 'normal' } : {}),
            })

            return (
              <div key={key} className="article-block">
                {onTableColumnWidthsChange ? (
                  <ColumnWidthControls
                    headers={node.header}
                    widths={widths}
                    adjusted={adjusted !== undefined}
                    onChange={(next) => onTableColumnWidthsChange(currentTableIndex, next)}
                  />
                ) : null}
                <div className="article-table-wrap">
                  <table className="article-table" style={articleTable.table}>
                    <thead>
                      <tr>
                        {node.header.map((cell, cellIndex) => (
                          <th key={`${key}-head-${cellIndex}`} style={columnStyle(cellIndex, true)}>{node.headerContent?.[cellIndex] ? renderInlineContent(node.headerContent[cellIndex]) : cell}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {node.rows.map((row, rowIndex) => (
                        <tr key={`${key}-row-${rowIndex}`}>
                          {row.map((cell, cellIndex) => (
                            <td key={`${key}-cell-${rowIndex}-${cellIndex}`} style={columnStyle(cellIndex)}>{node.rowsContent?.[rowIndex]?.[cellIndex] ? renderInlineContent(node.rowsContent[rowIndex][cellIndex]) : cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          }
          default:
            return null
        }
      })}
    </div>
  )
}
