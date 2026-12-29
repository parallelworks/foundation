// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UIProvider } from '../../components/Provider'
import { BUDGET, workbookBytes } from '../../test/workbook'
import { FilePreviewDialog, type FilePreviewDialogProps } from './Dialog'

vi.mock('../../editor/Monaco', () => ({
  default: (props: { value: string; openAt?: { start: number; end: number } }) => {
    // The editor reads the lines once, as it is made.
    const [openAt] = useState(props.openAt)
    return <pre data-open-at={openAt && `${openAt.start}-${openAt.end}`}>{props.value}</pre>
  },
}))

const scrolledTo = vi.fn()

beforeEach(() => {
  scrolledTo.mockClear()
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo(this.textContent)
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function serve(text: () => BodyInit) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(text()))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function dialog(props: Partial<FilePreviewDialogProps> & { name: string }) {
  const all: FilePreviewDialogProps = {
    path: props.name,
    locate: async () => ({ url: '/content', size: 12 }),
    onDownload: vi.fn(),
    onClose: vi.fn(),
    ...props,
  }
  return (
    <StrictMode>
      <UIProvider>
        <FilePreviewDialog {...all} />
      </UIProvider>
    </StrictMode>
  )
}

describe('FilePreviewDialog', () => {
  it('shows one file with no arrows, URI or signed-link badge', async () => {
    serve(() => 'package main\n')
    render(dialog({ name: 'main.go' }))
    const shown = await screen.findByRole('dialog', { name: 'main.go' })
    expect(await within(shown).findByText('package main')).toBeInTheDocument()
    for (const name of ['Previous file', 'Next file', 'Copy URI']) {
      expect(within(shown).queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(within(shown).queryByText('Streamed')).not.toBeInTheDocument()
    expect(within(shown).getByText('12 B')).toBeInTheDocument()
  })

  it('offers a file it cannot draw as a download, without reading it', async () => {
    const fetchMock = serve(() => '')
    const onDownload = vi.fn()
    render(dialog({ name: 'plan.docx', onDownload }))
    expect(await screen.findByText('Preview not available')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Download instead' }))
    expect(onDownload).toHaveBeenCalledExactlyOnceWith()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("says why a file can't be read in the host's words, with nothing to download", async () => {
    render(
      dialog({
        name: 'plan.docx',
        locate: async () => {
          throw new Error('403')
        },
        errorMessage: (error) => `Refused: ${(error as Error).message}`,
      }),
    )
    expect(await screen.findByText('Refused: 403')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download instead' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()
  })

  it('says nothing about a file until the host has found it', async () => {
    let find = () => {}
    const finding = new Promise<void>((resolve) => {
      find = resolve
    })
    render(
      dialog({
        name: 'plan.docx',
        locate: async () => {
          await finding
          return { url: '/content' }
        },
      }),
    )
    expect(await screen.findByLabelText('Loading preview…')).toBeInTheDocument()
    expect(screen.queryByText('Preview not available')).not.toBeInTheDocument()
    find()
    expect(await screen.findByRole('button', { name: 'Download instead' })).toBeInTheDocument()
  })

  it("asks the host about an error the explorer would call a storage service's", async () => {
    const refusal = Object.assign(new Error('Forbidden'), {
      isAxiosError: true,
      response: { status: 403 },
    })
    render(
      dialog({
        name: 'plan.docx',
        locate: async () => {
          throw refusal
        },
        errorMessage: (error) => (error === refusal ? 'Ask its owner for access.' : undefined),
      }),
    )
    expect(await screen.findByText('Ask its owner for access.')).toBeInTheDocument()
  })

  it("offers the download, not a storage service's sharing rules, when a read fails", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    render(dialog({ name: 'notes.txt' }))
    expect(await screen.findByText("Couldn't load preview")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download instead' })).toBeInTheDocument()
    expect(screen.queryByText(/CORS/)).not.toBeInTheDocument()
  })

  it('keeps the zoom while its host draws again, and fits the next file', async () => {
    const view = render(dialog({ name: 'chart.png' }))
    await screen.findByRole('img', { name: 'chart.png' })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    view.rerender(dialog({ name: 'chart.png' }))
    expect(screen.getByText('125%')).toBeInTheDocument()
    view.rerender(dialog({ name: 'other.png' }))
    expect(await screen.findByText('100%')).toBeInTheDocument()
  })

  it('takes nothing from a file found after it moved on to another', async () => {
    let findFirst = () => {}
    const first = new Promise<void>((resolve) => {
      findFirst = resolve
    })
    const view = render(
      dialog({
        name: 'first.docx',
        locate: async () => {
          await first
          return { url: '/first', size: 1 }
        },
      }),
    )
    view.rerender(dialog({ name: 'second.docx' }))
    expect(await screen.findByText('12 B')).toBeInTheDocument()
    await act(async () => findFirst())
    expect(screen.getByText('12 B')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download instead' })).toBeInTheDocument()
  })

  it("shows a workbook's sheets, one at a time", async () => {
    const fetchMock = serve(() => workbookBytes(BUDGET))
    render(dialog({ name: 'budget.xlsx' }))
    expect(await screen.findByRole('cell', { name: '$18,000' })).toBeInTheDocument()
    expect(screen.getByText('7 rows · 4 columns')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'A',
      'B',
      'C',
      'D',
    ])
    const [link] = screen.getAllByRole('link', { name: /Open page/ })
    expect(link).toHaveAttribute('href', 'https://example.com/laptop')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')

    fireEvent.click(screen.getByRole('tab', { name: 'Notes' }))
    expect(await screen.findByRole('cell', { name: '=SUM(Plan!D3:D5)' })).toBeInTheDocument()
    expect(screen.queryByText('$18,000')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Later' }))
    expect(await screen.findByText('This sheet is empty.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it("draws a workbook's links with the host's element", async () => {
    serve(() => workbookBytes(BUDGET))
    render(
      dialog({
        name: 'budget.xlsx',
        markdownComponents: { a: ({ children }) => <span data-testid="inert">{children}</span> },
      }),
    )
    expect(await screen.findAllByTestId('inert')).toHaveLength(3)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it("cuts a workbook at the host's row limit, and shows no tabs for a lone sheet", async () => {
    serve(() => workbookBytes({ ...BUDGET, sheets: BUDGET.sheets.slice(0, 1) }))
    render(dialog({ name: 'budget.xlsx', limits: { tabularRows: 3 } }))
    expect(await screen.findByText('First 3 rows · 4 columns')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '$7,000' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: '$9,500' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  })

  it("offers a workbook it can't read as a download", async () => {
    serve(() => 'spreadsheet')
    const onDownload = vi.fn()
    render(dialog({ name: 'budget.xlsx', onDownload }))
    expect(await screen.findByText(/This workbook couldn't be read/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Download instead' }))
    expect(onDownload).toHaveBeenCalledOnce()
  })

  it('leaves a workbook over the size limit unread', async () => {
    const fetchMock = serve(() => '')
    render(dialog({ name: 'budget.xlsx', limits: { tabularBytes: 4 } }))
    expect(await screen.findByText(/too large to preview/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stops reading a file as it closes', async () => {
    const signals: (AbortSignal | null | undefined)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        signals.push(init?.signal)
        return new Promise(() => {})
      }),
    )
    const view = render(dialog({ name: 'notes.txt' }))
    await waitFor(() => expect(signals.at(-1)?.aborted).toBe(false))
    view.unmount()
    expect(signals.every((signal) => signal?.aborted)).toBe(true)
  })

  it("draws a notebook's Markdown with the host's elements", async () => {
    serve(() =>
      JSON.stringify({
        cells: [{ cell_type: 'markdown', source: '[site](https://example.com)' }],
      }),
    )
    render(
      dialog({
        name: 'run.ipynb',
        markdownComponents: { a: ({ children }) => <span data-testid="inert">{children}</span> },
      }),
    )
    expect(await screen.findByTestId('inert')).toHaveTextContent('site')
  })

  it('refuses a file past the transfer limit', async () => {
    render(dialog({ name: 'plan.docx', transferLimitBytes: 5 }))
    await screen.findByText('12 B')
    expect(screen.queryByRole('button', { name: 'Download instead' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Download the file to view it/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /5 B/ })).toBeDisabled()
  })

  it('reads the file again each time it opens', async () => {
    let text = 'first'
    serve(() => text)
    const view = render(dialog({ name: 'notes.txt' }))
    expect(await screen.findByText('first')).toBeInTheDocument()
    view.rerender(<StrictMode />)
    text = 'second'
    view.rerender(dialog({ name: 'notes.txt' }))
    expect(await screen.findByText('second')).toBeInTheDocument()
  })

  it('opens source at the lines asked for, reading past the line cap to reach them', async () => {
    serve(() => 'one\ntwo\nthree\nfour\nfive\n')
    render(dialog({ name: 'main.go', lines: { start: 3, end: 4 }, limits: { codeLines: 1 } }))
    const source = await screen.findByText(/four/)
    expect(source).toHaveAttribute('data-open-at', '3-4')
    expect(source).not.toHaveTextContent('five')
  })

  it('marks the lines again on the way back from the end of the file', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const tail = new Headers(init?.headers).has('Range')
        return new Response('one\ntwo\nthree\nfour\nfive\n', { status: tail ? 206 : 200 })
      }),
    )
    render(
      dialog({
        name: 'main.go',
        locate: async () => ({ url: '/content' }),
        lines: { start: 3, end: 4 },
        limits: { codeLines: 1 },
      }),
    )
    expect(await screen.findByText(/four/)).toHaveAttribute('data-open-at', '3-4')
    fireEvent.click(screen.getByRole('button', { name: 'Tail' }))
    expect(await screen.findByText(/five/)).not.toHaveAttribute('data-open-at')
    fireEvent.click(screen.getByRole('button', { name: 'Head' }))
    await waitFor(() => expect(screen.getByText(/four/)).toHaveAttribute('data-open-at', '3-4'))
  })

  it("opens Markdown at a heading, and draws it with the host's elements", async () => {
    serve(() => '# Setup\n\n## Setup\n\n[site](https://example.com)\n')
    render(
      dialog({
        name: 'README.md',
        heading: 'setup-1',
        markdownComponents: { a: ({ children }) => <span data-testid="inert">{children}</span> },
      }),
    )
    await waitFor(() => expect(scrolledTo).toHaveBeenCalledWith('Setup'))
    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus()
    expect(await screen.findByTestId('inert')).toHaveTextContent('site')
  })
})
