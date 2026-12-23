import { format, getFormatFromId, isDateFormat } from 'numfmt'
import { openZip, readZipText, type Zip } from './zip'

/** Past this a sheet is cut short, and any other part refused. */
const MAX_PART_BYTES = 64 * 1024 * 1024
const MAX_COLUMNS = 100
const MAX_COLUMN_PX = 600
const FIRST_CUSTOM_FORMAT = 164
/** Days between 1900, which a date's serial number counts from, and 1904, which some workbooks
 *  count from instead. */
const DAYS_TO_1904 = 1462

type Align = 'left' | 'center' | 'right'

export interface SheetCell {
  text: string
  bold: boolean
  align: Align | undefined
  /** Whether the text has to stay on one line, as a number does. */
  number: boolean
  /** The text is a formula, which the file holds no result for. */
  formula: boolean
  href: string | undefined
  rowSpan: number
  colSpan: number
}

export interface SheetGrid {
  columns: { name: string; width: number | undefined }[]
  /** `cells` is by column: undefined for an empty cell, null for one a merged cell covers. */
  rows: { number: number; cells: (SheetCell | null | undefined)[] }[]
  moreRows: boolean
  moreColumns: boolean
}

export interface SheetOptions {
  maxRows: number
  /** The locale numbers and dates read in. */
  locale: string | undefined
}

export interface WorkbookSheet {
  name: string
  read: (options: SheetOptions) => Promise<SheetGrid>
}

interface CellStyle {
  pattern: string
  bold: boolean
  align: Align | undefined
}

interface Book {
  zip: Zip
  dates1904: boolean
  styles: (locale: string | undefined) => Promise<CellStyle[]>
  sharedStrings: () => Promise<string>
}

interface Range {
  top: number
  left: number
  bottom: number
  right: number
}

function parseXml(text: string): Document {
  const parsed = new DOMParser().parseFromString(text, 'application/xml')
  if (parsed.getElementsByTagName('parsererror').length > 0) {
    throw new Error('damaged workbook part')
  }
  return parsed
}

// Some writers prefix every element, as in <x:row>, so elements are found by local name.
function all(within: Document | Element, name: string): Element[] {
  return [...within.getElementsByTagNameNS('*', name)]
}

function child(of: Element, name: string): Element | undefined {
  return [...of.children].find((element) => element.localName === name)
}

function isOn(element: Element | undefined, attribute = 'val'): boolean {
  const value = element?.getAttribute(attribute)
  return element !== undefined && (value === null || value === '1' || value === 'true')
}

async function readPart(zip: Zip, name: string): Promise<string | undefined> {
  const part = await readZipText(zip, name, MAX_PART_BYTES)
  if (part?.cut) {
    throw new Error('workbook part too large')
  }
  return part?.text
}

interface Relationship {
  id: string
  type: string
  target: string
  external: boolean
}

async function readRelationships(zip: Zip, part: string): Promise<Relationship[]> {
  const slash = part.lastIndexOf('/') + 1
  const text = await readPart(zip, `${part.slice(0, slash)}_rels/${part.slice(slash)}.rels`)
  if (text === undefined) {
    return []
  }
  return all(parseXml(text), 'Relationship').map((relationship) => {
    const target = relationship.getAttribute('Target') ?? ''
    const external = relationship.getAttribute('TargetMode') === 'External'
    return {
      id: relationship.getAttribute('Id') ?? '',
      type: relationship.getAttribute('Type')?.split('/').at(-1) ?? '',
      target: external ? target : partName(target, part),
      external,
    }
  })
}

/** A target is relative to the part that names it, or starts at the package's root. */
function partName(target: string, from: string): string {
  return decodeURIComponent(new URL(target, `https://package.invalid/${from}`).pathname.slice(1))
}

function relationshipId(element: Element): string | undefined {
  return [...element.attributes].find(
    (attribute) => attribute.localName === 'id' && attribute.namespaceURI !== null,
  )?.value
}

/** Lists the sheets a reader of the workbook sees. Throws on what isn't a zip of XML
 *  parts, which a workbook protected with a password isn't. */
