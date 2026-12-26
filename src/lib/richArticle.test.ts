// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildArticleCopyPlan } from './articleCopy'
import { headingLevel, headingStyle } from './articleHeadings'
import { articleStyles, headingBlockStyle } from './articleTypography'
import { extractImageReferences } from './markdown'
import { buildRichArticleNodes, insertRichIntoMarkdown, layoutRichTables, renderSourceMarkdownHtml, splitRichBlock } from './richArticle'
import { buildRenderNodes, renderClipboardNodesHtml, renderClipboardNodesText } from './renderers'
import { removeArticleSpacers } from './articleLayout'

function readHtml(html: string) {
  const doc = document.createElement('template')
  doc.innerHTML = html
  return doc.content
}

function cssColor(value: string) {
  const probe = document.createElement('span')
  probe.style.color = value
  return probe.style.color
}

const body = [
  '# 芯片验证',
  '> **导读**：运行 `booley-rtl`。',
  '<figure>\n<svg viewBox="0 0 100 80">\n\n<text>框架</text>\n</svg>\n<figcaption>架构示意</figcaption>\n</figure>',
  '---',
  '## 工作流程',
  '3. **测试**\n4. 检查',
  '> [!IMPORTANT]\n> 阅读[架构文档](https://example.com/design)，保留 *原文* 的 [5]。',
].join('\n\n')

