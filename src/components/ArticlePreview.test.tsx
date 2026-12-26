import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ArticlePreview } from './ArticlePreview'
import { buildRenderNodes, renderClipboardHtml } from '../lib/renderers'

afterEach(() => {
  cleanup()
})

describe('ArticlePreview', () => {
  it.each(['zsxq', 'wechat'] as const)('keeps short hyphenated names together in %s Markdown headings', platform => {
    const title = '01｜别再背参数了：从 PCI 到 PCI-X，看懂共享总线的物理天花板'
    const source = '### ' + title
    const { container } = render(<ArticlePreview nodes={buildRenderNodes(source, platform)} platform={platform} />)
    const copied = document.createElement('div')
    copied.innerHTML = renderClipboardHtml(source, platform)
    for (const heading of [container.querySelector('h3')!, copied.firstElementChild!]) {
      expect(heading.textContent).toBe(title)
      expect(heading).not.toHaveStyle({ whiteSpace: 'nowrap' })
      expect(heading.querySelector('span')).toHaveTextContent(/^PCI-X$/)
      expect(heading.querySelector('span')).toHaveStyle({ whiteSpace: 'nowrap' })
    }
    copied.innerHTML = renderClipboardHtml('### very-long-identifier-on-a-phone', platform)
    expect(copied.querySelector('strong span')).toBeNull()
  })

  it.each((['zsxq', 'wechat'] as const).flatMap((platform) => [
    {
      platform,
      name: 'adjacent Chinese punctuation',
      source: '本期采用的普通单根透明Switch，有一个**上行端口（Upstream Port，USP）**朝向根侧，两个**下行端口（Downstream Port，DP）**朝向设备侧。',
      boldTexts: ['上行端口（Upstream Port，USP）', '下行端口（Downstream Port，DP）'],
    },
    {
      platform,
      name: 'spaces before both closing markers',
      source: '本期采用的普通单根透明Switch，有一个**上行端口（Upstream Port，USP） **朝向根侧，两个**下行端口（Downstream Port，DP） **朝向设备侧。',
      boldTexts: ['上行端口（Upstream Port，USP）', '下行端口（Downstream Port，DP）'],
    },
    {
      platform,
      name: 'mixed standard and spaced markers',
      source: '**Switch**有一个**上行端口（USP） **朝向根侧，两个**下行端口（DP）**朝向设备侧。',
      boldTexts: ['Switch', '上行端口（USP）', '下行端口（DP）'],
    },
  ]))('keeps exact bold ranges with $name in the $platform preview', ({ platform, source, boldTexts }) => {
    const { container } = render(
      <ArticlePreview nodes={buildRenderNodes(source, platform)} platform={platform} />,
    )

    expect(Array.from(container.querySelectorAll('strong'), (node) => node.textContent?.trim())).toEqual(boldTexts)
    expect(container.textContent).not.toContain('**')
    expect(container.textContent).toContain('朝向根侧，两个')
    expect(container.textContent).toContain('朝向设备侧。')
  })

  it.each(['zsxq', 'wechat'] as const)(
    'renders bold text and removes unresolved footnotes in the %s preview',
    (platform) => {
      const source = '**加粗** 正文[^1][^source]。\n\n**RC，全称Root Complex，根复合体。 **它是处理器。\n\n- **列表重点**[^note]\n\n> **引用重点**[^2]\n\n| 字段 | 内容 |\n| --- | --- |\n| 名称 | **表格重点**[^3] |'
      const { container } = render(
        <ArticlePreview nodes={buildRenderNodes(source, platform)} platform={platform} />,
      )
      const boldTexts = Array.from(container.querySelectorAll('strong'), (node) => node.textContent?.trim())

      expect(boldTexts).toEqual(expect.arrayContaining([
        '加粗',
        'RC，全称Root Complex，根复合体。',
        '列表重点',
        '引用重点',
        '表格重点',
      ]))
      expect(container.textContent).not.toMatch(/\[\^[^\]]+\]/u)
      expect(container.textContent).not.toContain('**')
      expect(container.textContent).toContain('它是处理器。')
    },
  )

  it.each(['zsxq', 'wechat'] as const)(
    'keeps the first line indentation and internal blank lines of a %s code block',
    (platform) => {
      const code = '  xrun -mce \\\n    -mce_build_thread_count 8\n\n\n\n  done'
      const source = ['```bash', code, '```'].join('\r\n')
      const { container } = render(<ArticlePreview nodes={buildRenderNodes(source, platform)} platform={platform} />)
      expect(container.querySelector('pre')?.textContent).toBe(code)
    },
  )

  it.each(['zsxq', 'wechat'] as const)(
    'preserves code and escaped asterisks in the %s preview',
    (platform) => {
      const source = '`**行内代码**[^1]`\n\n```text\n**代码块**[^source]\n```\n\n\\*\\*字面星号\\*\\*'
      const { container } = render(
        <ArticlePreview nodes={buildRenderNodes(source, platform)} platform={platform} />,
      )

      expect(container.textContent).toContain('**行内代码**[^1]')
      expect(container.textContent).toContain('**代码块**[^source]')
      expect(container.textContent).toContain('**字面星号**')
      expect(container.querySelectorAll('strong')).toHaveLength(0)
    },
  )

  it.each(['zsxq', 'wechat'] as const)(
    'escapes html inside bold text in the %s preview',
    (platform) => {
      const { container } = render(
        <ArticlePreview nodes={buildRenderNodes('**1 < 2 & 3 > 2**', platform)} platform={platform} />,
      )

      expect(container.querySelector('strong')?.textContent).toBe('1 < 2 & 3 > 2')
      expect(container.innerHTML).toContain('1 &lt; 2 &amp; 3 &gt; 2')
    },
  )

  it('renders wechat markdown tables as actual table elements', () => {
    const nodes = buildRenderNodes(
      `## 一、先看结论：四种环境到底有什么不同

| 使用场景 | 配置入口 | 最关键的区别 |
| --- | --- | --- |
| Windows + Claude Code | PowerShell 环境变量 | PowerShell 使用 "$env:变量名='值'" |`,
      'wechat',
    )

    render(<ArticlePreview nodes={nodes} platform="wechat" />)

    const table = screen.getByRole('table')
    expect(table).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: '使用场景' })).toBeTruthy()
    expect(within(table).getByRole('cell', { name: 'Windows + Claude Code' })).toBeTruthy()
  })

  it('renders zsxq tables as actual table elements', () => {
    const nodes = buildRenderNodes(
      `## 一、先看结论：四种环境到底有什么不同

| 使用场景 | 配置入口 | 最关键的区别 |
| --- | --- | --- |
| Windows + Claude Code | PowerShell 环境变量 | PowerShell 使用 "$env:变量名='值'" |`,
      'zsxq',
    )

    render(<ArticlePreview nodes={nodes} platform="zsxq" />)

    const table = screen.getByRole('table')
    expect(table).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: '使用场景' })).toBeTruthy()
  })

  it('keeps ID values on one line and lets the reader adjust each column width', () => {
    const nodes = buildRenderNodes(
      '| ID | Test Point | 期望 |\n| --- | --- | --- |\n| EX-L01 | exclusive burst | 合法 |',
      'zsxq',
    )
    const onTableColumnWidthsChange = vi.fn()

    render(
      <ArticlePreview
        nodes={nodes}
        platform="zsxq"
        tableColumnWidths={{}}
        onTableColumnWidthsChange={onTableColumnWidthsChange}
      />,
    )

    expect(screen.getByRole('columnheader', { name: 'ID' })).toHaveStyle({ whiteSpace: 'nowrap' })
    expect(screen.getByRole('cell', { name: 'EX-L01' })).toHaveStyle({ whiteSpace: 'nowrap' })

    fireEvent.click(screen.getByText('调整列宽'))
    const defaults = screen.getAllByRole('spinbutton').map((input) => Number((input as HTMLInputElement).value))
    expect(defaults.reduce((sum, width) => sum + width, 0)).toBe(100)
    expect(screen.getByRole('button', { name: '恢复默认' })).toBeDisabled()

    const idWidth = screen.getByRole('spinbutton', { name: 'ID 列宽 (%)' })
    fireEvent.change(idWidth, { target: { value: '4' } })
    expect(onTableColumnWidthsChange).not.toHaveBeenCalled()
    fireEvent.change(idWidth, { target: { value: '40' } })
    const [tableIndex, widths] = onTableColumnWidthsChange.mock.calls[0]
    expect(tableIndex).toBe(0)
    expect(widths[0]).toBe(40)
    expect(widths[1] + widths[2]).toBe(60)
    expect(widths[1]).toBeGreaterThan(widths[2])
  })

  it('renders markdown images at their natural aspect ratio', () => {
    const nodes = buildRenderNodes('![架构图](https://example.com/architecture.png)', 'wechat')

    render(<ArticlePreview nodes={nodes} platform="wechat" />)

    const image = screen.getByRole('img', { name: '架构图' })
    expect(image).toHaveAttribute('src', 'https://example.com/architecture.png')
    expect(image).toHaveStyle({ maxWidth: '100%', height: 'auto' })
  })

  it.each(['zsxq', 'wechat'] as const)(
    'omits link-only nested navigation from the %s preview',
    (platform) => {
      const nodes = buildRenderNodes(
        `## 导航栏

- [第一篇：精要入门与综合进阶](#第一篇精要入门与综合进阶)
  - [第一部分：AMBA ACE 协议面试题与详细答案](#第一部分-amba-ace-协议面试题与详细答案)
    - [一、ACE 基础与体系结构](#一ace-基础与体系结构)
      - [1. 什么是 ACE？](#1-什么是-ace)`,
        platform,
      )

      render(<ArticlePreview nodes={nodes} platform={platform} />)

      expect(screen.queryByRole('list')).toBeNull()
      expect(screen.queryByRole('link')).toBeNull()
      expect(screen.getByText(/导航栏/)).toBeTruthy()
      expect(screen.queryByText('（#第一篇精要入门与综合进阶）')).toBeNull()
    },
  )

  it('renders every heading level with a distinct color and bold weight', () => {
    const nodes = buildRenderNodes('# 一级标题\n\n## 二级标题\n\n### 三级标题\n\n#### 四级标题\n\n##### 五级标题\n\n###### 六级标题', 'zsxq')

    render(<ArticlePreview nodes={nodes} platform="zsxq" />)

    const headings = screen.getAllByRole('heading')
    expect(headings.map(h => h.tagName)).toEqual(['H1', 'H2', 'H3', 'H4', 'H5', 'H6'])
    expect(headings.map(h => h.style.fontSize)).toEqual(['25px', '22px', '20px', '19px', '18px', '17px'])
    expect(headings.every(h => h.style.fontWeight === '700')).toBe(true)
    expect(new Set(headings.map(h => h.style.color)).size).toBe(6)
  })

  it('uses the compact wechat heading palette and renders callout labels cleanly', () => {
    const nodes = buildRenderNodes(
      '# 一级标题\n\n## 二级标题\n\n### 三级标题\n\n> [!IMPORTANT] 关注公众号后回复关键词。',
      'wechat',
    )

    render(
      <ArticlePreview
        nodes={nodes}
        platform="wechat"
        className="article-output"
        testId="wechat-preview"
      />,
    )

    expect(screen.getByTestId('wechat-preview')).toHaveClass('article-output-wechat')
    expect(screen.getByText('一级标题')).toHaveStyle({ color: '#182c3b', fontWeight: '700' })
    expect(screen.getByText('一、二级标题')).toHaveStyle({ color: '#106960', fontWeight: '700' })
    expect(screen.getByText('三级标题')).toHaveStyle({ color: '#25475b', fontWeight: '700' })
    expect(screen.getByText('重要提示')).toBeTruthy()
    expect(screen.queryByText(/\[!IMPORTANT\]/)).toBeNull()
  })
})