export async function openWorkbook(bytes: Uint8Array<ArrayBuffer>): Promise<WorkbookSheet[]> {
  const zip = openZip(bytes)
  const main = (await readRelationships(zip, '')).find(({ type }) => type === 'officeDocument')
  const mainPart = main?.target ?? 'xl/workbook.xml'
  const text = await readPart(zip, mainPart)
  if (text === undefined) {
    throw new Error('not a workbook')
  }
  const workbook = parseXml(text)
  const relationships = await readRelationships(zip, mainPart)
  const partOf = (type: string) => relationships.find((related) => related.type === type)?.target
  const read = async (type: string) => {
    const part = partOf(type)
    return part === undefined ? undefined : await readPart(zip, part)
  }
  let sharedStrings: Promise<string> | undefined
  const book: Book = {
    zip,
    dates1904: all(workbook, 'workbookPr').some(
      (settings) => settings.hasAttribute('date1904') && isOn(settings, 'date1904'),
    ),
    styles: remember(async (locale) => parseStyles(await read('styles'), locale)),
    sharedStrings: () => {
      sharedStrings ??= read('sharedStrings').then((part) => part ?? '')
      return sharedStrings
    },
  }

  const sheets = all(workbook, 'sheet').flatMap((sheet): WorkbookSheet[] => {
    const id = relationshipId(sheet)
    const related = relationships.find((relationship) => relationship.id === id)
    if (related?.type !== 'worksheet' || (sheet.getAttribute('state') ?? 'visible') !== 'visible') {
      return []
    }
    return [
      {
        name: sheet.getAttribute('name') ?? '',
        read: remember(
          (options) => readSheet(book, related.target, options),
          ({ maxRows, locale }) => `${maxRows} ${locale}`,
        ),
      },
    ]
  })
  if (sheets.length === 0) {
    throw new Error('no sheets to show')
  }
  return sheets
}

/** Keeps a failure from being reported as unhandled when it comes before a component that asked
 *  for the promise starts waiting on it. */
export function handled<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {})
  return promise
}

/** Calls `load` once for each argument, so that a component reads the same promise each time it
 *  draws. */
function remember<Argument, Result>(
  load: (argument: Argument) => Promise<Result>,
  toKey: (argument: Argument) => unknown = (argument) => argument,
): (argument: Argument) => Promise<Result> {
  const loaded = new Map<unknown, Promise<Result>>()
  return (argument) => {
    const key = toKey(argument)
    const result = loaded.get(key) ?? handled(load(argument))
    loaded.set(key, result)
    return result
  }
}

/** What a built-in format id shows. A date's order is the reader's, but not a currency's symbol,
 *  which would turn dollars into the reader's own money. */
function builtInPattern(id: number, locale: string | undefined): string {
  if (id >= FIRST_CUSTOM_FORMAT) {
    return 'General'
  }
  const pattern = getFormatFromId(id)
  return isDateFormat(pattern) && locale ? getFormatFromId(id, locale) : pattern
}

function parseStyles(text: string | undefined, locale: string | undefined): CellStyle[] {
  if (text === undefined) {
    return []
  }
  const styles = parseXml(text)
  const patterns = new Map(
    all(styles, 'numFmts')
      .flatMap((formats) => all(formats, 'numFmt'))
      .map((numFmt) => [
        Number(numFmt.getAttribute('numFmtId')),
        numFmt.getAttribute('formatCode') ?? 'General',
      ]),
  )
  const bold = all(styles, 'fonts')
    .flatMap((fonts) => all(fonts, 'font'))
    .map((font) => isOn(child(font, 'b')))
  return all(styles, 'cellXfs')
    .flatMap((formats) => all(formats, 'xf'))
    .map((xf) => {
      const id = Number(xf.getAttribute('numFmtId') ?? 0)
      return {
        pattern: patterns.get(id) ?? builtInPattern(id, locale),
        bold: bold[Number(xf.getAttribute('fontId') ?? 0)] ?? false,
        align: alignment(child(xf, 'alignment')?.getAttribute('horizontal')),
      }
    })
}

function alignment(horizontal: string | null | undefined): Align | undefined {
  if (horizontal === 'centerContinuous') {
    return 'center'
  }
  return horizontal === 'left' || horizontal === 'center' || horizontal === 'right'
    ? horizontal
    : undefined
}

