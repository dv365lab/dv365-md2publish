import { describe, expect, it } from 'vitest'
import { defaultColumnWidths, tableImageWidth } from './tableColumns'
import { buildTableHtml, extractTablesFromMarkdown } from './tableImage'

describe('buildTableHtml', () => {
  it.each(['zsxq', 'wechat'] as const)(
    'retains bold table cells and filters footnotes in %s table images',
    (platform) => {
      const [table] = extractTablesFromMarkdown(
        '| **字段**[^header] | 内容 |\n| --- | --- |\n| **RC，根复合体。 **[^1] | **1 < 2 & 3 > 2**[^source] |',
        platform,
      )
      const html = buildTableHtml(table)
      const container = document.createElement('div')
      container.innerHTML = html
      const boldTexts = Array.from(container.querySelectorAll('strong'), (node) => node.textContent?.trim())

      expect(boldTexts).toEqual(['字段', 'RC，根复合体。', '1 < 2 & 3 > 2'])
      expect(container.textContent).not.toMatch(/\[\^[^\]]+\]/u)
      expect(container.textContent).not.toContain('**')
      expect(html).toContain('1 &lt; 2 &amp; 3 &gt; 2')
    },
  )

  it('keeps horizontal padding without adding vertical whitespace to table images', () => {
    const result = buildTableHtml({
      header: ['字段', '内容'],
      rows: [['平台', '知识星球']],
    })

    const article = new DOMParser().parseFromString(result, 'text/html')
    const wrapper = article.body.firstElementChild as HTMLElement
    expect(wrapper.style.paddingTop).toBe('0px')
    expect(wrapper.style.paddingLeft).toBe('6px')
    expect(article.querySelector('table')?.style.fontSize).toBe('16px')
    expect(article.querySelector('td')?.style.overflowWrap).toBe('anywhere')
    expect(tableImageWidth(2)).toBe(432)
    expect(tableImageWidth(3)).toBe(432)
    expect(tableImageWidth(5)).toBe(720)
  })

  it('uses default or adjusted column widths in exported images, keeping IDs on one line', () => {
    const table = {
      header: ['ID', 'Test Point'],
      rows: [['EX-L01', 'exclusive burst']],
    }

    const defaultHtml = buildTableHtml(table)
    const adjustedHtml = buildTableHtml(table, [30, 70])
    const [id, point] = defaultColumnWidths([table.header, ...table.rows])

    expect(defaultHtml).toContain(`width:${id}%;white-space:nowrap;`)
    expect(defaultHtml).toContain(`width:${point}%;`)
    expect(defaultHtml).toContain('>EX-L01</td>')
    expect(adjustedHtml).toContain('width:30%;white-space:nowrap;')
    expect(adjustedHtml).toContain('width:70%;')
  })
})
