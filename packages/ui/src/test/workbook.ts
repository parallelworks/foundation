// Builds workbooks for tests and stories.
import { strToU8, type Zippable, zipSync } from 'fflate'

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const DOCUMENT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships'

interface SheetFixture {
  name: string
  /** The `<sheetData>` rows. */
  rows: string
  state?: 'hidden' | 'veryHidden'
  /** Before the rows, such as `<cols>`. */
  before?: string
  /** After the rows, such as `<mergeCells>`. */
  after?: string
  /** External link targets, as `rId1` and on. */
  links?: string[]
}

export interface WorkbookFixture {
  sheets: SheetFixture[]
  /** The `<si>` items, or the text of plain ones. */
  strings?: string[]
  /** What `<styleSheet>` holds. */
  styles?: string
  /** Before `<sheets>`, such as `<workbookPr>`. */
  settings?: string
}

function relationships(items: { type: string; target: string; external?: boolean }[]): string {
  const each = items.map(
    ({ type, target, external }, i) =>
      `<Relationship Id="rId${i + 1}" Type="${DOCUMENT}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`,
  )
  return `<Relationships xmlns="${PACKAGE}">${each.join('')}</Relationships>`
}

export function workbookParts({
  sheets,
  strings = [],
  styles = '',
  settings = '',
}: WorkbookFixture): Record<string, string> {
  const parts: Record<string, string> = {
    '_rels/.rels': relationships([{ type: 'officeDocument', target: 'xl/workbook.xml' }]),
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${DOCUMENT}">${settings}<sheets>${sheets
      .map(
        ({ name, state }, i) =>
          `<sheet name="${name}" sheetId="${i + 1}"${state ? ` state="${state}"` : ''} r:id="rId${i + 1}"/>`,
      )
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships([
      ...sheets.map((_, i) => ({ type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` })),
      { type: 'styles', target: 'styles.xml' },
      { type: 'sharedStrings', target: '/xl/sharedStrings.xml' },
    ]),
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}">${styles}</styleSheet>`,
    'xl/sharedStrings.xml': `<sst xmlns="${MAIN}">${strings
      .map((text) => (text.startsWith('<si') ? text : `<si><t>${text}</t></si>`))
      .join('')}</sst>`,
  }
  sheets.forEach(({ rows, before = '', after = '', links }, i) => {
    parts[`xl/worksheets/sheet${i + 1}.xml`] =
      `<worksheet xmlns="${MAIN}" xmlns:r="${DOCUMENT}">${before}<sheetData>${rows}</sheetData>${after}</worksheet>`
    if (links) {
      parts[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relationships(
        links.map((target) => ({ type: 'hyperlink', target, external: true })),
      )
    }
  })
  return parts
}

export function zipParts(parts: Record<string, string>, level: 0 | 6 = 6): Uint8Array<ArrayBuffer> {
  const files: Zippable = {}
  for (const [name, text] of Object.entries(parts)) {
    files[name] = strToU8(text)
  }
  return new Uint8Array(zipSync(files, { level }))
}

export function workbookBytes(fixture: WorkbookFixture): Uint8Array<ArrayBuffer> {
  return zipParts(workbookParts(fixture))
}

/** A budget with a merged title, currency, dates, links, a formula without its result and a
 *  second sheet. */
export const BUDGET: WorkbookFixture = {
  strings: [
    'Equipment budget',
    'Item',
    'Order by',
    'Store',
    'Amount',
    'Laptop, 16-inch',
    'Desktop workstation with extra memory for local builds',
    'Display',
    'Open page',
    'Total',
    'Orders over $5,000 need approval first.',
  ],
  styles:
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0"/></numFmts>' +
    '<fonts count="2"><font/><font><b/></font></fonts>' +
    '<cellXfs count="6"><xf numFmtId="0" fontId="0"/><xf numFmtId="0" fontId="1"/>' +
    '<xf numFmtId="164" fontId="0"/><xf numFmtId="164" fontId="1"/><xf numFmtId="14" fontId="0"/>' +
    '<xf numFmtId="0" fontId="1"><alignment horizontal="center"/></xf></cellXfs>',
  sheets: [
    {
      name: 'Plan',
      before:
        '<cols><col min="1" max="1" width="34"/><col min="2" max="3" width="14"/><col min="4" max="4" width="16"/></cols>',
      rows:
        '<row r="1"><c r="A1" s="5" t="s"><v>0</v></c><c r="B1" s="5"/><c r="C1" s="5"/><c r="D1" s="5"/></row>' +
        '<row r="2"><c r="A2" s="1" t="s"><v>1</v></c><c r="B2" s="1" t="s"><v>2</v></c><c r="C2" s="1" t="s"><v>3</v></c><c r="D2" s="1" t="s"><v>4</v></c></row>' +
        '<row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3" s="4"><v>45306</v></c><c r="C3" t="s"><v>8</v></c><c r="D3" s="2"><v>7000</v></c></row>' +
        '<row r="4"><c r="A4" t="s"><v>6</v></c><c r="B4" s="4"><v>45337</v></c><c r="C4" t="s"><v>8</v></c><c r="D4" s="2"><v>9500</v></c></row>' +
        '<row r="5"><c r="A5" t="s"><v>7</v></c><c r="B5" s="4"><v>45337</v></c><c r="C5" t="s"><v>8</v></c><c r="D5" s="2"><v>1500</v></c></row>' +
        '<row r="7"><c r="A7" s="1" t="s"><v>9</v></c><c r="D7" s="3"><f>SUM(D3:D5)</f><v>18000</v></c></row>',
      after:
        '<mergeCells count="1"><mergeCell ref="A1:D1"/></mergeCells>' +
        '<hyperlinks><hyperlink ref="C3" r:id="rId1"/><hyperlink ref="C4:C5" r:id="rId2"/></hyperlinks>',
      links: ['https://example.com/laptop', 'https://example.com/desktop'],
    },
    {
      name: 'Notes',
      rows: '<row r="1"><c r="A1" t="s"><v>10</v></c></row><row r="2"><c r="A2"><f>SUM(Plan!D3:D5)</f></c></row>',
    },
    { name: 'Later', rows: '' },
  ],
}
