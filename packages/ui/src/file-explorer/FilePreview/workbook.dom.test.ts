// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  BUDGET,
  type WorkbookFixture,
  workbookBytes,
  workbookParts,
  zipParts,
} from '../../test/workbook'
import { openWorkbook, type SheetGrid } from './workbook'

async function readFirst(
  fixture: WorkbookFixture,
  { maxRows = 500, locale }: { maxRows?: number; locale?: string } = {},
): Promise<SheetGrid> {
  const [sheet] = await openWorkbook(workbookBytes(fixture))
  return sheet!.read({ maxRows, locale })
}

function texts({ rows }: SheetGrid) {
  return rows.map(({ cells }) => cells.map((cell) => (cell === null ? null : (cell?.text ?? ''))))
}

function rowOf(cells: string, r = 1) {
  return `<row r="${r}">${cells}</row>`
}

describe('openWorkbook', () => {
  it('reads values as the workbook shows them', async () => {
    const grid = await readFirst(BUDGET)
    expect(texts(grid)).toEqual([
      ['Equipment budget', null, null, null],
      ['Item', 'Order by', 'Store', 'Amount'],
      ['Laptop, 16-inch', '1/15/2024', 'Open page', '$7,000'],
      [
        'Desktop workstation with extra memory for local builds',
        '2/15/2024',
        'Open page',
        '$9,500',
      ],
      ['Display', '2/15/2024', 'Open page', '$1,500'],
      ['', '', '', ''],
      ['Total', '', '', '$18,000'],
    ])
    expect(grid.columns).toEqual([
      { name: 'A', width: 243 },
      { name: 'B', width: 103 },
      { name: 'C', width: 103 },
      { name: 'D', width: 117 },
    ])
    expect(grid.rows[0]?.cells[0]).toMatchObject({ colSpan: 4, bold: true, align: 'center' })
    expect(grid.rows[2]?.cells[3]).toMatchObject({ number: true, bold: false, align: 'right' })
    expect(grid.rows.map(({ cells }) => cells[2]?.href)).toEqual([
      undefined,
      undefined,
      'https://example.com/laptop',
      'https://example.com/desktop',
      'https://example.com/desktop',
      undefined,
      undefined,
    ])
    expect(grid).toMatchObject({ moreRows: false, moreColumns: false })
  })

  it("orders a date and groups digits the reader's way, keeping the currency", async () => {
    const styles = '<cellXfs><xf numFmtId="14"/><xf numFmtId="4"/><xf numFmtId="7"/></cellXfs>'
    const rows = rowOf(
      '<c r="A1" s="0"><v>45306</v></c><c r="B1" s="1"><v>1234.5</v></c><c r="C1" s="2"><v>5</v></c>',
    )
    const fixture = { styles, sheets: [{ name: 'A', rows }] }
    expect(texts(await readFirst(fixture, { locale: 'de-DE' }))).toEqual([
      ['15.01.2024', '1.234,50', '$5,00 '],
    ])
  })

  it('counts dates from 1904 in a workbook that does', async () => {
    const grid = await readFirst({
      settings: '<workbookPr date1904="1"/>',
      styles: '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>',
      sheets: [
        { name: 'A', rows: rowOf('<c r="A1" s="1"><v>43844</v></c><c r="B1"><v>43844</v></c>') },
      ],
    })
    expect(texts(grid)).toEqual([['1/15/2024', '43844']])
  })

  it('reads every kind of cell', async () => {
    const grid = await readFirst({
      strings: [
        '<si><r><t>Two </t></r><r><rPr><b/></rPr><t>fonts</t></r><rPh sb="0" eb="1"><t>aid</t></rPh></si>',
        '<si/>',
        'a_x000D_\nb &amp; c',
      ],
      sheets: [
        {
          name: 'A',
          rows: rowOf(
            '<c t="s"><v>0</v></c><c t="s"><v>1</v></c><c t="s"><v>2</v></c>' +
              '<c t="inlineStr"><is><t>inline</t></is></c><c t="b"><v>1</v></c><c t="e"><v>#REF!</v></c>' +
              '<c t="str"><f>A1</f><v>result</v></c><c t="str"><f>B1</f><v></v></c>' +
              '<c><f>SUM(A1:A2)</f><v></v></c><c t="d"><v>2024-01-15</v></c>',
          ),
        },
      ],
    })
    expect(texts(grid)).toEqual([
      [
        'Two fonts',
        '',
        'a\nb & c',
        'inline',
        'TRUE',
        '#REF!',
        'result',
        '',
        '=SUM(A1:A2)',
        '2024-01-15',
      ],
    ])
    expect(grid.rows[0]?.cells.map((cell) => cell?.formula ?? false).indexOf(true)).toBe(8)
  })

  it('shows a value whose number format is broken', async () => {
    const grid = await readFirst({
      styles:
        '<numFmts><numFmt numFmtId="164" formatCode="bad[["/></numFmts><cellXfs><xf numFmtId="164"/><xf numFmtId="200"/></cellXfs>',
      sheets: [{ name: 'A', rows: rowOf('<c s="0"><v>12.5</v></c><c s="1"><v>3</v></c>') }],
    })
    expect(texts(grid)).toEqual([['12.5', '3']])
  })

  it('leaves out hidden sheets, rows and columns', async () => {
    const cells = (r: number) =>
      `<c r="A${r}"><v>${r}1</v></c><c r="B${r}"><v>${r}2</v></c><c r="C${r}"><v>${r}3</v></c>`
    const sheets = await openWorkbook(
      workbookBytes({
        sheets: [
          { name: 'Hidden', state: 'hidden', rows: rowOf(cells(1)) },
          {
            name: 'Shown',
            before: '<cols><col min="2" max="2" hidden="1"/></cols>',
            rows: `${rowOf(cells(1))}<row r="2" hidden="1">${cells(2)}</row>${rowOf(cells(3), 3)}`,
            after: '<mergeCells><mergeCell ref="A1:B3"/></mergeCells>',
          },
          { name: 'Gone', state: 'veryHidden', rows: '' },
        ],
      }),
    )
    expect(sheets.map(({ name }) => name)).toEqual(['Shown'])
    const grid = await sheets[0]!.read({ maxRows: 500, locale: undefined })
    expect(grid.columns.map(({ name }) => name)).toEqual(['A', 'C'])
    expect(grid.rows.map(({ number }) => number)).toEqual([1, 3])
    expect(texts(grid)).toEqual([
      ['11', '13'],
      [null, '33'],
    ])
    expect(grid.rows[0]?.cells[0]).toMatchObject({ rowSpan: 2, colSpan: 1 })
  })

  it('cuts a long sheet, keeping the links and merged cells that follow its rows', async () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      rowOf(`<c r="A${i + 1}"><v>${i + 1}</v></c><c r="B${i + 1}"><v>0</v></c>`, i + 1),
    ).join('')
    const grid = await readFirst(
      {
        sheets: [
          {
            name: 'A',
            rows,
            after:
              '<mergeCells><mergeCell ref="A2:B2"/><mergeCell ref="A5:A30"/></mergeCells>' +
              '<hyperlinks><hyperlink ref="A1:A40" r:id="rId1"/></hyperlinks>',
            links: ['https://example.com/'],
          },
        ],
      },
      { maxRows: 5 },
    )
    expect(grid.moreRows).toBe(true)
    expect(grid.rows.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5])
    expect(grid.rows[1]?.cells).toMatchObject([{ colSpan: 2 }, null])
    expect(grid.rows[4]?.cells[0]).toMatchObject({ rowSpan: 1, href: 'https://example.com/' })
  })

  it('knows a sheet that ends at the limit from one that goes on', async () => {
    const values = (count: number) =>
      Array.from({ length: count }, (_, i) => rowOf(`<c r="A${i + 1}"><v>1</v></c>`, i + 1)).join(
        '',
      )
    const styled = Array.from({ length: 20 }, (_, i) => rowOf(`<c r="A${i + 6}" s="0"/>`, i + 6))
    const read = (rows: string) => readFirst({ sheets: [{ name: 'A', rows }] }, { maxRows: 5 })

    expect(await read(values(5))).toMatchObject({ moreRows: false })
    expect(await read(values(6))).toMatchObject({ moreRows: true })
    expect(await read(values(3) + styled.join(''))).toMatchObject({ moreRows: false })
    const far = await read(values(2) + rowOf('<c r="A900"><v>1</v></c>', 900))
    expect(far).toMatchObject({ moreRows: true })
    expect(far.rows).toHaveLength(5)
  })

  it('reads a sheet with nothing in it', async () => {
    const cols = '<cols><col min="1" max="1" width="9"/></cols>'
    for (const rows of ['', '<row r="1"/>', rowOf('<c r="A1" s="0"/>')]) {
      const grid = await readFirst({ sheets: [{ name: 'A', before: cols, rows }] })
      expect(grid).toEqual({ columns: [], rows: [], moreRows: false, moreColumns: false })
    }
  })

  it('cuts a wide sheet', async () => {
    const rows = rowOf('<c r="A1"><v>1</v></c><c r="XFD1"><v>2</v></c>')
    const grid = await readFirst({ sheets: [{ name: 'A', rows }] })
    expect(grid.moreColumns).toBe(true)
    expect(grid.columns).toHaveLength(100)
    expect(grid.columns.at(-1)?.name).toBe('CV')
  })

  it('links only to addresses that open on their own', async () => {
    const grid = await readFirst({
      sheets: [
        {
          name: 'A',
          rows: rowOf('<c><v>1</v></c><c><v>2</v></c><c><v>3</v></c><c><v>4</v></c>'),
          after:
            '<hyperlinks><hyperlink ref="A1" r:id="rId1"/><hyperlink ref="B1" r:id="rId2"/>' +
            '<hyperlink ref="C1" r:id="rId3"/><hyperlink ref="D1" location="Other!A1"/></hyperlinks>',
          links: ['javascript:alert(1)', '../report.xlsx', 'mailto:orders@example.com'],
        },
      ],
    })
    expect(grid.rows[0]?.cells.map((cell) => cell?.href)).toEqual([
      undefined,
      undefined,
      'mailto:orders@example.com',
      undefined,
    ])
  })

  it('reads parts whose elements carry a prefix, and entries stored without compression', async () => {
    const parts = workbookParts({ ...BUDGET, sheets: BUDGET.sheets.slice(0, 1) })
    for (const name of ['xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml', 'xl/styles.xml']) {
      parts[name] = parts[name]!.replace(/<(\/?)(\w)/g, '<$1x:$2').replace('xmlns=', 'xmlns:x=')
    }
    const [sheet] = await openWorkbook(zipParts(parts, 0))
    const grid = await sheet!.read({ maxRows: 4, locale: undefined })
    expect(texts(grid)[2]).toEqual(['Laptop, 16-inch', '1/15/2024', 'Open page', '$7,000'])
    expect(grid.moreRows).toBe(true)
  })

  it('refuses what is not a workbook', async () => {
    const cases = [
      new Uint8Array(0),
      new TextEncoder().encode('spreadsheet'),
      // How a workbook protected with a password starts.
      new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(600).fill(0)]),
      zipParts({ 'readme.txt': 'hello' }),
      workbookBytes(BUDGET).slice(0, 900),
    ]
    for (const bytes of cases) {
      await expect(openWorkbook(bytes)).rejects.toThrow()
    }
  })

  it('refuses a sheet that names a string the workbook lacks', async () => {
    const fixture = { sheets: [{ name: 'A', rows: rowOf('<c t="s"><v>7</v></c>') }] }
    await expect(readFirst(fixture)).rejects.toThrow('missing shared string')
  })
})
