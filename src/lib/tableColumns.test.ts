import { describe, expect, it } from 'vitest'
import { columnWidths, defaultColumnWidths, MIN_COLUMN_WIDTH, resizeColumn } from './tableColumns'

const total = (widths: readonly number[]) => widths.reduce((sum, width) => sum + width, 0)

describe('table column widths', () => {
  it('gives every column a default share by its longest text, adding up to 100%', () => {
    const widths = defaultColumnWidths([
      ['Flow', '工具', '核心价值'],
      ['sim', 'Verilator、Icarus Verilog', '支持单测、多随机种子回归、测试变体、中断续跑与代码覆盖率合并，\n并持续推进商业仿真器'.repeat(3)],
    ])
    expect(total(widths)).toBe(100)
    expect(widths[0]).toBeLessThan(widths[1])
    expect(widths[1]).toBeLessThan(widths[2])
    // One very long cell still leaves the short columns readable.
    expect(widths[0]).toBeGreaterThanOrEqual(10)
    expect(defaultColumnWidths([['甲', '乙', '丙', '丁']])).toEqual([25, 25, 25, 25])
    expect(defaultColumnWidths([])).toEqual([])
  })

  it('resizes one column while the others keep their proportions and the total', () => {
    expect(resizeColumn([20, 30, 50], 0, 60)).toEqual([60, 15, 25])
    expect(resizeColumn([20, 30, 50], 2, 10)).toEqual([36, 54, 10])
    // Neither the resized column nor its neighbours shrink below a usable width.
    expect(resizeColumn([20, 30, 50], 1, 99)).toEqual([MIN_COLUMN_WIDTH, 90, MIN_COLUMN_WIDTH])
    expect(resizeColumn([50, 45, 5], 0, 80)).toEqual([80, 15, 5])
    expect(resizeColumn([100], 0, 40)).toEqual([100])
  })

  it('ignores adjusted widths that belong to a table with other columns', () => {
    const rows = [['甲', '乙'], ['一', '二']]
    expect(columnWidths(rows, [70, 30])).toEqual([70, 30])
    expect(columnWidths(rows, [40, 30, 30])).toEqual([50, 50])
  })
})
