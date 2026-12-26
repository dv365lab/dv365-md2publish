import { uniquePngSource } from './pngSources'
import html2canvas from 'html2canvas-pro'
import type { TableContent } from './markdown'
import { buildRenderNodes, renderInlineHtml, type RenderNode } from './renderers'
import { columnWidths as widthsOf, getColumnStyle, tableImageWidth, type ColumnWidths, type TableColumnWidths } from './tableColumns'
import { articleStyles, articleTable, inlineCss } from './articleTypography'

export type TablePayload = {
  header: string[]
  rows: string[][]
} & Partial<TableContent>

export const extractTables = (nodes: RenderNode[]): TablePayload[] =>
  nodes
    .filter((node): node is Extract<RenderNode, { type: 'table' }> => node.type === 'table')
    .map((node) => ({
      header: node.header,
      rows: node.rows,
      headerContent: node.headerContent,
      rowsContent: node.rowsContent,
    }))

export const extractTablesFromMarkdown = (markdown: string, platform: 'zsxq' | 'wechat') =>
  extractTables(buildRenderNodes(markdown, platform))

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const cellStyle = inlineCss({ ...articleTable.td, textAlign: 'left' })
const headerStyle = inlineCss({ ...articleTable.th, textAlign: 'left' })
const sidePadding = 6

const renderTableMarkup = (table: TablePayload, columnWidths?: ColumnWidths) => {
  const widths = widthsOf([table.header, ...table.rows], columnWidths)
  return `
<table style="${inlineCss(articleTable.table)}">
    <thead>
      <tr>
        ${table.header
          .map(
            (cell, columnIndex) =>
              `<th style="${headerStyle}${getColumnStyle(cell, widths[columnIndex])}">${table.headerContent?.[columnIndex] ? renderInlineHtml(table.headerContent[columnIndex]) : escapeHtml(cell)}</th>`,
          )
          .join('')}
      </tr>
    </thead>
    <tbody>
      ${table.rows
        .map(
          (row, rowIndex) =>
            `<tr>${row
              .map(
                (cell, columnIndex) =>
                  `<td style="${cellStyle}${getColumnStyle(table.header[columnIndex] ?? '', widths[columnIndex])}">${table.rowsContent?.[rowIndex]?.[columnIndex] ? renderInlineHtml(table.rowsContent[rowIndex][columnIndex]) : escapeHtml(cell)}</td>`,
              )
              .join('')}</tr>`,
        )
        .join('')}
    </tbody>
  </table>`.trim()
}

export const buildTableHtml = (table: TablePayload, columnWidths?: ColumnWidths) => `
<div style="padding:0 ${sidePadding}px;background:#ffffff;">
  ${renderTableMarkup(table, columnWidths)}
</div>`.trim()

export const buildAllTablesHtml = (tables: TablePayload[], columnWidths?: TableColumnWidths) => `
<div style="padding:16px;background:#ffffff;${inlineCss(articleStyles().body)}">
  ${tables
    .map(
      (table, index) => `
  <div style="${index > 0 ? 'margin-top:24px;' : ''}">
    ${tables.length > 1 ? `<div style="margin-bottom:8px;color:#6b7280;font-size:13px;font-weight:600;">表格 ${index + 1}</div>` : ''}
    ${renderTableMarkup(table, columnWidths?.[index])}
  </div>`,
    )
    .join('')}
</div>`.trim()

const renderTableCanvas = async (table: TablePayload, columnWidths?: ColumnWidths) => {
  const holder = document.createElement('div')
  holder.innerHTML = buildTableHtml(table, columnWidths)
  holder.style.position = 'fixed'
  holder.style.left = '-99999px'
  holder.style.top = '0'
  const columns = Math.max(table.header.length, ...table.rows.map(row => row.length))
  const layoutWidth = tableImageWidth(columns)
  holder.style.width = layoutWidth + 'px'
  holder.style.pointerEvents = 'none'
  document.body.appendChild(holder)

  try {
    const target = holder.firstElementChild as HTMLElement | null
    if (!target) {
      throw new Error('无法创建表格截图节点')
    }

    await document.fonts?.ready
    // Auto table layout can expand beyond the target for an unbreakable ID.
    // Include the overflowing edge (and the outer padding) in the actual PNG.
    const tableWidth = target.querySelector('table')!.getBoundingClientRect().width
    const width = Math.ceil(Math.max(layoutWidth, tableWidth + sidePadding * 2, target.scrollWidth))
    return await html2canvas(target, {
      width,
      backgroundColor: '#ffffff',
      scale: 2,
      useCORS: true,
      logging: false,
    })
  } finally {
    holder.remove()
  }
}

export const renderTableAsDataUrl = async (table: TablePayload, columnWidths?: ColumnWidths) => {
  const canvas = await renderTableCanvas(table, columnWidths)
  return canvas.toDataURL('image/png')
}

export const renderTablesAsDataUrls = async (tables: TablePayload[], columnWidths?: TableColumnWidths) => {
  const images: string[] = []
  const seen = new Set<string>()

  for (const [index, table] of tables.entries()) {
    const image = await renderTableAsDataUrl(table, columnWidths?.[index])
    images.push(uniquePngSource(image, seen))
  }

  return images
}

export const copyTableAsImage = async (table: TablePayload, columnWidths?: ColumnWidths) => {
  const canvas = await renderTableCanvas(table, columnWidths)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) {
    throw new Error('表格图片生成失败')
  }

  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}
