import { type ReactNode, useEffect, useState } from 'react'
import { ExternalLink } from '../../components/ExternalLink'
import { withPositionKeys } from '../../components/keys'
import { useLocale } from '../../components/locale'
import type { MarkdownProps } from '../../components/Markdown'
import { Tabs } from '../../components/Tabs'
import { cx } from '../../cx'
import { useFileExplorerStrings } from '../strings'
import { handled, openWorkbook, type SheetCell, type WorkbookSheet } from './workbook'

const ALIGNED = { left: 'text-left', center: 'text-center', right: 'text-right' }

const opened = new WeakMap<Uint8Array, Promise<WorkbookSheet[]>>()

/** Opens each workbook once, so that mounting its preview again finds the sheets already read. */
function sheetsOf(bytes: Uint8Array<ArrayBuffer>): Promise<WorkbookSheet[]> {
  const sheets = opened.get(bytes) ?? handled(openWorkbook(bytes))
  opened.set(bytes, sheets)
  return sheets
}

/** What `promise` resolves to: undefined until it does, and null when it fails. */
function useSettled<T>(promise: Promise<T>): T | null | undefined {
  const [settled, setSettled] = useState<{ promise: Promise<T>; value: T | null }>()
  useEffect(() => {
    let canceled = false
    const settle = (value: T | null) => {
      if (!canceled) {
        setSettled({ promise, value })
      }
    }
    promise.then(settle, () => settle(null))
    return () => {
      canceled = true
    }
  }, [promise])
  return settled?.promise === promise ? settled.value : undefined
}

type LinkComponent = NonNullable<MarkdownProps['components']>['a']

interface WorkbookTableProps {
  bytes: Uint8Array<ArrayBuffer>
  maxRows: number
  /** Shown in place of a workbook, or one of its sheets, that can't be read. */
  unreadable: ReactNode
  loading: ReactNode
  /** Draws a cell's link in place of one that opens in a new tab. */
  link: LinkComponent | undefined
}

/** A workbook's sheets, one at a time, with the values its cells show. */
export function WorkbookTable({ bytes, maxRows, unreadable, loading, link }: WorkbookTableProps) {
  const t = useFileExplorerStrings()
  const sheets = useSettled(sheetsOf(bytes))
  const [current, setCurrent] = useState('0')
  const sheet = sheets?.[Number(current)]
  if (sheets === undefined) {
    return loading
  }
  if (!sheets || !sheet) {
    return unreadable
  }
  return (
    <div className="flex h-full w-full flex-col bg-(--theme-app-bg)">
      <Tabs
        label={t.preview.sheets}
        items={sheets.map(({ name }, index) => ({ value: String(index), label: name }))}
        value={current}
        onValueChange={setCurrent}
        className="shrink-0 bg-(--theme-panel-bg) px-2"
      />
      <Sheet
        key={current}
        sheet={sheet}
        maxRows={maxRows}
        unreadable={unreadable}
        loading={loading}
        link={link}
      />
    </div>
  )
}

function Sheet({
  sheet,
  maxRows,
  unreadable,
  loading,
  link,
}: Omit<WorkbookTableProps, 'bytes'> & { sheet: WorkbookSheet }) {
  const t = useFileExplorerStrings()
  const locale = useLocale()
  const grid = useSettled(sheet.read({ maxRows, locale }))
  if (!grid) {
    return <div className="min-h-0 flex-1">{grid === null ? unreadable : loading}</div>
  }
  const { columns, rows, moreRows, moreColumns } = grid
  if (rows.length === 0 || columns.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-sm theme-muted-text">
        {t.preview.sheetEmpty}
      </div>
    )
  }
  const describe = moreColumns
    ? t.preview.sheetFirstColumns
    : moreRows
      ? t.preview.csvFirstRows
      : t.preview.csvRows
  const heading =
    'border-r border-b theme-border bg-(--theme-panel-bg) px-2 py-1 text-center font-normal theme-muted-text'
  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto">
        {/* Separate borders, since collapsed ones stay behind when a heading sticks. */}
        <table className="w-max border-separate border-spacing-0 text-xs">
          <colgroup>
            <col />
            {columns.map(({ name, width }) => (
              <col key={name} style={width === undefined ? undefined : { width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <td className={cx(heading, 'sticky top-0 left-0 z-20')} />
              {columns.map(({ name }) => (
                <th key={name} scope="col" className={cx(heading, 'sticky top-0 z-10 min-w-16')}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ number, cells }) => (
              <tr key={number}>
                <th scope="row" className={cx(heading, 'sticky left-0 z-10 min-w-11 tabular-nums')}>
                  {number}
                </th>
                {withPositionKeys(cells, 'cell').map(
                  ({ key, item }) => item !== null && <Cell key={key} cell={item} link={link} />,
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="shrink-0 border-t theme-border px-3.5 py-1.5 font-mono text-[11px] theme-muted-text">
        {describe(rows.length, columns.length)}
      </div>
    </>
  )
}

function Cell({
  cell,
  link: Link = ExternalLink,
}: {
  cell: SheetCell | undefined
  link: LinkComponent | undefined
}) {
  const box = 'h-6 border-r border-b theme-border px-2 py-1'
  if (!cell) {
    return <td className={box} />
  }
  const { text, bold, align, number, formula, href, rowSpan, colSpan } = cell
  return (
    <td
      rowSpan={rowSpan}
      colSpan={colSpan}
      className={cx(
        box,
        align && ALIGNED[align],
        bold && 'font-semibold',
        formula && 'font-mono theme-muted-text',
        number ? 'whitespace-pre tabular-nums' : 'whitespace-pre-wrap',
      )}
    >
      <div
        className={cx(
          // A merged cell fits the columns it covers rather than widening them.
          colSpan > 1 ? 'w-0 min-w-full wrap-break-word' : !number && 'max-w-96 wrap-break-word',
        )}
      >
        {href ? (
          <Link href={href} title={href} className="text-(--theme-link) hover:underline">
            {text}
          </Link>
        ) : (
          text
        )}
      </div>
    </td>
  )
}