describe('source article formatting', () => {
  it('keeps image paragraphs, inline breaks and artwork when removing spacer lines', () => {
    const html = '<p><img src="https://example.org/image.png"></p><br><p>第一行<br>第二行</p>' +
      '<div style="display:grid"><p><br></p></div><pre>代码<br>换行</pre><table><tr><td><br></td></tr></table>'
    const article = readHtml(html)
    removeArticleSpacers(article)
    expect(article.querySelector('p > img')).not.toBeNull()
    expect(article.querySelector('p + br')).toBeNull()
    expect(article.querySelectorAll('p + p > br, div > p > br, pre > br, td > br')).toHaveLength(4)
  })

  it.each(['wechat', 'zsxq'] as const)('publishes all six preserved Markdown heading levels and their inline text sizes on %s', (platform) => {
    const markdown = Array.from({ length: 6 }, (_, i) => '#'.repeat(i + 1) + ' 标题 ' + (i + 1)).join('\n\n')
    const source = renderSourceMarkdownHtml(markdown)
    const nodes = buildRichArticleNodes(source)
    const article = readHtml(renderClipboardNodesHtml(nodes, platform))
    for (let depth = 1; depth <= 6; depth++) {
      const style = headingStyle(headingLevel(depth))
      const heading = article.querySelector<HTMLElement>(`h${depth}`)!
      const run = heading.firstElementChild as HTMLElement
      expect(heading.style.fontSize).toBe(style.fontSize + 'px')
      expect(run.style.fontSize).toBe(heading.style.fontSize)
      expect(run.style.fontWeight).toBe(String(style.fontWeight))
      expect(run.style.color).toBe(heading.style.color)
      expect(run.textContent).toBe('标题 ' + depth)
      expect(run.classList.contains('ql-size-' + style.fontSize + 'px')).toBe(true)
    }
    expect(readHtml(source).querySelector('h6')?.style.fontSize).toBe('')
  })

  it('applies the readable palette over nested backgrounds without restyling the source, figure or table', () => {
    const html = `<article style="background:#202020"><h2 style="margin-top:7px">深色
      <span style="color:red;font-size:9px"><a href="https://example.org/"><b>链接</b></a></span></h2>
      <section style="background:rgba(255,255,255,0.9)"><h4>浅色<span style="background:#17212a">选区底色</span></h4></section>
      <p style="color:red">正文</p><figure><h4 style="color:red;font-size:11px">图内标题</h4></figure>
      <table><tr><td><h4 style="font-size:12px">表内标题</h4></td></tr></table></article>`
    const article = readHtml(buildRichArticleNodes(html).map(node => node.html).join(''))
    const dark = article.querySelector('h2')!
    const light = article.querySelector<HTMLElement>('section h4')!
    expect(dark.style.color).toBe(cssColor(headingStyle(2, true).color))
    expect(dark.style.marginTop).toBe(headingBlockStyle(2, true).margin.split(' ')[0])
    expect(light.style.color).toBe(cssColor(headingStyle(4).color))
    expect(light.querySelector<HTMLElement>('span span')?.style.color).toBe(cssColor(headingStyle(4, true).color))
    expect(light.style.marginTop).toBe(headingBlockStyle(4).margin.split(' ')[0])
    for (const inline of dark.querySelectorAll<HTMLElement>('span,a,b')) {
      expect(inline.style.color).toBe(dark.style.color)
      expect(inline.style.fontSize).toBe(dark.style.fontSize)
    }
    expect(dark.querySelector('a')?.href).toBe('https://example.org/')
    expect(article.querySelector('p')?.style.color).toBe(cssColor(articleStyles(true).body.color))
    expect(article.querySelector<HTMLElement>('figure h4')?.style.fontSize).toBe('11px')
    expect(article.querySelector<HTMLElement>('table h4')?.style.fontSize).toBe('12px')
    const media = readHtml(buildRichArticleNodes(html, {}, { styleHeadings: false })[0].html)
    expect(media.querySelector<HTMLElement>('h2 span')?.style.fontSize).toBe('9px')
  })

  it('removes sources across inline wrappers and retains nearby text, code, images and ordinary links', () => {
    const link = '<a href="https://example.org/source"><b>来源</b></a>'
    const html = `<p>前<span>[</span><sup> ${link} </sup><i>]</i>[${link}]后</p>
      <p><a href="https://example.org/source">[来源]</a>结尾</p>
      <p>[说明] [另见 ${link}] <code>[${link}]</code></p>
      <p>[<a href="https://example.org/source"><img src="https://example.org/pic.png" alt="图"></a>]</p>
      <p>前[</p><p>${link}]后</p>`
    const article = readHtml(buildRichArticleNodes(html).map(node => node.html).join(''))
    expect(Array.from(article.querySelectorAll('p'), p => p.textContent)).toEqual([
      '前后', '结尾', '[说明] [另见 来源] [来源]', '[]', '前[', '来源]后',
    ])
    expect(article.querySelector('code a')?.textContent).toBe('来源')
    expect(article.querySelector('a img')?.getAttribute('alt')).toBe('图')
  })

  it.each(['-', '3.'])('keeps bold labels and colons in one WeChat list paragraph in preserved Markdown (%s)', (marker) => {
    const source = `${marker} **软件是“顺序执行的独奏”**：说明中文标点。\n${marker} **Simulation**: Keep the English colon inline.`
    const nodes = buildRichArticleNodes(renderSourceMarkdownHtml(source))
    const original = nodes.map(node => node.html)
    const article = readHtml(renderClipboardNodesHtml(nodes, 'wechat'))
    const items = Array.from(article.querySelectorAll('li'))
    expect(items).toHaveLength(2)
    for (const [index, label] of ['软件是“顺序执行的独奏”', 'Simulation'].entries()) {
      const paragraph = items[index].querySelector<HTMLParagraphElement>(':scope > p')
      expect(paragraph).not.toBeNull()
      expect(paragraph?.textContent).toBe(items[index].textContent)
      expect(paragraph?.querySelector('strong')?.textContent).toBe(label)
      expect(paragraph?.querySelector('strong')?.nextSibling?.textContent).toMatch(/^[：:]/u)
      expect(paragraph?.querySelector('br, p, div')).toBeNull()
      expect(paragraph?.style.margin).toBe('0px')
    }
    if (marker === '3.') expect(article.querySelector('ol')?.start).toBe(3)
    expect(nodes.map(node => node.html)).toEqual(original)
    expect(renderClipboardNodesHtml(nodes, 'zsxq')).toBe(original.join(''))
  })

  it('wraps only inline list runs in pasted HTML, keeping nested blocks, styles and explicit breaks', () => {
    const nodes = buildRichArticleNodes('<ol start="3"><li value="5" style="color:#655aaa"><strong>标题</strong>：正文 <a href="https://example.com">链接</a><br>主动换行' +
      '<ul><li><b>子项</b>: 子项说明</li></ul><blockquote><p>引用</p></blockquote>' +
      '<dl><dt>术语</dt><dd>解释</dd></dl><p style="margin:12px 0"><em>已有段落</em>：保留</p><strong>补充</strong>：尾段</li></ol>')
    const html = renderClipboardNodesHtml(nodes, 'wechat')
    const article = readHtml(html)
    const item = article.querySelector('li')!
    expect(Array.from(item.children, child => child.localName)).toEqual(['p', 'ul', 'blockquote', 'dl', 'p', 'p'])
    expect(item.children[0].textContent).toBe('标题：正文 链接主动换行')
    expect(item.children[0].querySelector('a')?.getAttribute('href')).toBe('https://example.com/')
    expect(item.children[0].querySelectorAll('br')).toHaveLength(1)
    expect(item.children[1].querySelector('li > p')?.textContent).toBe('子项: 子项说明')
    expect(item.children[2].textContent).toBe('引用')
    expect(item.children[3].textContent).toBe('术语解释')
    expect((item.children[4] as HTMLElement).style.marginBottom).toBe('8px')
    expect(item.children[5].textContent).toBe('补充：尾段')
    expect(item.value).toBe(5)
    expect(item.style.color).toBe(cssColor(articleStyles().body.color))
    expect(article.querySelector('ol')?.start).toBe(3)
    expect(renderClipboardNodesHtml([{ type: 'richBlock', html, text: '' }], 'wechat')).toBe(html)
  })

  it.each(['wechat', 'zsxq'] as const)('publishes body, links, quotes and captions with readable inline text runs on %s', (platform) => {
    const source = '<article style="background-color:#191b1f">开场文字<p style="font-size:24px;color:#222">正文' +
      '<strong>重点</strong><a href="https://example.org">链接</a><code>RTL</code></p><blockquote>引文</blockquote>' +
      '<figure><img src="https://example.org/rtl.png" width="320"><figcaption>示意图</figcaption></figure><hr>' +
      '<ol start="3"><li>先检查<ul><li>子项</li></ul></li><li>再签收</li></ol></article>'
    const article = readHtml(renderClipboardNodesHtml(buildRichArticleNodes(source), platform))
    const dark = articleStyles(true)
    const run = article.querySelector<HTMLElement>('article > p > span')!
    expect(run.textContent).toBe('开场文字')
    expect(run.style.fontSize).toBe(dark.body.fontSize)
    expect(run.style.lineHeight).toBe(dark.body.lineHeight)
    expect(run.className).toContain('ql-size-' + dark.body.fontSize)
    expect(run.parentElement?.className).toContain('ql-line-height-1_8')
    expect(run.style.color).toBe(cssColor(dark.body.color))
    expect(article.querySelector('strong')?.style.color).toBe(cssColor(dark.strong.color))
    expect(article.querySelector('a')?.style.color).toBe(cssColor(dark.link.color))
    expect(article.querySelector('code')?.style.backgroundColor).toBe(cssColor(dark.inlineCode.backgroundColor))
    expect(article.querySelector<HTMLElement>('blockquote p span')?.style.fontSize).toBe(dark.quoteText.fontSize)
    expect(article.querySelector<HTMLElement>('figcaption span')?.style.fontSize).toBe(dark.caption.fontSize)
    expect(article.querySelector('hr')?.style.borderTopColor).toBe(cssColor(dark.divider.borderTop.split(' ').at(-1)!))
    expect(article.querySelector('img')?.width).toBe(320)
    expect(article.querySelector('ol')?.start).toBe(3)
    expect(article.querySelectorAll('ol > li')).toHaveLength(2)
    expect(article.querySelectorAll('ol > li > ul > li')).toHaveLength(1)
  })

  it('keeps diagrams and designed panels intact while styling surrounding article prose and alerts', () => {
    const panel = '<div style="background:#fee;padding:12px;border-radius:8px"><p style="font-size:10px">注释</p></div>'
    const grid = '<section style="display:grid"><h2 style="color:red">图示</h2><p style="font-size:11px">标注</p></section>'
    const markup = renderSourceMarkdownHtml('> [!IMPORTANT]\n> 回归用例') + panel + grid
    const article = readHtml(buildRichArticleNodes(markup).map(node => node.html).join(''))
    expect(article.querySelector<HTMLElement>('[data-md-alert]')?.style.backgroundColor).toBe(cssColor(articleStyles().quote.backgroundColor))
    expect(article.querySelector<HTMLElement>('[data-md-alert-title] span')?.style.color).toBe(cssColor(articleStyles().calloutLabel.color))
    expect(article.querySelector<HTMLElement>('div[style*="border-radius"] p')?.style.fontSize).toBe('10px')
    expect(article.querySelector<HTMLElement>('section h2')?.style.color).toBe('red')
    expect(article.querySelector<HTMLElement>('section p')?.style.fontSize).toBe('11px')
  })

  it('styles a column-flex article, preserves readable highlighted text and separates quote paragraphs', () => {
    const source = '<article style="display:flex;flex-direction:column"><p><em style="color:#86420a"><span>强调</span></em>' +
      '<mark style="background:#747474;color:#858585">标记</mark></p><p data-md-alert-title>普通正文</p>' +
      '<blockquote><p>前段</p><p>后段</p></blockquote></article>'
    const article = readHtml(buildRichArticleNodes(source)[0].html)
    expect(article.querySelector<HTMLElement>('em span')?.style.color).toBe(cssColor('#86420a'))
    expect(article.querySelector('mark')?.style.color).toBe(cssColor('#fff'))
    expect(article.querySelector('mark')?.style.backgroundColor).toBe(cssColor('#747474'))
    expect(article.querySelector('[data-md-alert-title]')).toBeNull()
    const paragraphs = article.querySelectorAll<HTMLElement>('blockquote p')
    expect(paragraphs[0].style.marginBottom).toBe('8px')
    expect(paragraphs[1].style.marginBottom).toBe('0px')
    expect(article.querySelector('p')?.style.fontSize).toBe(articleStyles().body.fontSize)
  })

  it.each(['wechat', 'zsxq'] as const)('keeps source semantics on the %s clipboard', (platform) => {
    const nodes = buildRichArticleNodes(renderSourceMarkdownHtml(body))
    const article = readHtml(renderClipboardNodesHtml(nodes, platform))
    expect(article.querySelector('h1')?.textContent).toBe('芯片验证')
    expect(article.querySelector('h2')?.textContent).toBe('工作流程')
    expect(article.querySelector('blockquote code')?.textContent).toBe('booley-rtl')
    expect(article.querySelector('figure img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expect(article.querySelector('figcaption')?.textContent).toBe('架构示意')
    expect(article.querySelector('hr')).toBeTruthy()
    expect(article.querySelector('ol')?.start).toBe(3)
    expect(article.querySelector('li strong')?.textContent).toBe('测试')
    expect(article.querySelector('a')?.getAttribute('href')).toBe('https://example.com/design')
    expect(article.querySelector('em')?.textContent).toBe('原文')
    expect(article.textContent).toContain('IMPORTANT')
    expect(article.textContent).not.toContain('[!IMPORTANT]')
    expect(renderClipboardNodesText(nodes, platform)).toContain('的 [5]')
  })

  it('renders HTML figures in regular Markdown, resolving local assets before sanitizing', () => {
    const source = '# 前言\n\n<figure><img src="./figures/a%20b.png"><figcaption>示意图</figcaption></figure>\n\n后文'
    const png = 'data:image/png;base64,AA=='
    const assets = { 'figures/a b.png': png }
    expect(extractImageReferences(source)).toEqual(['./figures/a%20b.png'])
    const nodes = buildRenderNodes(source, 'wechat', assets)
    expect(nodes.map(node => node.type)).toEqual(['heading', 'richBlock', 'paragraph'])
    const html = readHtml(renderClipboardNodesHtml(nodes, 'wechat'))
    expect(html.querySelector('figure img')?.getAttribute('src')).toBe(png)
    expect(html.querySelector('figcaption')?.textContent).toBe('示意图')
    expect(readHtml(renderSourceMarkdownHtml(source, assets)).querySelector('img')?.getAttribute('src')).toBe(png)
  })

  it('rules Markdown tables and aligns header cells with their columns', () => {
    const table = readHtml(renderSourceMarkdownHtml('| 维度 | 耗时 |\n| --- | :---: |\n| 总计 | 21.3 |')).querySelector('table')!
    expect(table.style.borderCollapse).toBe('collapse')
    const [first, centred] = Array.from(table.querySelectorAll('th'))
    expect(first.style.backgroundColor).not.toBe('')
    expect(first.style.textAlign).toBe('left')
    expect(centred.style.textAlign).toBe('center')
    expect(table.querySelector('td')?.style.borderTopStyle).toBe('solid')
  })

  it('shows code blocks as highlighted cards that remember their language and exact text', () => {
    const code = '[defaults.sim]\ntests_failed_max = 0    # 必须零失败'
    const nodes = buildRichArticleNodes(renderSourceMarkdownHtml('前文\n\n```toml\n' + code + '\n```\n\n- 步骤\n\n  ```\n  plain <b>\n  ```'))
    const cards = nodes.flatMap((node) => Array.from(readHtml(node.html).querySelectorAll<HTMLElement>('figure[data-code-block]')))
    expect(cards.map((card) => card.dataset.codeBlock)).toEqual(['toml', ''])
    expect(cards.map((card) => card.querySelector('pre')?.textContent)).toEqual([code, 'plain <b>'])
    expect(cards[0].querySelectorAll('span[style]').length).toBeGreaterThan(2)
    expect(cards[1].querySelector('b')).toBeNull()
    // A card counts as its pictures, not as its characters, toward a platform limit.
    const long = buildRichArticleNodes(renderSourceMarkdownHtml('```\n' + 'x'.repeat(60) + '\n```'))
    expect(buildArticleCopyPlan(long, 'zsxq', 20).error).toBeNull()
  })

  it('lays out regular tables with default or adjusted column widths and numbers them in article order', () => {
    const merged = '<table><tr><td colspan="2">合并</td></tr><tr><td>一</td><td>二</td></tr></table>'
    const nodes = buildRichArticleNodes(renderSourceMarkdownHtml('| 名称 | 说明 |\n| --- | --- |\n| sim | 仿真与覆盖率合并回归 |') + merged +
      renderSourceMarkdownHtml('| 甲 | 乙 |\n| --- | --- |\n| 一 | 二 |'))
    const columns = (html: string) => Array.from(readHtml(html).querySelectorAll('col'), (col) => col.style.width)

    const laid = layoutRichTables(nodes, { 2: [70, 30] })
    expect(laid.map((node) => node.tables?.map((table) => table.index))).toEqual([[0], undefined, [2]])
    expect(laid[0].tables?.[0].headers).toEqual(['名称', '说明'])
    const [name, text] = laid[0].tables![0].widths
    expect(name + text).toBe(100)
    expect(name).toBeLessThan(text)
    expect(columns(laid[0].html)).toEqual([`${name}%`, `${text}%`])
    expect(columns(laid[1].html)).toEqual([])
    expect(columns(laid[2].html)).toEqual(['70%', '30%'])
    // Adjusting again replaces the earlier widths.
    expect(columns(layoutRichTables(laid, { 2: [40, 60] })[2].html)).toEqual(['40%', '60%'])
  })

  it('leaves HTML examples inside a Markdown code fence as code', () => {
    const markdown = ['```html', '<figure><img src="diagram.png"></figure>', '```'].join('\n')
    expect(extractImageReferences(markdown)).toEqual([])
    const article = readHtml(renderSourceMarkdownHtml(markdown))
    expect(article.querySelector('figure')).toBeNull()
    expect(article.querySelector('pre code')?.textContent).toContain('<figure>')
  })

  it('sanitizes edited article source again and keeps inline whitespace', () => {
    const nodes = buildRichArticleNodes('<div><p>A <em>B</em> C</p><script>unwanted()</script></div>')
    expect(nodes).toHaveLength(1)
    expect(nodes[0].text).toBe('A B C')
    expect(nodes[0].html).not.toContain('script')
  })

  it('keeps a styled article intact until a platform limit requires separate parts', () => {
    const html = '<article style="color:#655aaa"><div><h2>标题</h2><p>' + '甲'.repeat(65) + '</p><p>' + '乙'.repeat(65) + '</p></div></article>'
    const nodes = buildRichArticleNodes(html)
    expect(nodes).toHaveLength(1)
    const parts = buildArticleCopyPlan(nodes, 'wechat', 110).parts
    expect(parts).toHaveLength(2)
    for (const part of parts) {
      expect(part.estimatedLength).toBeLessThanOrEqual(110)
      expect(readHtml(renderClipboardNodesHtml(part.nodes, 'wechat')).querySelector('article')?.style.color).toBe('rgb(101, 90, 170)')
    }
    const chunks = splitRichBlock(nodes[0])
    expect(chunks.map(node => node.text)).toEqual(['标题', '甲'.repeat(65), '乙'.repeat(65)])
    expect(chunks[0].sectionHeading).toBe(true)
    expect(splitRichBlock(chunks[1])).toEqual([])
  })

  it('inserts a figure inside bold link text while preserving both halves and the caption', () => {
    const source = '开头 [**前删除后**](https://example.com) 结尾'
    const from = source.indexOf('删除')
    const article = readHtml(insertRichIntoMarkdown(source, from, from + 2, '<figure><figcaption>图注</figcaption></figure>'))
    expect(Array.from(article.children, node => node.localName)).toEqual(['p', 'figure', 'p'])
    expect([...article.querySelectorAll('a strong')].map(el => el.textContent)).toEqual(['前', '后'])
    expect([...article.querySelectorAll('a')].every(el => el.href === 'https://example.com/')).toBe(true)
    expect(article.textContent).toBe('开头 前图注后 结尾')
  })

  it('retains the number and order of Markdown list items when inserting inside one', () => {
    const source = '4. **前后**\n5. 结尾'
    const caret = source.indexOf('后')
    const article = readHtml(insertRichIntoMarkdown(source, caret, caret, '<div>插入</div>'))
    expect(article.querySelector('ol')?.start).toBe(4)
    const items = [...article.querySelectorAll('li')]
    expect(items.map(item => item.textContent)).toEqual(['前插入后', '结尾'])
    expect(items[0].querySelectorAll('strong')).toHaveLength(2)
  })

  it('leaves a section heading intact when inserting at the beginning of its line', () => {
    const source = '段落\n\n## 标题'
    const caret = source.indexOf('##')
    const article = readHtml(insertRichIntoMarkdown(source, caret, caret, '<p>插入</p>'))
    expect([...article.children].map(el => [el.localName, el.textContent])).toEqual([['p', '段落'], ['p', '插入'], ['h2', '标题']])
  })
})
