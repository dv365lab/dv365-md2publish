import { beforeEach, describe, expect, it, vi } from 'vitest'
import { importRichPaste, richHtmlText, sanitizeRichHtml } from './richPaste'
import { rasterizeSvgImage } from './articleClipboardImages'

vi.mock('./articleClipboardImages', () => ({ rasterizeSvgImage: vi.fn() }))
const png = 'data:image/png;base64,AA=='

function elements(html: string) {
  const container = document.createElement('template')
  container.innerHTML = html
  return container.content
}

describe('rich article paste', () => {
  beforeEach(() => vi.mocked(rasterizeSvgImage).mockReset().mockResolvedValue(png))

  it('retains source styles, article structure and links in editable, idempotent HTML', async () => {
    const source = `<article style="background:#202020;color:#eee">
      <h1>芯片设计</h1><blockquote><b>导读</b>：介绍 <code>booley-rtl</code>。</blockquote>
      <figure><img src="diagram.png" alt="对比图"><figcaption>范式升级</figcaption></figure>
      <hr><ol start="3"><li>第一项</li><li><em>第二项</em></li></ol>
      <div class="markdown-alert markdown-alert-important"><p class="markdown-alert-title">IMPORTANT</p>
        <p><a href="./architecture.md">架构文档</a></p></div></article>`
    const result = await importRichPaste(source, { baseUrl: 'https://example.com/article/' })
    const tree = elements(result!.html)
    expect(tree.querySelector('article')?.style.backgroundColor).toBe('rgb(32, 32, 32)')
    expect(tree.querySelector('blockquote b')?.textContent).toBe('导读')
    expect(tree.querySelector('code')?.textContent).toBe('booley-rtl')
    expect(tree.querySelector('figure img')?.getAttribute('src')).toBe('https://example.com/article/diagram.png')
    expect(tree.querySelector('figcaption')?.style.textAlign).toBe('center')
    expect(tree.querySelector('ol')?.start).toBe(3)
    expect(tree.querySelector('a')?.href).toBe('https://example.com/article/architecture.md')
    expect(tree.querySelector('div')?.style.borderLeftColor).toBe('rgb(130, 80, 223)')
    expect(tree.querySelector('div p')?.getAttribute('style')).toContain('color:')
    expect(result?.text).toMatch(/3\. 第一项\n4\. 第二项/)
    expect(result?.warnings).toEqual([])
    expect(sanitizeRichHtml(result!.html)).toBe(result?.html)
  })

  it('removes active elements, handlers, CSS resources and unsupported URLs before preview', () => {
    const html = sanitizeRichHtml(`<p onclick="x" class="untrusted" style="color:red;
      background-image:url(https://example.com/resource);position:fixed">内容
      <a href="javascript:noop()">文字</a><iframe srcdoc="foo"></iframe><object>嵌入</object>
      <input name="test"><img alt="示图" src="file:///C:/image" onload="foo"></p>`)
    expect(html).toContain('color: red')
    expect(html).toContain('示图')
    expect(html).not.toMatch(/untrusted|resource|fixed|javascript|file:|onclick|onload|iframe|object|input|嵌入/)
  })

  it('resolves relative sources only with the source origin, including Windows clipboard metadata', async () => {
    const mark = '<img src="./a.png" alt="配图"><a href="/b">链接</a>'
    const result = await importRichPaste('Version:1.0\r\nSourceURL:https://example.com/news/\r\n<html><body>' + mark + '</body></html>')
    expect(result?.html).toContain('src="https://example.com/news/a.png"')
    const fromBase = sanitizeRichHtml('<base href="https://example.com/news/">' + mark)
    expect(fromBase).toContain('href="https://example.com/b"')
    const unresolved = await importRichPaste(mark)
    expect(unresolved?.html).not.toContain('<img')
    expect(unresolved?.text).toContain('配图')
    expect(unresolved?.warnings).toHaveLength(1)
  })

  it('keeps the actual clipboard selection with inherited layout and local class-based formatting', () => {
    const html = sanitizeRichHtml(`<style>.paper {color:#345}.paper p {font-weight:600}</style>
      <article class="paper"><p>前文</p><!--StartFragment--><p style="font-weight:800">选中段</p>
      <p>第二段</p><!--EndFragment--><p>后文</p></article>`)
    const tree = elements(html)
    expect(tree.querySelector('article')?.style.color).toBe('rgb(51, 68, 85)')
    expect(Array.from(tree.querySelectorAll('p'), p => p.style.fontWeight)).toEqual(['800', '600'])
    expect(tree.textContent).not.toMatch(/前文|后文/)
  })

  it('retains full-document dark-theme styles through selection clipping and serialization', () => {
    const html = sanitizeRichHtml(`<!doctype html><html style="font-family:Arial"><head>
      <style>body {background:#202020;color:#ccc} body h2 {color:#ddd}</style></head>
      <body><p>工具栏</p><!--StartFragment--><h2>文章</h2><p>正文</p><!--EndFragment-->
      <p>其他</p></body></html>`)
    const tree = elements(html)
    expect(tree.querySelector('section')?.style.fontFamily).toBe('Arial')
    expect(tree.querySelector<HTMLElement>('section section')?.style.backgroundColor).toBe('rgb(32, 32, 32)')
    expect(tree.querySelector<HTMLElement>('section section')?.style.color).toBe('rgb(204, 204, 204)')
    expect(tree.querySelector('h2')?.style.color).toBe('rgb(221, 221, 221)')
    expect(tree.textContent).toBe('文章正文')
    expect(sanitizeRichHtml(html)).toBe(html)
  })

  it('embeds static SVG diagrams in their original position and discards active SVG content', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="260">
      <title>芯片流程</title><defs><marker id="arrow"><path d="M0 0L1 1"/></marker></defs>
      <path marker-end="url(#arrow)" d="M0 0L10 10"/><text x="10">硬件</text>
      <script>demo()</script><image href="https://example.com/hidden.png"/>
      <foreignObject width="100" height="20"><p xmlns="http://www.w3.org/1999/xhtml">标签</p></foreignObject></svg>`
    const result = await importRichPaste('<figure>' + svg + '<figcaption>图注</figcaption></figure>')
    expect(elements(result!.html).querySelector('img')?.style.width).toBe('600px')
    const [uri] = vi.mocked(rasterizeSvgImage).mock.calls[0]
    const safeSvg = decodeURIComponent(uri.slice(uri.indexOf(',') + 1))
    expect(safeSvg).toContain('url(#arrow)')
    expect(safeSvg).toContain('标签')
    expect(safeSvg).not.toMatch(/script|example.com/)
    expect(elements(result!.html).querySelector('figure img')?.getAttribute('src')).toBe(png)
    expect(richHtmlText(result!.html)).toMatch(/芯片流程\s+图注/)
    vi.mocked(rasterizeSvgImage).mockRejectedValueOnce(new Error('canvas'))
    const fallback = await importRichPaste(svg)
    expect(fallback?.warnings.length).toBe(1)
    expect(sanitizeRichHtml(fallback!.html)).toBe(fallback?.html)
  })

  it('keeps the fonts, custom properties and comments of an SVG style sheet, but no remote resources', () => {
    const styled = (css: string) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="fd" width="40" height="20"><style>${css}</style><rect class="box" width="40" height="20"/></svg>`
      const src = elements(sanitizeRichHtml(`<img alt="图" src="data:image/svg+xml,${encodeURIComponent(svg)}">`)).querySelector('img')!.src
      return decodeURIComponent(src.slice(src.indexOf(',') + 1))
    }
    const kept = styled('@font-face { font-family: "A"; src: url(data:font/woff2;base64,AAAA) format("woff2"); } /* tokens */ .fd { --ink: #15191e; } .fd .box { fill: var(--ink); }')
    expect(kept).toContain('url(data:font/woff2;base64,AAAA)')
    expect(kept).toContain('fill: var(--ink)')
    expect(kept).not.toContain('tokens')
    expect(styled('@import url(https://example.com/a.css); .box { fill: red; }')).not.toContain('example.com')
    expect(styled('.box { fill: var(--ink, url(https://example.com/a.png)); }')).not.toContain('example.com')
  })

  it('uses supplied clipboard image bytes for local image tags and for image-only paste', async () => {
    const file = new File([new Uint8Array([0])], '图.png', { type: 'image/png' })
    const result = await importRichPaste('<p>前</p><img src="cid:part1"><p>后</p>', { imageFiles: [file] })
    expect(result?.html).toContain(png)
    expect(result?.warnings).toEqual([])
    const imageOnly = await importRichPaste('', { imageFiles: [file] })
    expect(elements(imageOnly!.html).querySelector('img')?.getAttribute('src')).toBe(png)
    expect(await importRichPaste('<script>empty</script>')).toBeNull()
  })
})
