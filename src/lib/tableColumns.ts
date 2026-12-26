import { displayWidth } from './codeMeta'

/** Each column's share of the table width in percent, adding up to 100. */
export type ColumnWidths = readonly number[]
/** Widths the reader adjusted, by the table's position in the article. */
export type TableColumnWidths = Readonly<Record<number, ColumnWidths>>

export const MIN_COLUMN_WIDTH = 5

// CSS pixels before the 2× export. A short table stays close to a phone's
// reading width; additional columns are allowed room for their contents.
export const tableImageWidth = (columns: number) => Math.min(1600, Math.max(432, columns * 144))

export const isIdColumn = (header: string) => header.trim().toLowerCase() === 'id'

// Divides `total` in proportion to the weights, keeping every column usable.
const divide = (weights: readonly number[], total: number) => {
  const least = Math.min(MIN_COLUMN_WIDTH, total / weights.length)
  const shares = weights.map(() => least)
  let open = weights.map((_, index) => index)
  let room = total
  while (open.length) {
    const weight = open.reduce((sum, index) => sum + weights[index], 0)
    const share = (index: number) => weight > 0 ? weights[index] / weight * room : room / open.length
    const narrow = open.filter((index) => share(index) < least)
    if (!narrow.length) {
      for (const index of open) shares[index] = share(index)
      break
    }
    open = open.filter((index) => !narrow.includes(index))
    room -= narrow.length * least
  }
  return shares
}

// Whole numbers with the same total, giving the leftover to the largest fractions.
const whole = (shares: readonly number[], total: number) => {
  const widths = shares.map(Math.floor)
  let left = total - widths.reduce((sum, width) => sum + width, 0)
  const byFraction = shares.map((_, index) => index).sort((a, b) => (shares[b] - widths[b]) - (shares[a] - widths[a]) || a - b)
  for (const index of byFraction) {
    if (left-- <= 0) break
    widths[index] += 1
  }
  return widths
}

/** Widths from the longest text of each column. `rows` holds the text of every cell, header first. */
export const defaultColumnWidths = (rows: readonly (readonly string[])[]): number[] => {
  const count = Math.max(0, ...rows.map((row) => row.length))
  if (!count) return []
  const weights = Array.from({ length: count }, (_, column) => {
    const longest = Math.max(0, ...rows.flatMap((row) => (row[column] ?? '').split('\n').map(displayWidth)))
    // Dampened, so that one long cell leaves room for the short columns.
    return Math.min(120, Math.max(8, longest)) ** 0.7
  })
  return whole(divide(weights, 100), 100)
}

/** The reader's widths if they fit this table, its default widths otherwise. */
export const columnWidths = (rows: readonly (readonly string[])[], adjusted?: ColumnWidths): number[] =>
  adjusted?.length === Math.max(0, ...rows.map((row) => row.length)) ? [...adjusted] : defaultColumnWidths(rows)

/** Sets one column's width. The other columns share what is left, in their present proportions. */
export const resizeColumn = (widths: ColumnWidths, column: number, width: number): number[] => {
  const widest = 100 - MIN_COLUMN_WIDTH * (widths.length - 1)
  if (widths.length < 2 || widest < MIN_COLUMN_WIDTH) return [...widths]
  const next = Math.round(Math.min(widest, Math.max(MIN_COLUMN_WIDTH, width)))
  const others = whole(divide(widths.filter((_, index) => index !== column), 100 - next), 100 - next)
  return widths.map((_, index) => index === column ? next : others[index < column ? index : index - 1])
}

export const getColumnStyle = (header: string, width: number | undefined) =>
  `${width === undefined ? '' : `width:${width}%;`}${isIdColumn(header) ? 'white-space:nowrap;' : 'white-space:normal;overflow-wrap:anywhere;'}word-break:normal;`
