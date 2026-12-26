import { afterEach, describe, expect, it, vi } from 'vitest'
import html2canvas from 'html2canvas-pro'
import { prepareArticleClipboardHtml } from './articleClipboardImages'
import { renderCodeCardHtml } from './codeImage'

vi.mock('html2canvas-pro', () => ({ default: vi.fn() }))

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='
const read = (html: string) => new DOMParser().parseFromString(html, 'text/html')

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('rich article clipboard images', () => {
  it.each(['zsxq', 'wechat'] as const)('rasterizes inline SVG once and retains article order and captions for %s', async (platform) => {
    const decode = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('Image', class {
      naturalWidth = 800
      naturalHeight = 300
      decode = decode
    })
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(png)
    const src = 'data:image/svg+xml,%3Csvg%2F%3E'
    const figure = `<figure><img src="${src}" alt="架构图"><figcaption><em>架构说明</em></figcaption></figure>`
    const result = read(await prepareArticleClipboardHtml(`<h1>芯片设计</h1>${figure}<p>下文</p>${figure}`, platform))
    expect(decode).toHaveBeenCalledTimes(1)
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 600)
    expect(result.body.textContent).toBe('芯片设计架构说明下文架构说明')
    expect(result.querySelectorAll('figure > figcaption > em')).toHaveLength(2)
    const sources = Array.from(result.images, (image) => image.src)
    expect(sources[0]).toBe(png)
    expect(sources[1]).toMatch(/^data:image\/png;base64,/)
    expect(new Set(sources).size).toBe(platform === 'zsxq' ? 2 : 1)
  })

  it('embeds a readable image without altering its encoded pixels', async () => {
    const blob = new Blob([Uint8Array.from(atob(png.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/png' })
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(blob) })
    vi.stubGlobal('fetch', fetch)
    const result = read(await prepareArticleClipboardHtml('<img alt="图" src="https://example.com/media?id=1">', 'wechat'))
    expect(result.images[0].src).toBe(png)
    expect(fetch).toHaveBeenCalledWith('https://example.com/media?id=1', expect.objectContaining({ credentials: 'omit' }))
  })

  it('keeps a complex table together as one image between prose and the editable figure caption', async () => {
    const html = '<h2>说明</h2><figure style="background-color: black"><table><caption>架构图</caption><tbody><tr><td>前端</td><td><table><tr><td>验证</td></tr></table></td></tr></tbody></table><figcaption>图 1</figcaption></figure><p>下文</p>'
    const capture = vi.mocked(html2canvas).mockResolvedValue({ toDataURL: () => png } as HTMLCanvasElement)
    const result = read(await prepareArticleClipboardHtml(html, 'zsxq'))
    expect(capture).toHaveBeenCalledTimes(1)
    const [table, options] = capture.mock.calls[0]
    expect(table.textContent).toBe('架构图前端验证')
    expect(options?.backgroundColor).toBe('rgb(0, 0, 0)')
    expect(table.isConnected).toBe(false)
    expect(result.querySelector('table')).toBeNull()
    expect(result.querySelector('figure > img')?.getAttribute('src')).toBe(png)
    expect(result.images[0].alt).toBe('架构图')
    expect(result.body.textContent).toBe('说明图 1下文')
  })

  it('uses a narrow canvas for regular data, wraps long words, and captures overflowing IDs', async () => {
    const html = '<table><tr><th>ID</th><th>内容</th></tr><tr><td>EX-001</td><td>description</td></tr></table>'
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(556)
    const capture = vi.mocked(html2canvas).mockReset().mockResolvedValue({ toDataURL: () => png } as HTMLCanvasElement)
    const result = read(await prepareArticleClipboardHtml(html, 'wechat'))
    const [table, options] = capture.mock.calls[0]
    expect(table.style.width).toBe('432px')
    expect(table.querySelector('td')?.style.whiteSpace).toBe('nowrap')
    expect(table.querySelector<HTMLTableCellElement>('td + td')?.style.overflowWrap).toBe('anywhere')
    expect(options).toMatchObject({ scale: 2, width: 556 })
    expect(result.images[0].style.width).toBe('556px')
  })

  it.each([
    '<table><tr><th colspan="2">合并</th></tr><tr><td>左</td><td>右</td></tr></table>',
    '<section style="display:grid"><table><tr><td>左</td><td>右</td></tr><tr><td>甲</td><td>乙</td></tr></table></section>',
  ])('preserves the cell spacing of merged tables and designed panels', async html => {
    const capture = vi.mocked(html2canvas).mockReset().mockResolvedValue({ toDataURL: () => png } as HTMLCanvasElement)
    await prepareArticleClipboardHtml(html, 'wechat')
    const [table] = capture.mock.calls[0]
    expect(table.style.width).toBe('')
    expect(table.querySelector('td')?.style.padding).toBe('')
  })

  it('publishes the code cards of a rich article as pictures in their place', async () => {
    const capture = vi.mocked(html2canvas).mockReset().mockResolvedValue({ toDataURL: () => png } as HTMLCanvasElement)
    const card = renderCodeCardHtml('echo "安装"', 'bash')
    const result = read(await prepareArticleClipboardHtml(`<p>前文</p>${card}<p>后文</p>${card}`, 'wechat'))
    expect(Array.from(result.body.children, (element) => element.localName)).toEqual(['p', 'figure', 'p', 'figure'])
    expect(result.querySelector('pre, [data-code-block]')).toBeNull()
    expect(result.images[0].alt).toBe('代码（bash）')
    expect(new Set(Array.from(result.images, (image) => image.src)).size).toBe(2)
    expect(capture.mock.calls[0][0].querySelector('pre')?.textContent).toBe('echo "安装"')
    expect(result.body.textContent).toBe('前文后文')
  })

  it('reports a public raster fallback and refuses to send an unusable local or vector link', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const fallback = vi.fn()
    const remote = 'https://example.com/article.png'
    const result = await prepareArticleClipboardHtml(`<img src="${remote}">`, 'wechat', fallback)
    expect(read(result).images[0].src).toBe(remote)
    expect(fallback).toHaveBeenCalledWith(remote)
    for (const src of ['blob:https://example.com/private', 'https://example.com/chart.svg']) {
      await expect(prepareArticleClipboardHtml(`<img alt="架构图" src="${src}">`, 'wechat', fallback)).rejects.toThrow('架构图')
    }
    expect(fallback).toHaveBeenCalledTimes(1)
  })
})
