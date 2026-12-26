import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import TurndownService from 'turndown'
import './App.css'
import sampleImage from './assets/hero.png?inline'
import { ArticlePreview } from './components/ArticlePreview'
import { ArticleInput, type ArticleSource } from './components/ArticleInput'
import { XhsPanel } from './components/XhsPanel'
import {
  buildRenderNodes,
  buildRichArticleViews,
  layoutRichTables,
  type ImageSourceMap,
  type Platform,
  renderSourceMarkdownHtml,
  renderClipboardNodesText,
  renderClipboardNodesHtml,
} from './lib/renderers'
import {
  copyTableAsImage,
  extractTables,
  renderTablesAsDataUrls,
} from './lib/tableImage'
import { renderCodeImages } from './lib/codeImage'
import { prepareArticleClipboardHtml } from './lib/articleClipboardImages'
import { wechatArticleHtml } from './lib/wechatTypography'
import { renderArticleAppearanceHtml } from './lib/articleAppearance'
import { findArticleAssets, loadArticleAssets } from './lib/articleAssets'
import { loadSourceBundle } from './lib/markdownFiles'
import type { ColumnWidths, TableColumnWidths } from './lib/tableColumns'
import { buildZsxqCopyPlan, ZSXQ_ARTICLE_LIMIT, ZSXQ_COPY_SAFE_LIMIT } from './lib/zsxqCopy'
import { buildWechatCopyPlan, WECHAT_ARTICLE_LIMIT, WECHAT_COPY_SAFE_LIMIT } from './lib/articleCopy'

const defaultMarkdown = `# 用 Markdown 一次生成两版文章

这是第一段，用来说明这个工具会把 Markdown 转成更适合发布的普通文章格式。

## 为什么做这个工具

- 同一篇内容经常需要发到不同平台
- Markdown 里的标记符号不适合直接复制发布
- 希望保留语义，但输出更像自然文章

> 这里是一段引用内容，用来测试引用转换效果。

### 一个小示例

1. 先写 Markdown
2. 再选择平台
3. 复制生成结果

\`\`\`ts
function hello(name: string) {
  return \`hello, \${name}\`
}
\`\`\`

---

![配图说明](https://example.com/cover.png)

最后一段作为结尾，总结全文内容。`

type PreviewTab = Platform | 'xhs'

const DESKTOP_WIDTH = 760
// The reference WeChat editor has about 578 CSS pixels for the article,
// plus the preview's 30px inset and 1px border on each side.
const WECHAT_WIDTH = 640
const desktopWidths = { zsxq: DESKTOP_WIDTH, wechat: WECHAT_WIDTH }

const markdownConverter = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' })

const PREVIEW_TABS: { id: PreviewTab; label: string }[] = [
  { id: 'zsxq', label: '知识星球' },
  { id: 'wechat', label: '公众号' },
  { id: 'xhs', label: '小红书' },
]

