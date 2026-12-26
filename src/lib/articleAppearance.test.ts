import { afterEach, describe, expect, it, vi } from 'vitest'
import html2canvas from 'html2canvas-pro'
import { renderArticleAppearanceHtml } from './articleAppearance'

vi.mock('html2canvas-pro', () => ({ default: vi.fn() }))

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='
const bands = '<p style="height:600px"></p><p style="height:600px"></p><figure style="height:450px"></figure>'

function measureBands() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('aria-hidden') === 'true') return new DOMRect(-99999, 0, 760, 1650)
    let offset = 0
    for (let prev = this.previousElementSibling as HTMLElement | null; prev; prev = prev.previousElementSibling as HTMLElement | null) {
      offset += Number.parseInt(prev.style.height)
    }
    return new DOMRect(-99999, offset, 760, Number.parseInt(this.style.height))
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('copying the visual appearance of an article', () => {
  it.each(['zsxq', 'wechat'] as const)('captures contiguous slices at block boundaries for %s', async (platform) => {
    measureBands()
    const capture = vi.mocked(html2canvas).mockResolvedValue({ toDataURL: () => png } as HTMLCanvasElement)
    const html = await renderArticleAppearanceHtml(bands, platform)
    expect(capture.mock.calls.map(([, options]) => [options?.y, options?.height, options?.scale]))
      .toEqual([[0, 1200, 2], [1200, 450, 2]])
    const sources = Array.from(new DOMParser().parseFromString(html, 'text/html').images, (img) => img.src)
    expect(sources).toHaveLength(2)
    expect(new Set(sources).size).toBe(platform === 'zsxq' ? 2 : 1)
    expect(capture.mock.calls[0][0].isConnected).toBe(false)
  })

  it('rejects the whole copy and cleans up when rendering a later page fails', async () => {
    measureBands()
    const capture = vi.mocked(html2canvas)
      .mockResolvedValueOnce({ toDataURL: () => png } as HTMLCanvasElement)
      .mockRejectedValueOnce(new Error('画布失败'))
    await expect(renderArticleAppearanceHtml(bands, 'wechat')).rejects.toThrow('画布失败')
    expect(capture.mock.calls[0][0].isConnected).toBe(false)
  })

  it('draws the ordered marker as a unit without changing the text spacing or numbering', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 343, 84))
    const capture = vi.mocked(html2canvas).mockResolvedValue({ toDataURL: () => png } as HTMLCanvasElement)
    const source = '<ol start="12"><li style="letter-spacing:0.3px"><p style="letter-spacing:0.3px">正文</p></li></ol>'
    await renderArticleAppearanceHtml(source, 'wechat')
    const article = capture.mock.calls[0][0]
    expect(article.querySelector('ol')?.start).toBe(12)
    expect(parseFloat(article.querySelector('li')!.style.letterSpacing)).toBe(0)
    expect(article.querySelector('p')?.style.letterSpacing).toBe('0.3px')
  })

  it('moves a heading with its first paragraph when an image ends between them', async () => {
    measureBands()
    const capture = vi.mocked(html2canvas).mockResolvedValue({ toDataURL: () => png } as HTMLCanvasElement)
    await renderArticleAppearanceHtml('<p style="height:1300px"></p><h2 style="height:100px"></h2><p style="height:250px"></p>', 'zsxq')
    expect(capture.mock.calls.map(([, options]) => [options?.y, options?.height])).toEqual([[0, 1300], [1300, 350]])
  })
})
