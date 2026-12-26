import { headingStyle, type HeadingLevel } from './articleHeadings'
import type { Platform } from './renderers'

// Use the same units in React, detached HTML and the two clipboard formats.
// Explicit sizes also keep the host editor's default h1/p styles from leaking in.
const fontFamily = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif"
const headingMargins: Record<HeadingLevel, string> = {
  1: '0 0 20px',
  2: '30px 0 14px',
  3: '24px 0 10px',
  4: '22px 0 10px',
  5: '20px 0 8px',
  6: '18px 0 8px',
}

export function headingBlockStyle(level: HeadingLevel, dark = false) {
  const { fontSize, fontWeight, lineHeight, color } = headingStyle(level, dark)
  return {
    fontFamily, color, fontSize: fontSize + 'px', fontWeight: String(fontWeight),
    lineHeight: String(lineHeight), letterSpacing: level === 3 ? '-0.025em' : '0', margin: headingMargins[level],
    overflowWrap: 'anywhere', textWrap: 'wrap',
    ...(level === 2 ? { borderLeft: '3px solid ' + (dark ? '#70c9bc' : '#249586'), paddingLeft: '10px' } : {}),
  } as const
}

function createArticleStyles(dark: boolean, platform: Platform) {
  const compact = platform === 'zsxq'
  const muted = dark ? '#bbc8cf' : '#596773'
  const accent = dark ? '#91d9ce' : '#106960'
  const body = {
    fontFamily, color: dark ? '#dde5e9' : '#303b45', fontSize: '16px',
    lineHeight: compact ? '1.5' : '1.8', letterSpacing: '0.3px', overflowWrap: 'anywhere', textWrap: 'pretty',
  } as const
  const list = { ...body, margin: compact ? '0 0 8px' : '0 0 16px', paddingLeft: '1.55em' }
  const quoteText = { ...body, margin: '0', color: dark ? '#cad7dd' : '#475e62', fontSize: '15px', lineHeight: compact ? '1.5' : '1.75' }
  return {
    body,
    paragraph: { ...body, margin: compact ? '0 0 8px' : '0 0 10px', textAlign: 'left' },
    list,
    nestedList: { ...list, margin: '8px 0 0', paddingLeft: '1.35em' },
    item: { margin: '0 0 8px', padding: '0', lineHeight: body.lineHeight },
    quote: {
      ...quoteText, margin: compact ? '0 0 10px' : '0 0 12px', padding: '12px 16px',
      borderLeft: '3px solid ' + (dark ? '#65ad9f' : '#83b7ae'),
      backgroundColor: dark ? '#253636' : '#f2f7f6',
    },
    quoteText,
    calloutLabel: { ...quoteText, color: accent, fontWeight: '700', margin: '0 0 6px' },
    strong: { color: dark ? '#f0f6f9' : '#1b3444', fontWeight: '700' },
    link: { color: accent, textDecoration: 'underline', textUnderlineOffset: '3px' },
    inlineCode: {
      fontFamily: "Consolas,'SFMono-Regular',Menlo,'Microsoft YaHei',monospace",
      fontSize: '14px', letterSpacing: '0', color: accent, backgroundColor: dark ? '#293c3a' : '#edf5f3',
      borderRadius: '3px', padding: '1px 4px', overflowWrap: 'anywhere',
    },
    figure: { textAlign: 'center', margin: '20px 0' },
    caption: {
      fontFamily, fontSize: '13px', color: muted, lineHeight: '1.6', fontStyle: 'normal',
      margin: '8px 0 0', textAlign: 'center',
    },
    codeLabel: { fontFamily, margin: '0 0 8px', fontSize: '14px', lineHeight: '1.6', color: muted, fontWeight: '600' },
    divider: { border: '0', borderTop: '1px solid ' + (dark ? '#44535b' : '#dce5e7'), margin: '26px 0' },
  } as const
}

const lightStyles = createArticleStyles(false, 'wechat')
const styles = {
  wechat: { light: lightStyles, dark: createArticleStyles(true, 'wechat') },
  zsxq: { light: createArticleStyles(false, 'zsxq'), dark: createArticleStyles(true, 'zsxq') },
}

export const articleStyles = (dark = false, platform: Platform = 'wechat') => styles[platform][dark ? 'dark' : 'light']

// Generated data tables are also rendered separately as white-background PNGs.
const tableCell = { padding: '7px 9px', border: '1px solid #d4dfe0', verticalAlign: 'top' } as const
export const articleTable = {
  table: {
    ...lightStyles.body, lineHeight: '1.6', letterSpacing: '0', width: '100%',
    borderCollapse: 'collapse', tableLayout: 'auto', backgroundColor: '#fff',
  },
  th: { ...tableCell, ...lightStyles.strong, backgroundColor: lightStyles.quote.backgroundColor },
  td: tableCell,
} as const

export function inlineCss(style: Record<string, string>) {
  return Object.entries(style).map(([key, value]) => {
    const property = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())
    return `${property}:${value};`
  }).join('')
}
