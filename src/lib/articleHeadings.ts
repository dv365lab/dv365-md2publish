export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6

// Keep long Chinese titles compact on phones, with all six levels above the
// 16px body size and close enough in hue to read as a single hierarchy.
const headings = {
  1: { fontSize: 25, fontWeight: 700, lineHeight: 1.4, color: '#182c3b', onDark: '#f1f6fa' },
  2: { fontSize: 22, fontWeight: 700, lineHeight: 1.45, color: '#106960', onDark: '#8bdacf' },
  3: { fontSize: 20, fontWeight: 700, lineHeight: 1.5, color: '#25475b', onDark: '#bddded' },
  4: { fontSize: 19, fontWeight: 700, lineHeight: 1.5, color: '#335b61', onDark: '#b6dcd8' },
  5: { fontSize: 18, fontWeight: 700, lineHeight: 1.55, color: '#3c5166', onDark: '#c7d5e2' },
  6: { fontSize: 17, fontWeight: 700, lineHeight: 1.6, color: '#495867', onDark: '#c2cbd5' },
} as const

export function headingLevel(depth: number): HeadingLevel {
  return Math.min(6, Math.max(1, depth)) as HeadingLevel
}

export function headingStyle(level: HeadingLevel, dark = false) {
  const { fontSize, fontWeight, lineHeight, color, onDark } = headings[level]
  return { fontSize, fontWeight, lineHeight, color: dark ? onDark : color }
}

// Keep short names such as PCI-X together without changing their spelling
// or preventing the rest of a long heading from wrapping on a phone.
export function headingParts(text: string) {
  return text.split(/(\b[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+\b)/g).map((value, index) => ({
    value, keepTogether: index % 2 === 1 && value.length <= 16,
  }))
}
