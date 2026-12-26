import { afterEach, describe, expect, it, vi } from 'vitest'
import html2canvas from 'html2canvas-pro'
import { countCodeImages, renderCodeCardHtml, renderCodeImages } from './codeImage'

vi.mock('html2canvas-pro', () => ({ default: vi.fn() }))

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='
const renderer = vi.mocked(html2canvas)
const mockCanvas = () => renderer.mockResolvedValue({
  toDataURL: () => png,
} as unknown as HTMLCanvasElement)

afterEach(() => renderer.mockReset())

describe('code screenshots', () => {
  it('renders literal code, its indentation and blank lines at double resolution', async () => {
    mockCanvas()
    const code = ['xrun -mce \\', '  -mce_build_thread_count 8 \\', '', '\t<输入> & "输出"'].join('\n')
    expect(await renderCodeImages([code])).toEqual([[png]])
    const [[target, options]] = renderer.mock.calls
    expect(target.textContent).toBe(code)
    expect(target.querySelector('输入')).toBeNull()
    expect(options?.scale).toBe(2)
    expect(target.style.width).toBe('448px')
    expect(target.style.fontSize).toBe('15px')
    expect(target.style.letterSpacing).toBe('0px')
    expect(target.style.borderRadius).not.toBe('')
    expect(target.style.fontFamily).toContain('monospace')
    expect(target.isConnected).toBe(false)
  })

  it('wraps long lines and splits tall code into bounded pages without losing text', async () => {
    mockCanvas()
    const longLine = '  源🙂n'.repeat(2200) + ' 完'
    const shortLines = Array.from({ length: 200 }, (_, i) => `line ${i}`)
    const [long, tall] = await renderCodeImages([longLine, shortLines.join('\n')])
    expect(long.length).toBeGreaterThan(1)
    expect(tall.length).toBeGreaterThan(1)
    expect(countCodeImages(longLine)).toBe(long.length)
    expect(countCodeImages(shortLines.join('\n'))).toBe(tall.length)
    const renderedPages = renderer.mock.calls.map(([node]) => node.textContent!.split('\n'))
    expect(renderedPages.slice(0, long.length).flat().join('')).toBe(longLine)
    expect(renderedPages.slice(long.length).flat()).toEqual(shortLines)
    expect(renderedPages.every((page) => page.length <= 64)).toBe(true)
    expect(renderedPages.flat().every((line) => [...line].length <= 100)).toBe(true)
  })

  it('wraps at the mobile card width and predicts the same page count before rendering', async () => {
    mockCanvas()
    const line = 'x'.repeat(47)
    const code = Array(25).fill(line).join('\n')
    const [pages] = await renderCodeImages([code])
    expect(pages).toHaveLength(2)
    expect(countCodeImages(code)).toBe(pages.length)
    const rows = renderer.mock.calls.flatMap(([target]) => target.querySelector('pre')!.textContent!.split('\n'))
    expect(rows).toEqual(Array.from({ length: 25 }, () => ['x'.repeat(46), 'x']).flat())
  })

  it('draws code as a highlighted card titled with its language, continuing long lines without losing text', async () => {
    mockCanvas()
    const longValue = `"${'clk_i.fmax_mhz_min'.repeat(8)}"`
    const code = ['[synth_core.synth]', 'area_kge_max = 60  # 面积上限 <kGE>', `track = ${longValue}`].join('\n')
    await renderCodeImages([code], ['toml'])
    const card = renderer.mock.calls[0][0]
    expect(card.querySelector('div')?.textContent).toBe('toml')
    const rows = card.querySelector('pre')!
    const colors = new Set(Array.from(rows.querySelectorAll<HTMLElement>('span[style]'), (span) => span.style.color))
    expect(colors.size).toBeGreaterThanOrEqual(4)
    const lines = rows.textContent!.split('\n')
    expect(lines.length).toBeGreaterThan(3)
    expect(lines.slice(0, 2).join('\n') + '\n' + lines.slice(2).join('')).toBe(code)
    // The string stays one colour on every row it continues on.
    const continued = rows.innerHTML.split('\n').slice(3)
    expect(continued.every((row) => row.startsWith('<span style="color:'))).toBe(true)

    const preview = document.createElement('template')
    preview.innerHTML = renderCodeCardHtml(code, 'toml')
    expect(preview.content.querySelector('pre')?.textContent).toBe(code)
    expect(preview.content.querySelector<HTMLElement>('figure')?.dataset.codeBlock).toBe('toml')
  })

  it('provides distinct valid PNG sources for repeated blocks', async () => {
    mockCanvas()
    const images = (await renderCodeImages(['echo OK', 'echo OK', 'echo OK'])).flat()
    expect(images).toHaveLength(3)
    expect(new Set(images).size).toBe(3)
    expect(images.every((src) => src.startsWith('data:image/png;base64,'))).toBe(true)
  })

  it('allows room for wide emoji fallback fonts without breaking a grapheme', async () => {
    mockCanvas()
    const line = '🙂'.repeat(4000) + '👩‍💻'
    await renderCodeImages([line])
    const rows = renderer.mock.calls.flatMap(([node]) => node.textContent!.split('\n'))
    expect(rows.join('')).toBe(line)
    expect(rows.at(-1)).toContain('👩‍💻')
    expect(Math.max(...rows.map((row) => [...row].length))).toBeLessThanOrEqual(32)
  })

  it('removes screenshot elements on renderer failure and surfaces invalid canvas output', async () => {
    renderer.mockRejectedValueOnce(new Error('capture failed'))
    await expect(renderCodeImages(['x'])).rejects.toThrow('capture failed')
    expect(document.body.childElementCount).toBe(0)
    renderer.mockResolvedValueOnce({ toDataURL: () => 'data:,' } as unknown as HTMLCanvasElement)
    await expect(renderCodeImages(['x'])).rejects.toThrow(/代码/)
    expect(document.body.childElementCount).toBe(0)
  })
})
