import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { renderArticleAppearanceHtml } from './lib/articleAppearance'
import { headingStyle } from './lib/articleHeadings'

vi.mock('./lib/articleAppearance', () => ({ renderArticleAppearanceHtml: vi.fn() }))

const diagram = 'data:image/png;base64,AA=='
const article = `<article style="background:#202020;color:#eee"><h1>芯片级 ADE</h1>
  <blockquote><strong>导读：</strong>介绍 <code>booley-rtl</code></blockquote>
  <figure><img src="${diagram}" alt="三栏架构图"><figcaption>从通用工具到芯片级环境</figcaption></figure>
  <hr><h2>一、验证</h2><ol start="3"><li>运行测试</li></ol>
  <div class="markdown-alert markdown-alert-important"><p class="markdown-alert-title">IMPORTANT</p>
  <a href="https://example.com/spec">架构文档</a></div></article>`

function paste(target: HTMLElement, formats: Record<string, string>, files: File[] = []) {
  fireEvent.paste(target, { clipboardData: { getData: (type: string) => formats[type] ?? '', files } })
}

class Item {
  readonly items: Record<string, Blob>
  constructor(items: Record<string, Blob>) { this.items = items }
}
const write = vi.fn<(items: Item[]) => Promise<void>>()
const writeText = vi.fn()
function read(blob: Blob): Promise<string> {
  return new Promise(resolve => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  write.mockResolvedValue(undefined)
  vi.stubGlobal('ClipboardItem', Item)
  Object.assign(navigator, { clipboard: { write, writeText } })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('pasting and republishing an illustrated article', () => {
  it.each(['markdown', 'formatted-markdown', 'html'])('uses the same heading and paragraph styles in both previews and clipboards for %s', async format => {
    const levels = [1, 2, 3, 4, 5, 6] as const
    const markdown = levels.map(level => `${'#'.repeat(level)} 层级 H${level}`).join('\n\n') + '\n\n正文第一段。\n\n正文第二段。'
    render(<App />)
    const editor = screen.getByLabelText('Markdown 输入')
    if (format === 'markdown') fireEvent.change(editor, { target: { value: markdown } })
    if (format === 'formatted-markdown') paste(editor, { 'text/markdown': markdown })
    if (format === 'html') {
      // A copied rich document can use one explicit size and colour on every heading.
      const headings = levels.map(level => `<h${level}><span style="font-size:12px;color:red;font-weight:400">层级 H${level}</span></h${level}>`).join('')
      const paragraphs = '<p style="font-size:26px;line-height:1"><span style="font-size:11px">正文第一段。</span></p><p>正文第二段。</p>'
      paste(editor, { 'text/html': `<article style="background-color:#202020;color:#eee">${headings}${paragraphs}</article>` })
      await screen.findByRole('textbox', { name: '富文本输入' })
    }
    const checkTypography = (root: HTMLElement, platform: 'wechat' | 'zsxq') => {
      const styles = levels.map(level => {
        const element = within(root).getByText(new RegExp(`层级 H${level}`))
        const { fontSize, color, fontWeight } = headingStyle(level, format === 'html')
        expect(element).toHaveStyle({ fontSize: fontSize + 'px', color, fontWeight: String(fontWeight) })
        return getComputedStyle(element)
      })
      expect(new Set(styles.map(style => style.color)).size).toBe(6)
      expect(styles.every(style => Number(style.fontWeight) >= 700)).toBe(true)
      const sizes = styles.map(style => parseFloat(style.fontSize))
      expect(sizes.slice(1).every((size, index) => size < sizes[index])).toBe(true)
      const text = within(root).getByText('正文第一段。')
      expect(text.closest('p')).toHaveStyle({
        fontSize: '16px', lineHeight: platform === 'wechat' ? '1.8' : '1.5', marginBottom: platform === 'wechat' ? '10px' : '8px',
      })
      if (format === 'html') expect(text).toHaveStyle({ fontSize: '16px' })
    }
    for (const platform of ['zsxq', 'wechat'] as const) {
      fireEvent.click(screen.getByRole('tab', { name: platform === 'wechat' ? '公众号' : '知识星球' }))
      const preview = screen.getByTestId(`${platform}-output`)
      expect(Array.from(preview.querySelectorAll('h1,h2,h3,h4,h5,h6'), el => el.localName))
        .toEqual(levels.map(level => `h${level}`))
      checkTypography(preview, platform)
      let surface = within(preview.closest('article.panel')!)
      if (format === 'markdown') {
        fireEvent.click(surface.getByRole('button', { name: '整屏查看' }))
        surface = within(screen.getByRole('dialog'))
        checkTypography(surface.getByTestId('immersive-output'), platform)
      }
      fireEvent.click(surface.getByRole('button', { name: platform === 'wechat' ? '复制' : '复制文章' }))
      await waitFor(() => expect(write).toHaveBeenCalledOnce())
      const output = document.createElement('div')
      output.innerHTML = await read(write.mock.calls[0][0][0].items['text/html'])
      checkTypography(output, platform)
      write.mockClear()
      if (format === 'markdown') fireEvent.click(surface.getByRole('button', { name: '关闭' }))
    }
  })

  it.each(['wechat', 'zsxq'])('uses one gap between pasted blocks in %s previews, editable copy and image copy', async platform => {
    render(<App />)
    const wechat = platform === 'wechat'
    const title = '01｜别再背参数了：从 PCI 到 PCI-X，看懂共享总线的物理天花板'
    const html = `<h3><span>${title}</span></h3><div style="line-height:1.15"><blockquote>开场</blockquote><br>` +
      '<div>第一段<br><b>手动换行</b></div><br><div>第二段</div></div>' +
      '<br><p><br></p><p>&nbsp;</p><div><span><br></span></div><p>第三段</p><h2><br></h2>'
    paste(screen.getByLabelText('Markdown 输入'), { 'text/html': html })
    const editor = await screen.findByRole('textbox', { name: '富文本输入' })
    fireEvent.click(screen.getByRole('tab', { name: wechat ? '公众号' : '知识星球' }))
    const preview = screen.getByTestId(platform + '-output')
    const panel = within(preview.closest('article.panel')!)
    const checkSpacing = (content: HTMLElement | string) => {
      const root = typeof content === 'string' ? document.createElement('div') : content
      if (typeof content === 'string') root.innerHTML = content
      const heading = root.querySelector('h3')!
      expect(heading.textContent).toBe(title)
      expect(heading.style.textWrap).toBe('wrap')
      expect(heading.style.letterSpacing).toBe('-0.025em')
      expect(within(heading).getByText('PCI-X').style.whiteSpace).toBe('nowrap')
      expect(Array.from(root.querySelectorAll('br'), br => br.parentElement?.localName)).toEqual(['p'])
      expect(root.querySelector('p > br + b')).toHaveTextContent('手动换行')
      const paragraphs = Array.from(root.querySelectorAll('p'))
      expect(paragraphs.map(p => p.textContent)).toEqual(['开场', '第一段手动换行', '第二段', '第三段'])
      expect(paragraphs[0].parentElement).toHaveStyle({ marginTop: '0px', marginBottom: wechat ? '12px' : '10px' })
      expect(paragraphs[0]).toHaveStyle({ marginBottom: '0px' })
      expect(paragraphs[1]).toHaveStyle({ marginTop: '0px', marginBottom: wechat ? '10px' : '8px' })
      expect(paragraphs[1].querySelector('b')?.style.lineHeight).toBe(wechat ? '1.8' : '1.5')
      if (!wechat) expect(paragraphs[1]).toHaveClass('ql-line-height-1_5')
    }
    checkSpacing(preview)
    fireEvent.click(panel.getByRole('button', { name: '整屏查看' }))
    const dialog = within(screen.getByRole('dialog'))
    checkSpacing(dialog.getByTestId('immersive-output'))
    fireEvent.click(dialog.getByRole('button', { name: wechat ? '复制' : '复制文章' }))
    await waitFor(() => expect(write).toHaveBeenCalledOnce())
    const copied = await read(write.mock.calls[0][0][0].items['text/html'])
    checkSpacing(copied)
    vi.mocked(renderArticleAppearanceHtml).mockResolvedValueOnce(`<p><img src="${diagram}"></p>`)
    fireEvent.click(dialog.getByRole('button', { name: '复制原貌图片版' }))
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
    const [imageSource] = vi.mocked(renderArticleAppearanceHtml).mock.calls[0]
    checkSpacing(imageSource)
    expect(editor.querySelectorAll('br')).toHaveLength(7)
  })

  it.each(['zsxq', 'wechat'])('keeps content editable and writes the original structure on %s', async platform => {
    render(<App />)
    paste(screen.getByLabelText('Markdown 输入'), { 'text/plain': '纯文本备用', 'text/html': article })
    const editor = await screen.findByRole('textbox', { name: '富文本输入' })
    expect(editor).not.toHaveTextContent('Markdown 一次生成')
    const caption = editor.querySelector('figcaption')!
    caption.textContent = '修改后的图注'
    fireEvent.input(editor)
    const preview = screen.getByTestId(platform + '-output')
    expect(preview.querySelector('figcaption')).toHaveTextContent('修改后的图注')
    expect(preview.querySelector('figure img')).toHaveAttribute('src', diagram)
    if (platform === 'wechat') fireEvent.click(screen.getByRole('tab', { name: '公众号' }))
    const panel = within(preview.closest('article.panel')!)
    fireEvent.click(panel.getByRole('button', { name: platform === 'wechat' ? '复制' : '复制文章' }))
    await waitFor(() => expect(write).toHaveBeenCalledOnce())
    const payload = write.mock.calls[0][0][0].items
    const output = document.createElement('div')
    output.innerHTML = await read(payload['text/html'])
    expect(output.querySelector('article')?.style.backgroundColor).toBe('rgb(32, 32, 32)')
    const quote = output.querySelector<HTMLElement>(platform === 'wechat' ? 'article > section' : 'article > blockquote')
    expect(quote?.querySelector('strong')).toHaveTextContent('导读')
    expect(quote?.style.borderLeftWidth).toBe('3px')
    expect(output.querySelector('figure + hr')).toBeTruthy()
    expect(output.querySelector('code')).toHaveTextContent('booley-rtl')
    expect(output.querySelector('ol')).toHaveAttribute('start', '3')
    expect(output.querySelector('a')).toHaveAttribute('href', 'https://example.com/spec')
    expect(output).toHaveTextContent('IMPORTANT')
    expect(output.querySelector('figcaption')).toHaveTextContent('修改后的图注')
    if (platform === 'wechat') expect(await read(payload['text/plain'])).toContain('修改后的图注')
  })

  it.each(['markdown', 'formatted-markdown'])('keeps WeChat quotes and Chinese line endings intact after copying %s', async format => {
    const listText = '看到 "PCIe 4.0 x16，带宽 64 GB/s"，转头发现别人说的是 32 GB/s，到底谁对？'
    const question = 'Link 和 Lane 怎么分？拓扑里每个角色干什么？带宽数字到底算的是哪个口径？'
    const source = '> 芯片验证日记 DV365\n\n- ' + listText + '\n\n**这些问题**里：' + question
    render(<App />)
    const editor = screen.getByLabelText('Markdown 输入')
    if (format === 'markdown') fireEvent.change(editor, { target: { value: source } })
    else paste(editor, { 'text/markdown': source })
    fireEvent.click(screen.getByRole('tab', { name: '公众号' }))
    const preview = screen.getByTestId('wechat-output')
    const panel = within(preview.closest('article.panel')!)
    fireEvent.click(panel.getByRole('button', { name: '复制' }))
    await waitFor(() => expect(write).toHaveBeenCalledOnce())
    const payload = write.mock.calls[0][0][0].items
    const copied = new DOMParser().parseFromString(await read(payload['text/html']), 'text/html').body
    expect(copied.childElementCount).toBe(1)
    const root = copied.querySelector<HTMLElement>(':scope > section')!
    expect(root.style.fontSize).toBe('16px')
    expect(root.style.width).toBe('')
    expect(root.style.maxWidth).toBe('100%')
    expect(root.querySelector('blockquote')).toBeNull()
    const quote = root.querySelector<HTMLElement>(':scope > section')!
    expect(quote.style.borderLeftWidth).toBe('3px')
    expect(quote.textContent).toContain('芯片验证日记 DV365')
    expect(root.textContent).toBe(preview.textContent)
    for (const surface of [preview, root]) {
      expect(surface.querySelector('li')?.textContent).toBe(listText)
      expect(parseFloat(surface.querySelector('p')!.style.letterSpacing)).toBe(0)
      if (format === 'formatted-markdown') {
        expect(parseFloat(surface.querySelector<HTMLElement>('li p > span')!.style.letterSpacing)).toBe(0)
      }
      const endings = Array.from(surface.querySelectorAll('span')).filter(el => el.style.whiteSpace === 'nowrap')
      expect(endings.map(el => el.textContent)).toEqual(['到底谁对？', '哪个口径？'])
      expect(surface.querySelector('br')).toBeNull()
    }
    expect(await read(payload['text/plain'])).toContain(listText)
    expect(editor).toHaveValue(source)
    expect(screen.getByTestId('zsxq-output').querySelector('blockquote')).toBeTruthy()
  })

  it('keeps source Markdown editable when the clipboard only supplies a Markdown article', async () => {
    render(<App />)
    const editor = screen.getByRole('textbox', { name: 'Markdown 输入' })
    const markdown = '# 技术文章\n\n> [!IMPORTANT]\n> 参见 [架构](https://example.com/spec) 和 `RTL`。'
    paste(editor, { 'text/plain': markdown, 'text/html': '<pre># 技术文章…</pre>' })
    expect(editor).toHaveValue(markdown)
    const preview = screen.getByTestId('zsxq-output')
    expect(preview.querySelector('h1')).toHaveTextContent('技术文章')
    expect(preview.querySelector('a')).toHaveAttribute('href', 'https://example.com/spec')
    expect(preview.querySelector('code')).toHaveTextContent('RTL')
    expect(preview).toHaveTextContent('IMPORTANT')
  })

  it.each(['markdown', 'html'])('removes bracketed source links from both publication outputs while keeping the %s draft editable', async format => {
    const sourceUrl = 'https://www.vlsimentor.com/ucie/cache-coherency-over-cxl'
    const guideUrl = 'https://example.com/guide'
    const citation = `[[vlsimentor](${sourceUrl})]`
    const markdown = `1. 设备确认一致性。${citation}\n\n另见[架构指南](${guideUrl})。${citation}`
    const richCitation = `[<a href="${sourceUrl}">vlsimentor</a>]`
    const html = `<ol><li>设备确认一致性。${richCitation}</li></ol><p>另见<a href="${guideUrl}">架构指南</a>。${richCitation}</p>`
    render(<App />)
    const editor = screen.getByLabelText('Markdown 输入')
    if (format === 'markdown') {
      paste(editor, { 'text/markdown': markdown })
      expect(screen.getByRole('checkbox', { name: '保留 Markdown 原排版' })).toBeChecked()
    } else {
      paste(editor, { 'text/html': html })
      await screen.findByRole('textbox', { name: '富文本输入' })
    }

    const expectPublication = (root: ParentNode) => {
      expect(root.querySelector('li')?.textContent).toBe('设备确认一致性。')
      expect(root.querySelector(`a[href="${guideUrl}"]`)?.parentElement?.textContent).toBe('另见架构指南。')
      expect(root.querySelector(`a[href="${sourceUrl}"]`)).toBeNull()
    }
    for (const platform of ['zsxq', 'wechat'] as const) {
      fireEvent.click(screen.getByRole('tab', { name: platform === 'zsxq' ? '知识星球' : '公众号' }))
      const preview = screen.getByTestId(`${platform}-output`)
      expectPublication(preview)
      const panel = within(preview.closest('article.panel')!)
      fireEvent.click(panel.getByRole('button', { name: platform === 'zsxq' ? '复制文章' : '复制' }))
      await waitFor(() => expect(write).toHaveBeenCalledOnce())
      const payload = write.mock.calls[0][0][0].items
      expectPublication(new DOMParser().parseFromString(await read(payload['text/html']), 'text/html'))
      if (platform === 'wechat') {
        const text = await read(payload['text/plain'])
        expect(text).toContain('设备确认一致性。')
        expect(text).toContain('另见架构指南。')
        expect(text).not.toMatch(/vlsimentor|\[|\]/)
      }
      write.mockClear()
    }

    if (format === 'markdown') {
      expect(editor).toHaveValue(markdown)
    } else {
      const draft = screen.getByRole('textbox', { name: '富文本输入' })
      expect(draft.querySelectorAll(`a[href="${sourceUrl}"]`)).toHaveLength(2)
      expect(draft.querySelector('li')).toHaveTextContent('设备确认一致性。[vlsimentor]')
    }
  })

  it.each(['markdown', 'html'])('keeps a pasted %s list label and its colon together in the WeChat clipboard', async format => {
    render(<App />)
    const source = '1. **软件是“顺序执行的独奏”**：软件报错会直接抛出调用栈。'
    const formats: Record<string, string> = format === 'markdown' ? { 'text/plain': source }
      : { 'text/html': '<ol><li><strong>软件是“顺序执行的独奏”</strong>：软件报错会直接抛出调用栈。</li></ol>' }
    paste(screen.getByLabelText('Markdown 输入'), formats)
    const preview = screen.getByTestId('wechat-output')
    await waitFor(() => expect(preview).toHaveTextContent('软件报错会直接抛出调用栈。'))
    fireEvent.click(screen.getByRole('tab', { name: '公众号' }))
    fireEvent.click(within(preview.closest('article.panel')!).getByRole('button', { name: '复制' }))
    await waitFor(() => expect(write).toHaveBeenCalledOnce())
    const payload = write.mock.calls[0][0][0].items
    const output = document.createElement('div')
    output.innerHTML = await read(payload['text/html'])
    const paragraph = output.querySelector('li > p')
    expect(paragraph).not.toBeNull()
    expect(paragraph?.textContent).toBe('软件是“顺序执行的独奏”：软件报错会直接抛出调用栈。')
    expect(paragraph?.querySelector('strong')?.nextSibling?.textContent).toBe('：软件报错会直接抛出调用栈。')
    expect(paragraph?.querySelector('br, p, div')).toBeNull()
    expect(await read(payload['text/plain'])).toContain('软件是“顺序执行的独奏”：软件报错会直接抛出调用栈。')
    if (format === 'markdown') expect(screen.getByLabelText('Markdown 输入')).toHaveValue(source)
  })

  it('replaces only the selected text when inserting a rich fragment into an existing draft', async () => {
    render(<App />)
    const editor = screen.getByRole('textbox', { name: 'Markdown 输入' }) as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: '前文\n\n替换\n\n后文' } })
    editor.setSelectionRange(4, 6)
    paste(editor, { 'text/html': '<p><strong>插入段落</strong></p>' })
    const rich = await screen.findByRole('textbox', { name: '富文本输入' })
    expect(rich.textContent).toMatch(/前文\s*插入段落\s*后文/)
    expect(rich).not.toHaveTextContent('替换')
    expect(rich.querySelector('strong')).toHaveTextContent('插入段落')
  })

  it('keeps both Markdown and an accompanying clipboard image file at its referenced position', async () => {
    render(<App />)
    const markdown = '# 图文\n\n![流程](diagram.png)\n\n图后的结论'
    const file = new File([new Uint8Array([0])], 'diagram.png', { type: 'image/png' })
    paste(screen.getByLabelText('Markdown 输入'), { 'text/markdown': markdown }, [file])
    const rich = await screen.findByRole('textbox', { name: '富文本输入' })
    expect(rich.querySelector('h1')).toHaveTextContent('图文')
    expect(rich.querySelectorAll('img')).toHaveLength(1)
    expect(rich.querySelector('img')).toHaveAttribute('src', diagram)
    expect(rich.lastElementChild).toHaveTextContent('图后的结论')
  })

  it('keeps the newer draft when typing interrupts a pending image import', async () => {
    render(<App />)
    const editor = screen.getByLabelText('Markdown 输入')
    const file = new File([new Uint8Array([0])], 'diagram.png', { type: 'image/png' })
    paste(editor, {}, [file])
    expect(screen.getByRole('button', { name: '复制文章' })).toBeDisabled()
    fireEvent.change(editor, { target: { value: '保留这次编辑' } })
    // Read a file on the same FileReader task queue after the paste's file.
    await read(file)
    expect(editor).toHaveValue('保留这次编辑')
    expect(screen.getByTestId('zsxq-output')).toHaveTextContent('保留这次编辑')
    expect(screen.getByRole('button', { name: '复制文章' })).toBeEnabled()
  })

  it('copies the image version and reports generation failures without copying an incomplete article', async () => {
    render(<App />)
    paste(screen.getByLabelText('Markdown 输入'), { 'text/html': article })
    await screen.findByRole('textbox', { name: '富文本输入' })
    const panel = within(screen.getByTestId('zsxq-output').closest('article.panel')!)
    const button = panel.getByRole('button', { name: '复制原貌图片版' })
    vi.mocked(renderArticleAppearanceHtml).mockRejectedValueOnce(new Error('图片不可访问'))
    fireEvent.click(button)
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('图片不可访问'))
    expect(write).not.toHaveBeenCalled()
    vi.mocked(renderArticleAppearanceHtml).mockResolvedValueOnce(`<p><img src="${diagram}"></p>`)
    fireEvent.click(button)
    await waitFor(() => expect(write).toHaveBeenCalledOnce())
    expect(await read(write.mock.calls[0][0][0].items['text/html'])).toBe(`<p><img src="${diagram}"></p>`)
  })
})
