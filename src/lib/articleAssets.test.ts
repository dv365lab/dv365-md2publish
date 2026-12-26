import { describe, expect, it } from 'vitest'
import { chartSeriesNames, findArticleAssets, groupChartBars } from './articleAssets'
import { diagramKey } from './markdown'
import { buildRenderNodes, renderClipboardNodesHtml, renderSourceMarkdownHtml } from './renderers'

const png = 'data:image/png;base64,iVBORw0KGgo='
const chart = 'xychart-beta\n    bar [55.8, 21.3]'
const article = [
  '![封面](C:/Users/me/brain/hero.svg)',
  '',
  '```mermaid',
  chart,
  '```',
  '',
  '````carousel',
  '![架构](file:///C:/Users/me/brain/architecture.svg)',
  '<!-- slide -->',
  '![原理](https://example.com/remote.png)',
  '````',
  '',
  '详见 [intro.md](file:///e:/try/booley/intro.md)。',
].join('\n')

describe('articles written by local AI tools', () => {
  it('shows carousel slides as consecutive pictures', () => {
    const images = buildRenderNodes(article, 'wechat').filter((node) => node.type === 'image')
    expect(images.map((node) => node.alt)).toEqual(['封面', '架构', '原理'])
  })

  it('publishes a prepared Mermaid diagram as a picture without a caption', () => {
    expect(buildRenderNodes(article, 'zsxq').some((node) => node.type === 'code')).toBe(true)

    const nodes = buildRenderNodes(article, 'zsxq', { [diagramKey(chart)]: png })
    expect(nodes.some((node) => node.type === 'code')).toBe(false)
    const html = renderClipboardNodesHtml(nodes.filter((node) => node.type === 'image' && node.src === png), 'zsxq')
    expect(html).toContain(`src="${png}"`)
    expect(html).not.toContain('figcaption')
  })

  it('keeps diagrams and drops links to local files when the Markdown layout is preserved', () => {
    const template = document.createElement('template')
    template.innerHTML = renderSourceMarkdownHtml(article, { [diagramKey(chart)]: png })
    expect(template.content.querySelector(`img[src="${png}"]`)).not.toBeNull()
    expect(template.content.querySelector('pre')).toBeNull()
    expect(template.content.querySelector('a')).toBeNull()
    expect(template.content.textContent).toContain('详见 intro.md。')
  })

  it('names chart series and places overlapping bar series side by side', () => {
    expect(chartSeriesNames('xychart-beta\n  bar [1, 2]\n  bar "优化后" [3, 4]\n  line [5, 6]')).toEqual(['Bar 1', '优化后', 'Line 1'])
    expect(chartSeriesNames('sequenceDiagram\n  bar [1]')).toEqual([])

    const chart = document.createElement('div')
    chart.innerHTML = '<svg><g class="plot"><g class="bar-plot-0"><rect x="10" y="5" width="40" height="90"/></g>'
      + '<g class="bar-plot-1"><rect x="10" y="50" width="40" height="45"/></g></g></svg>'
    groupChartBars(chart, false)
    expect(Array.from(chart.querySelectorAll('rect'), (bar) => [bar.getAttribute('x'), bar.getAttribute('width')]))
      .toEqual([['10', '20'], ['30', '20']])
  })

  it('lists local pictures and diagrams that are not ready, without retrying failures', () => {
    const hero = 'C:/Users/me/brain/hero.svg'
    const architecture = 'file:///C:/Users/me/brain/architecture.svg'
    const all = findArticleAssets(article, {}, new Set())
    expect(all?.images).toEqual([hero, architecture])
    expect([...all!.diagrams.keys()]).toEqual([diagramKey(chart)])

    const rest = findArticleAssets(article, { [hero]: png }, new Set([diagramKey(chart)]))
    expect(rest?.images).toEqual([architecture])
    expect(rest?.diagrams.size).toBe(0)
    expect(findArticleAssets(article, { [hero]: png, [architecture]: png }, new Set([diagramKey(chart)]))).toBeNull()
  })
})