function App() {
  const [source, setSource] = useState<ArticleSource>({ format: 'markdown', value: defaultMarkdown })
  const [example, setExample] = useState(true)
  const sourceRevision = useRef(0)
  const markdown = useMemo(() => source.format === 'html'
    ? markdownConverter.turndown(source.value) : source.value, [source])
  const [activeTab, setActiveTab] = useState<PreviewTab>('zsxq')
  const tabRefs = useRef<Partial<Record<PreviewTab, HTMLButtonElement | null>>>({})
  const [sourceName, setSourceName] = useState<string | undefined>(undefined)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [immersiveTarget, setImmersiveTarget] = useState<'zsxq' | 'wechat' | null>(null)
  const [immersiveWidths, setImmersiveWidths] = useState(desktopWidths)
  const [copyNotice, setCopyNotice] = useState<string | null>(null)
  const [wechatCopyNotice, setWechatCopyNotice] = useState<string | null>(null)
  const [tableCopyState, setTableCopyState] = useState<string | null>(null)
  const [tableCopyIndex, setTableCopyIndex] = useState(0)
  const [tableColumnWidths, setTableColumnWidths] = useState<TableColumnWidths>({})
  const [imageSources, setImageSources] = useState<ImageSourceMap>({
    'https://example.com/cover.png': sampleImage,
  })
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [copyingTarget, setCopyingTarget] = useState<Platform | null>(null)
  const [copyingAppearance, setCopyingAppearance] = useState(false)
  const [zsxqCopyPartIndex, setZsxqCopyPartIndex] = useState(0)
  const [wechatCopyPartIndex, setWechatCopyPartIndex] = useState(0)
  const [preparingAssets, setPreparingAssets] = useState(false)
  const failedAssets = useRef(new Set<string>())

  // Local pictures and Mermaid diagrams are made ready as soon as the article
  // arrives, so that the copied article needs no repair in the target editor.
  useEffect(() => {
    if (source.format === 'html') return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const pending = findArticleAssets(source.value, imageSources, failedAssets.current)
      if (!pending) return
      setPreparingAssets(true)
      const assets = await loadArticleAssets(pending)
      if (cancelled) return
      setPreparingAssets(false)
      assets.failed.forEach((key) => failedAssets.current.add(key))
      if (assets.images || assets.diagrams) setImageSources((current) => ({ ...current, ...assets.sources }))
      const loaded = [
        assets.images && `${assets.images} 张本地配图`,
        assets.diagrams && `${assets.diagrams} 个 Mermaid 图示`,
      ].filter(Boolean).join('、')
      const missing = assets.failed.filter((key) => !key.startsWith('mermaid:'))
      const brokenDiagrams = assets.failed.length - missing.length
      setImportNotice([
        loaded && `已自动载入 ${loaded}。`,
        missing.length && `无法读取本地配图：${missing.join('、')}。请点击「导入」，同时选择 Markdown 和这些图片。`,
        brokenDiagrams && `${brokenDiagrams} 个 Mermaid 图示无法绘制，已保留为代码块。`,
      ].filter(Boolean).join(''))
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      setPreparingAssets(false)
    }
  }, [source, imageSources])

  const articleNodes = useMemo(() => {
    if (source.format !== 'markdown') {
      const html = source.format === 'html' ? source.value : renderSourceMarkdownHtml(source.value, imageSources)
      return { rich: buildRichArticleViews(html) }
    }
    return {
      zsxqNodes: buildRenderNodes(source.value, 'zsxq', imageSources),
      wechatNodes: buildRenderNodes(source.value, 'wechat', imageSources),
    }
  }, [imageSources, source])

  // Adjusting a column lays out the tables again without rebuilding the article.
  const result = useMemo(() => {
    if (!articleNodes.rich) return articleNodes
    return {
      zsxqNodes: layoutRichTables(articleNodes.rich.zsxq, tableColumnWidths),
      wechatNodes: layoutRichTables(articleNodes.rich.wechat, tableColumnWidths),
    }
  }, [articleNodes, tableColumnWidths])

  const zsxqCopyPlan = useMemo(() => buildZsxqCopyPlan(result.zsxqNodes), [result.zsxqNodes])
  const wechatCopyPlan = useMemo(() => buildWechatCopyPlan(result.wechatNodes), [result.wechatNodes])
  const copyPlans = { zsxq: zsxqCopyPlan, wechat: wechatCopyPlan }
  const copyPartIndexes = { zsxq: zsxqCopyPartIndex, wechat: wechatCopyPartIndex }
  const copyBusy = copyingTarget !== null || reading || preparingAssets

  const copyLabel = (target: Platform) => {
    if (copyingTarget === target && !copyingAppearance) return target === 'zsxq' ? '正在生成…' : '正在复制…'
    const copied = copiedKey === `${target}-rich-${copyPartIndexes[target]}`
    if (copyPlans[target].parts.length > 1) {
      return `${copied ? '已复制' : '复制'}第 ${copyPartIndexes[target] + 1}/${copyPlans[target].parts.length} 篇`
    }
    return target === 'zsxq' ? copied ? '已复制文章' : '复制文章' : copied ? '已复制' : '复制'
  }

  const renderCopyOptions = (target: Platform) => {
    const plan = copyPlans[target]
    const name = target === 'zsxq' ? '知识星球' : '微信公众号'
    const limit = target === 'zsxq' ? ZSXQ_ARTICLE_LIMIT : WECHAT_ARTICLE_LIMIT
    const safeLimit = target === 'zsxq' ? ZSXQ_COPY_SAFE_LIMIT : WECHAT_COPY_SAFE_LIMIT
    return plan.error ? (
      <p className="copy-limit-notice" role="alert">{plan.error}</p>
    ) : plan.parts.length > 1 ? (
      <div className="copy-limit-notice">
        <p>
          {name}每篇正文上限为 {limit.toLocaleString('en-US')} 字符。
          当前复制内容估算 {plan.estimatedLength.toLocaleString('en-US')} 字符，
          已分为 {plan.parts.length} 篇，每篇控制在 {safeLimit.toLocaleString('en-US')} 字符以内，预留粘贴余量。
        </p>
        <p>请依次选择并复制各篇，分别粘贴到不同的新文章；追加到同一篇仍会超限。下方预览展示全文。</p>
        <label>
          选择篇章
          <select
            aria-label={`${name}复制篇章`}
            value={copyPartIndexes[target]}
            disabled={copyBusy}
            onChange={(event) => {
              if (target === 'zsxq') {
                setZsxqCopyPartIndex(Number(event.target.value))
                setCopyNotice(null)
              } else {
                setWechatCopyPartIndex(Number(event.target.value))
                setWechatCopyNotice(null)
              }
            }}
          >
            {plan.parts.map((part, index) => (
              <option key={index} value={index}>
                第 {index + 1}/{plan.parts.length} 篇（约 {part.estimatedLength.toLocaleString('en-US')} 字符）
              </option>
            ))}
          </select>
        </label>
      </div>
    ) : null
  }

  const clearCopiedStateLater = (key: string) => {
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current))
    }, 1600)
  }

  const copyPlainText = async (text: string) => {
    await navigator.clipboard.writeText(text)
  }

  const canUseRichClipboard = typeof ClipboardItem !== 'undefined' && Boolean(navigator.clipboard?.write)

  const handleCopy = async (target: Platform, appearance = false, readingWidth?: number) => {
    const revision = sourceRevision.current
    const plan = copyPlans[target]
    const partIndex = copyPartIndexes[target]
    const part = plan.parts[partIndex]
    const setNotice = target === 'zsxq' ? setCopyNotice : setWechatCopyNotice
    if (plan.error || !part) {
      setNotice(plan.error ?? '无法生成分篇，请检查文章内容。')
      return
    }
    const isMultipart = plan.parts.length > 1
    const partName = `第 ${partIndex + 1}/${plan.parts.length} 篇`
    const copyKey = `${target}-${appearance ? 'appearance' : 'rich'}-${partIndex}`
    const text = target === 'wechat' ? renderClipboardNodesText(part.nodes, target) : ''
    const tables = extractTables(part.nodes)
    const codeNodes = part.nodes.filter((node) => node.type === 'code')
    const codes = codeNodes.map((node) => node.code)
    // A rich article keeps tables and code cards in its HTML until it is copied.
    const richHtml = part.nodes.map((node) => node.type === 'richBlock' ? node.html : '').join('')
    const tableCount = tables.length + (richHtml.match(/<table\b/gi)?.length ?? 0)
    const codeCount = codes.length + (richHtml.match(/data-code-block=/g)?.length ?? 0)
    const imageContents = [
      tableCount && `${tableCount} 个表格`,
      codeCount && `${codeCount} 个代码块`,
    ].filter(Boolean).join('、')
    const copyColumnWidths = Object.fromEntries(tables.flatMap((_, index) => {
      const widths = tableColumnWidths[part.startTableIndex + index]
      return widths ? [[index, widths]] : []
    }))
    const platformName = target === 'zsxq' ? '知识星球' : '公众号'

    if (appearance && !canUseRichClipboard) {
      setNotice('原貌图片复制需要富文本剪贴板，请使用最新版 Chrome 或 Edge。')
      return
    }
    setCopyingTarget(target)
    setCopyingAppearance(appearance)
    setNotice(appearance ? '正在生成原貌图片…' : canUseRichClipboard && imageContents
      ? `正在将 ${imageContents}转为高清图片，请稍候…`
      : `正在复制${platformName}文章…`)

    try {
      let copiedAsPlainText = false
      let usesExternalImage = false

      if (canUseRichClipboard) {
        const tableImageSources = tables.length ? await renderTablesAsDataUrls(tables, copyColumnWidths) : []
        const codeImageSources = codes.length ? await renderCodeImages(codes, codeNodes.map((node) => node.lang)) : []
        let html = renderClipboardNodesHtml(part.nodes, target, tableImageSources, codeImageSources)
        if (appearance) {
          if (target === 'wechat') html = wechatArticleHtml(html, 'preview')
          html = await renderArticleAppearanceHtml(html, target, readingWidth)
        } else if (part.nodes.some(node => node.type === 'richBlock' ||
          (node.type === 'image' && /(?:^data:image\/svg\+xml|\.svg(?:[?#]|$))/i.test(node.src)))) {
          html = await prepareArticleClipboardHtml(html, target, () => { usesExternalImage = true })
        }
        if (target === 'wechat' && !appearance) html = wechatArticleHtml(html, 'clipboard')
        if (revision !== sourceRevision.current) return
        try {
          const clipboardPayload: Record<string, Blob> = {
            'text/html': new Blob([html], { type: 'text/html' }),
          }

          if (target === 'wechat') {
            clipboardPayload['text/plain'] = new Blob([text], { type: 'text/plain' })
          }

          await navigator.clipboard.write([new ClipboardItem(clipboardPayload)])
        } catch {
          if (revision !== sourceRevision.current) return
          if (target === 'zsxq' || appearance) {
            setNotice('富文本复制失败，请使用最新版 Chrome 或 Edge，并允许剪贴板权限。')
            return
          }

          await copyPlainText(text)
          copiedAsPlainText = true
        }
      } else {
        if (target === 'zsxq') {
          setCopyNotice('当前浏览器不支持富文本复制，请使用最新版 Chrome 或 Edge。')
          return
        }

        await copyPlainText(text)
        copiedAsPlainText = true
      }

      if (revision !== sourceRevision.current) return
      clearCopiedStateLater(copyKey)
      const imageNotice = appearance ? '已按原排版生成图片，粘贴后请等待图片上传完成。'
        : usesExternalImage ? '部分配图沿用原网址，粘贴后请确认图片已载入。' : imageContents
        ? `${imageContents}已转为高清图片。${target === 'zsxq' ? '粘贴后请等待图片上传完成再发布。' : ''}`
        : ''
      if (isMultipart) {
        const formatNotice = copiedAsPlainText
          ? '当前浏览器未能写入富文本，已复制本篇纯文本；建议使用最新版 Chrome。'
          : imageNotice
        setNotice(`已复制${partName}，请粘贴到一篇新的${target === 'zsxq' ? '知识星球' : '微信公众号'}文章。${formatNotice}${partIndex < plan.parts.length - 1 ? '粘贴后请选择下一篇继续复制。' : '这是最后一篇，请确认前面的篇章均已复制。'}`)
        return
      }
      const zoomTip = target === 'wechat' && !appearance
        ? '若字号偏大，可在公众号页面按 Ctrl+0 恢复 100% 缩放。' : ''
      setNotice(copiedAsPlainText
        ? '当前浏览器未能写入富文本，已复制纯文本；建议使用最新版 Chrome。'
        : `已复制${platformName}富文本。${imageNotice || '请直接粘贴。'}${zoomTip}`)
    } catch (error) {
      if (revision !== sourceRevision.current) return
      const message = error instanceof Error ? error.message : '请重试。'
      setNotice(`${platformName}内容复制失败：${message}`)
    } finally {
      setCopyingTarget(null)
      setCopyingAppearance(false)
    }
  }

  const tables = useMemo(() => extractTables(result.zsxqNodes), [result.zsxqNodes])
  const handleCopyTableImage = async () => {

    if (tables.length === 0) {
      setCopyNotice('当前内容没有表格，无需复制表格图片。')
      return
    }

    const currentIndex = tableCopyIndex % tables.length
    const table = tables[currentIndex]

    try {
      await copyTableAsImage(table, tableColumnWidths[currentIndex])
      setTableCopyState('success')
      setCopyNotice(
        tables.length > 1
          ? `已复制第 ${currentIndex + 1} 个表格（共 ${tables.length} 个），再次点击可复制下一个。`
          : '表格图片已复制，直接粘贴到知识星球即可。',
      )
      setTableCopyIndex((currentIndex + 1) % tables.length)
      window.setTimeout(() => setTableCopyState(null), 1600)
    } catch (error) {
      setTableCopyState('error')
      setCopyNotice(
        error instanceof Error ? `表格图片复制失败：${error.message}` : '表格图片复制失败，请重试。',
      )
      window.setTimeout(() => setTableCopyState(null), 1600)
    }
  }

  const tableCount = tables.length

  const resetTableCopyIndex = () => {
    setTableCopyIndex(0)
    setTableColumnWidths({})
    setZsxqCopyPartIndex(0)
    setWechatCopyPartIndex(0)
    setCopyNotice(null)
    setWechatCopyNotice(null)
    setCopiedKey(null)
  }

  const changeSource = (next: ArticleSource) => {
    sourceRevision.current++
    setSource(next)
    setReading(false)
    setExample(false)
    setImportNotice(null)
    resetTableCopyIndex()
  }

  const appearanceButton = (platform: Platform) => source.format !== 'markdown' ? (
    <button type="button" className="copy-button copy-button-secondary"
      disabled={copyBusy || !!copyPlans[platform].error || !source.value.trim()}
      title="将当前篇章按原排版转成清晰图片，适合需要保留颜色和图文布局的文章"
      onClick={event => {
        const preview = event.currentTarget.closest('article.panel, [role="dialog"]')?.querySelector<HTMLElement>('.article-output')
        const style = preview && getComputedStyle(preview)
        const width = preview && style && preview.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        void handleCopy(platform, true, width || undefined)
      }}>
      {copyingAppearance && copyingTarget === platform ? '正在生成图片…'
        : copiedKey === `${platform}-appearance-${copyPartIndexes[platform]}` ? '已复制原貌图片' : '复制原貌图片版'}
    </button>
  ) : null

  const handleTableColumnWidthsChange = (tableIndex: number, widths?: number[]) => {
    setTableColumnWidths((current) => {
      const next: Record<number, ColumnWidths> = { ...current }
      if (widths) next[tableIndex] = widths
      else delete next[tableIndex]
      return next
    })
  }

  const closeImmersivePreview = () => {
    setImmersiveTarget(null)
  }

  const handleImmersiveWidthChange = (target: 'zsxq' | 'wechat', width: number) => {
    setImmersiveWidths((current) => ({ ...current, [target]: width }))
  }

  const readingStyle = (target: Platform) => ({
    maxWidth: `${immersiveWidths[target]}px`,
    paddingInline: immersiveWidths[target] <= 480 ? 16 : undefined,
  })

  const handleMarkdownFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) {
      return
    }

    const revision = ++sourceRevision.current
    setReading(true)
    try {
      const bundle = await loadSourceBundle(files)
      if (revision !== sourceRevision.current) return
      changeSource({ format: 'markdown', value: bundle.markdown })
      setImageSources(bundle.imageSources)
      setSourceName(bundle.markdownFileName)
      resetTableCopyIndex()

      if (bundle.sourceKind === 'pptx') {
        const notes = bundle.importNotes?.length ? `；${bundle.importNotes.join('，')}` : ''
        setImportNotice(
          `已从 ${bundle.markdownFileName} 转换 ${bundle.slideCount ?? 0} 页为 Markdown${bundle.resolvedImageCount > 0 ? `，并载入 ${bundle.resolvedImageCount} 张图片` : ''}${notes}。可在左侧继续编辑后再发布。`,
        )
      } else if (bundle.unresolvedImageReferences.length > 0) {
        setImportNotice(
          `已导入 ${bundle.markdownFileName}；${bundle.resolvedImageCount} 张本地图片已载入，仍缺少：${bundle.unresolvedImageReferences.join('、')}。请重新选择 Markdown 和这些图片。`,
        )
      } else {
        setImportNotice(
          `已导入 ${bundle.markdownFileName}${bundle.resolvedImageCount > 0 ? `，并载入 ${bundle.resolvedImageCount} 张本地图片` : ''}。`,
        )
      }
    } catch (error) {
      if (revision !== sourceRevision.current) return
      setImportNotice(error instanceof Error ? error.message : '文件导入失败，请重试。')
    } finally {
      if (revision === sourceRevision.current) setReading(false)
    }
  }

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = PREVIEW_TABS.findIndex((tab) => tab.id === activeTab)
    const nextIndex = {
      ArrowRight: (index + 1) % PREVIEW_TABS.length,
      ArrowLeft: (index - 1 + PREVIEW_TABS.length) % PREVIEW_TABS.length,
      Home: 0,
      End: PREVIEW_TABS.length - 1,
    }[event.key]
    if (nextIndex === undefined) return
    event.preventDefault()
    const next = PREVIEW_TABS[nextIndex].id
    setActiveTab(next)
    tabRefs.current[next]?.focus()
  }

  // All panels stay mounted so tab switches keep generated cards and copy state;
  // inactive panels are hidden with CSS only.
  const tabPanelProps = (tab: PreviewTab) => ({
    role: 'tabpanel' as const,
    id: `preview-panel-${tab}`,
    'aria-labelledby': `preview-tab-${tab}`,
    className: `panel preview-tabpanel${activeTab === tab ? '' : ' is-inactive'}`,
  })

  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <span className="eyebrow">md2publish</span>
          <h1>把文章、Markdown 和 PPT 转换成发布图文</h1>
          <p className="hero-copy">
            从网页或文档复制图文，粘贴到左侧，即可在右侧预览并复制到知识星球或微信公众号。
          </p>
        </div>
      </header>

      <section className="workspace">
        <article className="panel editor-panel">
          <div className="panel-header">
            <div>
              <h2>文章输入</h2>
              <p>粘贴原文可保留图文排版。也支持 Markdown、PPTX 和本地配图。</p>
              {source.format !== 'html' && (
                <label className="source-layout-option">
                  <input type="checkbox" checked={source.format === 'formatted-markdown'}
                    onChange={event => changeSource({ ...source, format: event.target.checked ? 'formatted-markdown' : 'markdown' })} />
                  保留 Markdown 原排版
                </label>
              )}
            </div>
            <label className="import-button">
              导入 Markdown/PPTX/图片
              <input
                className="file-input"
                type="file"
                accept=".md,.markdown,.pptx,text/markdown,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/*"
                multiple
                onChange={(event) => {
                  void handleMarkdownFiles(event.currentTarget.files)
                  event.currentTarget.value = ''
                }}
              />
            </label>
          </div>
          {importNotice ? <p className="import-notice" role="status">{importNotice}</p> : null}
          <ArticleInput source={source} example={example} imageSources={imageSources} revision={sourceRevision}
            onChange={changeSource} onNotice={setImportNotice} onReading={setReading} />
        </article>

        <section className="preview-area">
          <div className="preview-tabs" role="tablist" aria-label="输出平台" onKeyDown={handleTabKeyDown}>
            {PREVIEW_TABS.map((tab) => (
              <button
                key={tab.id}
                ref={(element) => {
                  tabRefs.current[tab.id] = element
                }}
                type="button"
                role="tab"
                id={`preview-tab-${tab.id}`}
                aria-selected={activeTab === tab.id}
                aria-controls={`preview-panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1}
                className={`preview-tab${activeTab === tab.id ? ' is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <article {...tabPanelProps('zsxq')}>
            <div className="panel-header">
              <div>
                <h2>知识星球版</h2>
                <p>{source.format === 'markdown' ? '复制文章时，代码块和表格会在原文位置转为高清图片。'
                  : '复制文章可保留可编辑正文和链接，表格和代码块转为高清图片。原貌图片版可固定颜色、字体和图文布局。'}</p>
              </div>
              <div className="panel-actions">
                <label className="immersive-width-control">
                  <span>阅读宽度 {immersiveWidths.zsxq}px</span>
                </label>
                <button
                  type="button"
                  className="preview-button"
                  onClick={() => setImmersiveTarget('zsxq')}
                >
                  整屏查看
                </button>
                <button
                  type="button"
                  className="copy-button"
                  disabled={copyBusy || Boolean(zsxqCopyPlan.error)}
                  onClick={() => handleCopy('zsxq')}
                >
                  {copyLabel('zsxq')}
                </button>
                {appearanceButton('zsxq')}
                {source.format === 'markdown' && <button
                  type="button"
                  className="copy-button copy-button-secondary"
                  onClick={handleCopyTableImage}
                >
                  {tableCopyState === 'success'
                    ? '已复制图片'
                    : tableCount > 1
                      ? `复制表格图片 (${tableCopyIndex % tableCount + 1}/${tableCount})`
                      : '复制表格图片'}
                </button>}
              </div>
            </div>
            {renderCopyOptions('zsxq')}
            {copyNotice ? <p className="copy-notice" role="status">{copyNotice}</p> : null}
            <div className="output-frame">
              <ArticlePreview
                nodes={result.zsxqNodes}
                platform="zsxq"
                className="article-output"
                style={readingStyle('zsxq')}
                testId="zsxq-output"
                tableColumnWidths={tableColumnWidths}
                onTableColumnWidthsChange={handleTableColumnWidthsChange}
              />
            </div>
          </article>

          <article {...tabPanelProps('wechat')}>
            <div className="panel-header">
              <div>
                <h2>微信公众号版</h2>
                <p>{source.format === 'markdown' ? '复制时使用公众号排版，代码块和表格会在原文位置转为高清图片。'
                  : '复制图文可保留可编辑正文和链接，表格和代码块转为高清图片。原貌图片版可固定颜色、字体和图文布局。'}</p>
              </div>
              <div className="panel-actions">
                <label className="immersive-width-control">
                  <span>阅读宽度 {immersiveWidths.wechat}px</span>
                </label>
                <button
                  type="button"
                  className="preview-button"
                  onClick={() => setImmersiveTarget('wechat')}
                >
                  整屏查看
                </button>
                <button
                  type="button"
                  className="copy-button"
                  disabled={copyBusy || Boolean(wechatCopyPlan.error)}
                  onClick={() => handleCopy('wechat')}
                >
                  {copyLabel('wechat')}
                </button>
                {appearanceButton('wechat')}
              </div>
            </div>
            {renderCopyOptions('wechat')}
            {wechatCopyNotice ? <p className="copy-notice" role="status">{wechatCopyNotice}</p> : null}
            <div className="output-frame">
              <ArticlePreview
                nodes={result.wechatNodes}
                platform="wechat"
                className="article-output"
                style={readingStyle('wechat')}
                testId="wechat-output"
                tableColumnWidths={tableColumnWidths}
                onTableColumnWidthsChange={handleTableColumnWidthsChange}
              />
            </div>
          </article>

          <XhsPanel
            markdown={markdown}
            imageSources={imageSources}
            sourceName={sourceName}
            panelProps={tabPanelProps('xhs')}
          />
        </section>
      </section>

      {immersiveTarget ? (
        <div className="immersive-overlay" role="dialog" aria-modal="true">
          <div className="immersive-shell">
            <div className="immersive-header">
              <div>
                <h2>{immersiveTarget === 'zsxq' ? '知识星球版整屏预览' : '微信公众号版整屏预览'}</h2>
                <p>切换阅读宽度，检查标题换行和段落间距。</p>
              </div>
              <div className="panel-actions">
                <div className="immersive-width-control immersive-width-control-active">
                  <div className="reading-width-presets">
                    <label htmlFor="reading-width">阅读宽度 {immersiveWidths[immersiveTarget]}px</label>
                    {[{ label: '手机', width: 400 }, { label: '电脑', width: desktopWidths[immersiveTarget] }].map(({ label, width }) => (
                      <button type="button" key={label} aria-pressed={immersiveWidths[immersiveTarget] === width}
                        onClick={() => handleImmersiveWidthChange(immersiveTarget, width)}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <input
                    id="reading-width"
                    type="range"
                    min="360"
                    max="1600"
                    step="20"
                    value={immersiveWidths[immersiveTarget]}
                    onChange={(event) =>
                      handleImmersiveWidthChange(immersiveTarget, Number(event.target.value))
                    }
                  />
                </div>
                {immersiveTarget === 'zsxq' ? (
                  <>
                    <button
                      type="button"
                      className="copy-button"
                      disabled={copyBusy || Boolean(zsxqCopyPlan.error)}
                      onClick={() => handleCopy('zsxq')}
                    >
                      {copyLabel('zsxq')}
                    </button>
                    {appearanceButton('zsxq')}
                    {source.format === 'markdown' && <button
                      type="button"
                      className="copy-button copy-button-secondary"
                      onClick={handleCopyTableImage}
                    >
                      {tableCopyState === 'success'
                        ? '已复制图片'
                        : tableCount > 1
                          ? `复制表格图片 (${tableCopyIndex % tableCount + 1}/${tableCount})`
                          : '复制表格图片'}
                    </button>}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="copy-button"
                      disabled={copyBusy || Boolean(wechatCopyPlan.error)}
                      onClick={() => handleCopy('wechat')}
                    >
                      {copyLabel('wechat')}
                    </button>
                    {appearanceButton('wechat')}
                  </>
                )}
                <button type="button" className="preview-button" onClick={closeImmersivePreview}>
                  关闭
                </button>
              </div>
            </div>
            {renderCopyOptions(immersiveTarget)}
            {(immersiveTarget === 'zsxq' ? copyNotice : wechatCopyNotice) ? (
              <p className="copy-notice" role="status">{immersiveTarget === 'zsxq' ? copyNotice : wechatCopyNotice}</p>
            ) : null}
            <div className="immersive-body">
              <ArticlePreview
                nodes={immersiveTarget === 'zsxq' ? result.zsxqNodes : result.wechatNodes}
                platform={immersiveTarget}
                className="article-output article-output-immersive"
                testId="immersive-output"
                style={readingStyle(immersiveTarget)}
                tableColumnWidths={tableColumnWidths}
                onTableColumnWidthsChange={handleTableColumnWidthsChange}
              />
            </div>
          </div>
        </div>
      ) : null}
    </main>
  )
}

export default App