/** Leaves out the rows past `maxRows` before the sheet is parsed, keeping what follows them:
 *  its merged cells and links. */
function cutRows(
  { text, cut }: { text: string; cut: boolean },
  maxRows: number,
): { text: string; moreRows: boolean } {
  const rowEnd = /<\/(?:([\w.-]+):)?row\s*>/g
  let kept = 0
  let prefix = ''
  for (let rows = 0; rows <= maxRows; rows++) {
    const match = rowEnd.exec(text)
    if (!match) {
      break
    }
    kept = rowEnd.lastIndex
    prefix = match[1] ? `${match[1]}:` : ''
  }
  if (kept === 0) {
    return { text, moreRows: false }
  }
  const dataEnd = `</${prefix}sheetData>`
  const rest = text.indexOf(dataEnd, kept)
  if (rest !== -1) {
    return {
      text: text.slice(0, kept) + text.slice(rest),
      moreRows: holdsValue(text.slice(kept, rest)),
    }
  }
  return cut
    ? { text: `${text.slice(0, kept)}${dataEnd}</${prefix}worksheet>`, moreRows: true }
    : { text, moreRows: false }
}

/** Some writers fill a sheet up to a thousand rows with cells that hold only a style. */
function holdsValue(rows: string): boolean {
  return /<(?:[\w.-]+:)?(?:v|f|is)[\s>]/.test(rows)
}

function columnIndex(letters: string): number {
  let index = 0
  for (const letter of letters) {
    index = index * 26 + letter.charCodeAt(0) - 64
  }
  return index - 1
}

function columnName(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26))
  return index < 26 ? letter : columnName(Math.floor(index / 26) - 1) + letter
}

function parseRange(ref: string | null): Range | undefined {
  const match = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(ref ?? '')
  if (!match) {
    return undefined
  }
  const [, left = '', top = '', right = left, bottom = top] = match
  return {
    top: Number(top),
    left: columnIndex(left),
    bottom: Number(bottom),
    right: columnIndex(right),
  }
}

/** The text of a string that can be split into runs of different fonts, without the reading
 *  aids that East Asian text carries beside it. */
function richText(element: Element): string {
  return [...element.children]
    .flatMap((part) => (part.localName === 'r' ? [...part.children] : [part]))
    .filter((part) => part.localName === 't')
    .map((part) => part.textContent ?? '')
    .join('')
    .replace(/_x([0-9A-F]{4})_/gi, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    )
    .replace(/\r\n?/g, '\n')
}

/** Reads the strings at `indexes` alone, since a workbook can share far more of them than one
 *  sheet's first rows use. */
function pickStrings(text: string, indexes: Set<number>): Map<number, string> {
  const picked = new Map<number, string>()
  const root = /<(?:([\w.-]+):)?sst(?:\s[^>]*)?>/.exec(text)
  if (!root || indexes.size === 0) {
    return picked
  }
  const last = Math.max(...indexes)
  const item = /<((?:[\w.-]+:)?si)(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/\1\s*>)/g
  item.lastIndex = root.index + root[0].length
  const order: number[] = []
  const items: string[] = []
  for (let index = 0; index <= last; index++) {
    const match = item.exec(text)
    if (!match) {
      break
    }
    if (indexes.has(index)) {
      order.push(index)
      items.push(match[0])
    }
  }
  const close = `</${root[1] ? `${root[1]}:` : ''}sst>`
  const parsed = parseXml(`${root[0]}${items.join('')}${close}`)
  all(parsed, 'si').forEach((si, i) => {
    picked.set(order[i] ?? -1, richText(si))
  })
  return picked
}

interface FoundCell {
  row: number
  column: number
  element: Element
}

function findCells(rows: Element[]): { cells: FoundCell[]; hiddenRows: Set<number> } {
  const cells: FoundCell[] = []
  const hiddenRows = new Set<number>()
  let row = 0
  for (const rowElement of rows) {
    // A row or cell that doesn't say where it is follows the one before it.
    row = Number(rowElement.getAttribute('r') ?? row + 1)
    if (rowElement.hasAttribute('hidden') && isOn(rowElement, 'hidden')) {
      hiddenRows.add(row)
    }
    let column = -1
    for (const element of rowElement.children) {
      if (element.localName === 'c') {
        column = parseRange(element.getAttribute('r'))?.left ?? column + 1
        cells.push({ row, column, element })
      }
    }
  }
  return { cells, hiddenRows }
}

function formatValue(value: number | string, pattern: string, book: Book, locale?: string): string {
  try {
    const moved = typeof value === 'number' && book.dates1904 && isDateFormat(pattern)
    return format(pattern, moved ? value + DAYS_TO_1904 : value, locale ? { locale } : {})
  } catch {
    return String(value)
  }
}

function readCell(
  element: Element,
  style: CellStyle | undefined,
  strings: Map<number, string>,
  book: Book,
  locale: string | undefined,
): Pick<SheetCell, 'text' | 'number' | 'formula'> & { centered?: boolean } {
  const type = element.getAttribute('t') ?? 'n'
  const pattern = style?.pattern ?? 'General'
  const value = child(element, 'v')?.textContent ?? ''
  const plain = { number: false, formula: false }
  if (type === 'inlineStr') {
    const inline = child(element, 'is')
    return { ...plain, text: formatValue(inline ? richText(inline) : '', pattern, book) }
  }
  if (type === 's') {
    const shared = value === '' ? '' : strings.get(Number(value))
    if (shared === undefined) {
      throw new Error('missing shared string')
    }
    return { ...plain, text: formatValue(shared, pattern, book) }
  }
  if (type === 'str') {
    return { ...plain, text: formatValue(value, pattern, book) }
  }
  if (value === '') {
    // Libraries that write a workbook without calculating it leave out each formula's result.
    const formula = child(element, 'f')?.textContent
    return formula ? { number: false, formula: true, text: `=${formula}` } : { ...plain, text: '' }
  }
  if (type === 'b') {
    return { ...plain, text: value === '1' ? 'TRUE' : 'FALSE', centered: true }
  }
  const number = Number(value)
  if (type !== 'n' || Number.isNaN(number)) {
    return { ...plain, text: value, centered: type === 'e' }
  }
  return { number: true, formula: false, text: formatValue(number, pattern, book, locale) }
}

/** An address a link can open on its own: one relative to where the workbook was saved would
 *  open a page of the host instead. */
function webAddress(target: string): string | undefined {
  return /^(?:https?|mailto):/i.test(target) ? target : undefined
}

/** Each linked cell's address, by its place. */
function readLinks(
  sheet: Document,
  relationships: Relationship[],
  maxRows: number,
): Map<string, string> {
  const targets = new Map(
    relationships.flatMap(({ id, target, external }) => {
      const href = external ? webAddress(target) : undefined
      return href ? [[id, href] as const] : []
    }),
  )
  const links = new Map<string, string>()
  for (const link of all(sheet, 'hyperlink')) {
    const range = parseRange(link.getAttribute('ref'))
    const href = targets.get(relationshipId(link) ?? '')
    if (range && href) {
      for (const row of numbersBetween(range.top, Math.min(range.bottom, maxRows))) {
        for (const column of numbersBetween(range.left, Math.min(range.right, MAX_COLUMNS - 1))) {
          links.set(`${row},${column}`, href)
        }
      }
    }
  }
  return links
}

function hiddenAndSizedColumns(sheet: Document) {
  const hidden = new Set<number>()
  const widths = new Map<number, number>()
  for (const col of all(sheet, 'col')) {
    const first = Number(col.getAttribute('min')) - 1
    const last = Math.min(Number(col.getAttribute('max')) - 1, MAX_COLUMNS)
    const width = Number(col.getAttribute('width'))
    for (let column = first; column <= last; column++) {
      if (col.hasAttribute('hidden') && isOn(col, 'hidden')) {
        hidden.add(column)
      }
      if (width > 0) {
        // A width counts characters of the default font, about 7px each, and 5px of padding.
        widths.set(column, Math.min(Math.round(width * 7 + 5), MAX_COLUMN_PX))
      }
    }
  }
  return { hidden, widths }
}

async function readSheet(
  book: Book,
  part: string,
  { maxRows, locale }: SheetOptions,
): Promise<SheetGrid> {
  const [source, styles, relationships] = await Promise.all([
    readZipText(book.zip, part, MAX_PART_BYTES),
    book.styles(locale),
    readRelationships(book.zip, part),
  ])
  if (!source) {
    throw new Error('missing sheet')
  }
  const { text, moreRows: rowsCut } = cutRows(source, maxRows)
  const sheet = parseXml(text)
  const { cells: found, hiddenRows } = findCells(all(sheet, 'row'))
  const inReach = found.filter(({ row, column }) => row <= maxRows && column < MAX_COLUMNS)
  const shared = new Set(
    inReach
      .filter(({ element }) => element.getAttribute('t') === 's')
      .map(({ element }) => Number(child(element, 'v')?.textContent || Number.NaN))
      .filter((index) => !Number.isNaN(index)),
  )
  const strings = shared.size > 0 ? pickStrings(await book.sharedStrings(), shared) : new Map()

  const links = readLinks(sheet, relationships, maxRows)

  const cells = new Map<string, SheetCell>()
  let lastRow = 0
  let lastColumn = -1
  for (const { row, column, element } of inReach) {
    const style = styles[Number(element.getAttribute('s') ?? 0)]
    const { centered, ...content } = readCell(element, style, strings, book, locale)
    if (content.text === '') {
      continue
    }
    cells.set(`${row},${column}`, {
      ...content,
      bold: style?.bold ?? false,
      align: style?.align ?? (centered ? 'center' : content.number ? 'right' : undefined),
      href: links.get(`${row},${column}`),
      rowSpan: 1,
      colSpan: 1,
    })
    lastRow = Math.max(lastRow, row)
    lastColumn = Math.max(lastColumn, column)
  }

  const beyond = found.filter(({ element }) => element.children.length > 0)
  const moreRows = rowsCut || beyond.some(({ row }) => row > maxRows)
  const moreColumns = beyond.some(({ column }) => column >= MAX_COLUMNS)
  const { hidden: hiddenColumns, widths } = hiddenAndSizedColumns(sheet)
  const shownRows = numbersBetween(1, moreRows ? maxRows : lastRow).filter(
    (row) => !hiddenRows.has(row),
  )
  const shownColumns = numbersBetween(0, moreColumns ? MAX_COLUMNS - 1 : lastColumn).filter(
    (column) => !hiddenColumns.has(column),
  )
  const covered = mergeCells(
    cells,
    all(sheet, 'mergeCell').flatMap((merge) => parseRange(merge.getAttribute('ref')) ?? []),
    shownRows,
    shownColumns,
  )

  return {
    columns: shownColumns.map((column) => ({
      name: columnName(column),
      width: widths.get(column),
    })),
    rows: shownRows.map((row) => ({
      number: row,
      cells: shownColumns.map((column) => {
        const at = `${row},${column}`
        return covered.has(at) ? null : cells.get(at)
      }),
    })),
    moreRows,
    moreColumns,
  }
}

function numbersBetween(first: number, last: number): number[] {
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i)
}

/** Stretches each merged cell over the rows and columns of it that show, and returns the places
 *  it covers. Its content moves to the first of them, which hiding a row or column can change. */
function mergeCells(
  cells: Map<string, SheetCell>,
  merges: Range[],
  shownRows: number[],
  shownColumns: number[],
): Set<string> {
  const covered = new Set<string>()
  for (const merge of merges) {
    const cell = cells.get(`${merge.top},${merge.left}`)
    if (!cell) {
      continue
    }
    const rows = shownRows.filter((row) => row >= merge.top && row <= merge.bottom)
    const columns = shownColumns.filter((column) => column >= merge.left && column <= merge.right)
    if (rows.length === 0 || columns.length === 0) {
      continue
    }
    for (const row of rows) {
      for (const column of columns) {
        covered.add(`${row},${column}`)
      }
    }
    const first = `${rows[0]},${columns[0]}`
    covered.delete(first)
    cells.set(first, { ...cell, rowSpan: rows.length, colSpan: columns.length })
  }
  return covered
}
