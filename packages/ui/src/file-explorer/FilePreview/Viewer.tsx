import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../components/Button'
import { ImageStage, ZOOM_FIT } from '../../components/ImageStage'
import { positionKeys, withPositionKeys } from '../../components/keys'
import { Loader } from '../../components/Loader'
import Markdown, { type MarkdownProps } from '../../components/Markdown'
import { LoadBoundary, onDemand } from '../../components/onDemand'
import { cx } from '../../cx'
import { Editor } from '../../editor/Editor'
import type { LineRange } from '../../editor/Monaco'
import { formatBytes } from '../../format'
import { DownloadIcon, FileIcon, LockIcon, MusicIcon, ZipIcon } from '../../icons'
import { FailureDetail } from '../errorText'
import { type CorsAwareRefresh, CorsIssuePreview } from '../helpers'
import type { TreeNode, TStorage } from '../lib/types'
import { exceededTransferLimit } from '../lib/utils'
import { useFileExplorerStrings } from '../strings'
import { findHeading } from './headings'
import { joinSource, type NotebookOutput, parseDelimited, parseNotebook, stripAnsi } from './parse'
import {
  getFileExtension,
  getMonacoLanguage,
  type PreviewKind,
  previewLimitsFor,
} from './previewType'
import { countLines } from './readCappedBytes'
import { useObjectBlobUrl } from './useObjectBlobUrl'
import { useObjectBytes } from './useObjectBytes'
import { useObjectText } from './useObjectText'

// Streamdown's table/mermaid fullscreen overlays portal to <body> at z-50, which
// renders behind the preview modal (--layer-modal). Disable them for previews.
const PREVIEW_MARKDOWN_CONTROLS = {
  table: { fullscreen: false },
  mermaid: { fullscreen: false },
}

const workbookTable = onDemand(() => import('./WorkbookTable'))

/** Where in a file the preview opens, and how the host draws its Markdown. */
export interface PreviewTarget {
  /** The 1-based lines of a text file to open at, scrolled into view and left marked. */
  lines?: LineRange | undefined
  /** The heading of a Markdown file to open at: a link's fragment, percent-decoded. */
  heading?: string | undefined
  /** Per-tag overrides for the elements of Markdown, a notebook's included, such as its links
   *  and images. A workbook draws its links with `a` too, so a host that keeps the links of a file
   *  inert keeps them all so. */
  markdownComponents?: MarkdownProps['components'] | undefined
}

interface FilePreviewViewerProps extends PreviewTarget {
  node: TreeNode
  kind: PreviewKind
  url: string | null
  urlLoading: boolean
  urlError: string | null
  /** The error's own text, shown under `urlError` as technical detail. */
  urlErrorDetail?: string | undefined
  /** Image zoom percentage; 100 fits the stage. */
  zoom?: number
  onDownload?: (() => void) | undefined
  storage?: TStorage | null
  /** Whether `url` is a storage service's, whose sharing rules can keep the page from reading it. */
  signed?: boolean
}

export function FilePreviewViewer({
  node,
  kind,
  url,
  urlLoading,
  urlError,
  urlErrorDetail,
  zoom = ZOOM_FIT,
  onDownload,
  storage = null,
  signed = true,
  lines,
  heading,
  markdownComponents,
}: FilePreviewViewerProps) {
  const t = useFileExplorerStrings()
  const [reloadNonce, setReloadNonce] = useState(0)
  const retryRead = useCallback<CorsAwareRefresh>(
    async (opts) => {
      if (opts?.silent) {
        if (!url) {
          return { corsError: true }
        }
        try {
          // This probes a signed preview URL outside the product API.
          const res = await fetch(url)
          res.body?.cancel().catch(() => {})
          return { corsError: false }
        } catch {
          return { corsError: true }
        }
      }
      setReloadNonce((n) => n + 1)
      return { corsError: false }
    },
    [url],
  )
  const onCorsRetry = signed ? retryRead : undefined

  if (urlError) {
    return (
      <NotPreviewable
        icon={<FileIcon className="h-9 w-9 theme-muted-text" />}
        title={t.preview.errorTitle}
        message={urlError}
        detail={urlErrorDetail}
        onDownload={onDownload}
      />
    )
  }

  const transferLimit = exceededTransferLimit(node, storage)
  // A host that can't offer the download yet is still finding the file, which may turn out missing.
  if (!url && !onDownload && transferLimit === undefined) {
    return <LinkLoading />
  }
  const tooLargeToDownload =
    transferLimit === undefined
      ? undefined
      : t.messages.transferLimitExceeded(formatBytes(transferLimit))

  if (kind === 'archive') {
    return (
      <NotPreviewable
        icon={<ZipIcon className="h-9 w-9 text-(--theme-link)" />}
        title={t.preview.archiveTitle}
        message={tooLargeToDownload ?? t.preview.archiveMessage}
        onDownload={onDownload}
      />
    )
  }

  if (kind === 'unsupported') {
    return (
      <NotPreviewable
        icon={<FileIcon className="h-9 w-9 theme-muted-text" />}
        title={t.preview.unsupportedTitle}
        message={tooLargeToDownload ?? t.preview.unsupportedMessage}
        onDownload={onDownload}
      />
    )
  }

  if (urlLoading || !url) {
    return <LinkLoading />
  }

  switch (kind) {
    case 'image':
      return (
        <ImageView node={node} url={url} zoom={zoom} onDownload={onDownload} storage={storage} />
      )
    case 'video':
      return <VideoView node={node} url={url} onDownload={onDownload} />
    case 'audio':
      return <AudioView node={node} url={url} onDownload={onDownload} />
    case 'pdf':
      return (
        <PdfView
          key={reloadNonce}
          node={node}
          url={url}
          onDownload={onDownload}
          storage={storage}
          onCorsRetry={onCorsRetry}
        />
      )
    case 'code':
      return (
        <CodeView
          key={reloadNonce}
          node={node}
          url={url}
          onDownload={onDownload}
          storage={storage}
          onCorsRetry={onCorsRetry}
          lines={lines}
          heading={heading}
          markdownComponents={markdownComponents}
        />
      )
    case 'csv':
      return (
        <CsvView
          key={reloadNonce}
          node={node}
          url={url}
          onDownload={onDownload}
          storage={storage}
          onCorsRetry={onCorsRetry}
        />
      )
    case 'workbook':
      return (
        <WorkbookView
          key={reloadNonce}
          node={node}
          url={url}
          onDownload={onDownload}
          storage={storage}
          onCorsRetry={onCorsRetry}
          markdownComponents={markdownComponents}
        />
      )
    case 'notebook':
      return (
        <NotebookView
          key={reloadNonce}
          node={node}
          url={url}
          onDownload={onDownload}
          storage={storage}
          onCorsRetry={onCorsRetry}
          markdownComponents={markdownComponents}
        />
      )
    default:
      return null
  }
}

function LinkLoading() {
  const t = useFileExplorerStrings()
  return (
    <div className="flex h-full w-full items-center justify-center">
      <Loader size={40} label={t.preview.loading} />
    </div>
  )
}

function ImageView({
  node,
  url,
  zoom,
  onDownload,
  storage,
}: {
  node: TreeNode
  url: string
  zoom: number
  onDownload?: (() => void) | undefined
  storage: TStorage | null
}) {
  const [hasError, setHasError] = useState(false)
  if (typeof node.size === 'number' && node.size > previewLimitsFor(storage).imageBytes) {
    return <TooLargeInline size={node.size} onDownload={onDownload} />
  }
  if (hasError) {
    return <PreviewError onDownload={onDownload} />
  }
  return (
    <ImageStage
      src={url}
      alt={node.name}
      zoom={zoom}
      className="bg-(--theme-app-bg) p-4"
      imageClassName="rounded-md shadow-lg"
      onError={() => setHasError(true)}
    />
  )
}

function VideoView({
  node,
  url,
  onDownload,
}: {
  node: TreeNode
  url: string
  onDownload?: (() => void) | undefined
}) {
  const [hasError, setHasError] = useState(false)
  if (hasError) {
    return <PreviewError onDownload={onDownload} />
  }
  return (
    <div className="h-full w-full bg-black">
      {/** biome-ignore lint/a11y/useMediaCaption: user content has no caption track */}
      <video
        src={url}
        controls
        className="h-full w-full object-contain"
        aria-label={node.name}
        onError={() => setHasError(true)}
      />
    </div>
  )
}

function AudioView({
  node,
  url,
  onDownload,
}: {
  node: TreeNode
  url: string
  onDownload?: (() => void) | undefined
}) {
  const [hasError, setHasError] = useState(false)
  if (hasError) {
    return <PreviewError onDownload={onDownload} />
  }
  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="flex w-full max-w-xl flex-col items-center gap-6">
        <div className="flex h-28 w-28 items-center justify-center rounded-2xl bg-linear-to-br from-(--theme-accent) to-(--theme-link) shadow-lg">
          <MusicIcon className="h-12 w-12 text-white" />
        </div>
        <div className="text-center">
          <div className="break-all font-medium">{node.name}</div>
          <div className="mt-0.5 text-xs theme-muted-text">
            {node.contentType}
            {typeof node.size === 'number' && ` · ${formatBytes(node.size)}`}
          </div>
        </div>
        {/** biome-ignore lint/a11y/useMediaCaption: user content has no caption track */}
        <audio
          src={url}
          controls
          className="w-full"
          aria-label={node.name}
          onError={() => setHasError(true)}
        />
      </div>
    </div>
  )
}

// Shared fallback for media load errors and fetch failures (e.g. a CORS-blocked object).
function PreviewError({ onDownload }: { onDownload?: (() => void) | undefined }) {
  const t = useFileExplorerStrings()
  return (
    <NotPreviewable
      icon={<FileIcon className="h-9 w-9 theme-muted-text" />}
      title={t.preview.errorTitle}
      message={t.preview.previewError}
      onDownload={onDownload}
    />
  )
}

interface FetchViewProps {
  node: TreeNode
  url: string
  onDownload?: (() => void) | undefined
  storage: TStorage | null
  /** Absent for a file no storage service's sharing rules apply to. */
  onCorsRetry: CorsAwareRefresh | undefined
}

function PdfView({ node, url, onDownload, storage, onCorsRetry }: FetchViewProps) {
  const { blobUrl, loading, error, tooLarge, corsError } = useObjectBlobUrl(url, {
    maxBytes: previewLimitsFor(storage).pdfBytes,
    knownSize: node.size,
    mimeType: 'application/pdf',
    cacheKey: node.path,
  })

  return (
    <PreviewFetchState
      loading={loading}
      tooLarge={tooLarge}
      size={node.size}
      error={error}
      corsError={corsError}
      storage={storage}
      onCorsRetry={onCorsRetry}
      onDownload={onDownload}
    >
      {blobUrl ? (
        <iframe
          src={blobUrl}
          title={node.name}
          className="h-full w-full border-0 bg-(--theme-app-bg)"
        />
      ) : null}
    </PreviewFetchState>
  )
}

function CodeView({
  node,
  url,
  onDownload,
  storage,
  onCorsRetry,
  lines,
  heading,
  markdownComponents,
}: FetchViewProps & PreviewTarget) {
  const t = useFileExplorerStrings()
  const language = getMonacoLanguage(node)
  const [tail, setTail] = useState(false)
  const limits = previewLimitsFor(storage)
  const { text, loading, error, tooLarge, truncated, corsError } = useObjectText(url, {
    maxBytes: limits.codeBytes,
    // The lines asked for are read even past the cap, which the byte cap still holds.
    maxLines: Math.max(limits.codeLines, lines?.end ?? 0),
    knownSize: node.size,
    cacheKey: node.path,
    tail,
  })
  const shownLines = useMemo(() => countLines(text ?? ''), [text])
  // The toggle outlives truncation so tail mode is escapable on a file that turns
  // out to fit; the count only appears when something was actually left out.
  const canToggle = truncated || tail

  return (
    <div className="flex h-full w-full flex-col bg-(--theme-app-bg)">
      <div className="flex shrink-0 items-center gap-2 border-b theme-border px-3.5 py-2">
        <span className="truncate font-mono text-xs theme-muted-text">{node.name}</span>
        <span className="flex-1" />
        {truncated && text !== null && (
          <span className="shrink-0 font-mono text-[11px] theme-muted-text">
            {tail ? t.preview.lastLines(shownLines) : t.preview.firstLines(shownLines)}
          </span>
        )}
        {canToggle && (
          <div className="inline-flex shrink-0 overflow-hidden rounded-full border theme-border text-[11px]">
            <button
              type="button"
              className={cx(
                'cursor-pointer px-2 py-0.5',
                tail ? 'theme-muted-text theme-hover' : 'theme-accent',
              )}
              onClick={() => setTail(false)}
            >
              {t.preview.head}
            </button>
            <button
              type="button"
              className={cx(
                'cursor-pointer px-2 py-0.5',
                tail ? 'theme-accent' : 'theme-muted-text theme-hover',
              )}
              onClick={() => setTail(true)}
            >
              {t.preview.tail}
            </button>
          </div>
        )}
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border theme-border px-2 py-0.5 text-[11px] theme-muted-text">
          <LockIcon className="h-2.5 w-2.5" />
          {t.readOnly}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <PreviewFetchState
          loading={loading}
          tooLarge={tooLarge}
          size={node.size}
          error={error}
          corsError={corsError}
          storage={storage}
          onCorsRetry={onCorsRetry}
          onDownload={onDownload}
        >
          {language === 'markdown' ? (
            <MarkdownView text={text ?? ''} heading={heading} components={markdownComponents} />
          ) : (
            // Editor loads Monaco on first render, so it stays out of the explorer's bundle.
            <Editor
              readOnly
              key={tail ? 'tail' : 'head'}
              openAt={tail ? undefined : lines}
              value={text ?? ''}
              language={language}
              ariaLabel={node.name}
              className="!rounded-none !border-0"
              fontSize={12}
              minimap={{ enabled: false }}
              overviewRulerLanes={0}
              wordWrap="off"
            />
          )}
        </PreviewFetchState>
      </div>
    </div>
  )
}

function MarkdownView({
  text,
  heading,
  components,
}: {
  text: string
  heading: string | undefined
  components: MarkdownProps['components'] | undefined
}) {
  const body = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: other text has headings of its own.
  useEffect(() => {
    const root = body.current
    if (!heading || !root) {
      return
    }
    const show = () => {
      const target = findHeading(root, heading)
      if (target) {
        target.tabIndex = -1
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'start' })
      }
      return target !== undefined
    }
    if (show()) {
      return
    }
    // The Markdown renderer can still be downloading when this mounts.
    const drawn = new MutationObserver(() => {
      if (show()) {
        drawn.disconnect()
      }
    })
    drawn.observe(root, { childList: true, subtree: true })
    return () => drawn.disconnect()
  }, [heading, text])
  return (
    <div
      ref={body}
      className="h-full overflow-auto px-5 py-4 [&_:is(h1,h2,h3,h4,h5,h6)]:outline-none"
    >
      <Markdown controls={PREVIEW_MARKDOWN_CONTROLS} {...(components ? { components } : {})}>
        {text}
      </Markdown>
    </div>
  )
}

/** Wrap code in a fenced block for the markdown renderer, using a fence long
 * enough to survive backtick runs inside the content. */
function toFencedCode(text: string, language: string): string {
  const longestRun = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0)
  const fence = '`'.repeat(Math.max(3, longestRun + 1))
  return `${fence}${language}\n${text}\n${fence}`
}

function CsvView({ node, url, onDownload, storage, onCorsRetry }: FetchViewProps) {
  const limits = previewLimitsFor(storage)
  const { text, loading, error, tooLarge, corsError } = useObjectText(url, {
    maxBytes: limits.tabularBytes,
    maxLines: limits.tabularRows + 2,
    knownSize: node.size,
    cacheKey: node.path,
  })

  return (
    <PreviewFetchState
      loading={loading}
      tooLarge={tooLarge}
      size={node.size}
      error={error}
      corsError={corsError}
      storage={storage}
      onCorsRetry={onCorsRetry}
      onDownload={onDownload}
    >
      <CsvTable node={node} text={text ?? ''} maxRows={limits.tabularRows} />
    </PreviewFetchState>
  )
}

function CsvTable({ node, text, maxRows }: { node: TreeNode; text: string; maxRows: number }) {
  const t = useFileExplorerStrings()
  const delimiter = getFileExtension(node.name) === 'tsv' ? '\t' : ','
  const rows = parseDelimited(text, delimiter, maxRows + 2)
  const header = rows[0] ?? []
  const body = rows.slice(1)
  const shown = body.slice(0, maxRows)
  const truncated = body.length > maxRows
  const columnCount = Math.max(header.length, ...shown.map((r) => r.length))

  return (
    <div className="flex h-full w-full flex-col bg-(--theme-app-bg)">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse font-mono text-xs">
          <thead>
            <tr className="sticky top-0 bg-(--theme-panel-bg)">
              <th className="w-11 border-b theme-border px-3.5 py-2 text-right font-semibold theme-muted-text">
                #
              </th>
              {positionKeys(columnCount, 'column').map((key, i) => (
                <th key={key} className="border-b theme-border px-3.5 py-2 text-left font-semibold">
                  {header[i] ?? ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {withPositionKeys(shown, 'row').map(({ key, item: row }, r) => (
              <tr key={key} className={cx(r % 2 === 1 && 'bg-(--theme-panel-bg)/50')}>
                <td className="px-3.5 py-1.5 text-right theme-muted-text">{r + 1}</td>
                {positionKeys(columnCount, 'cell').map((cellKey, c) => (
                  <td key={cellKey} className="px-3.5 py-1.5">
                    {row[c] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="shrink-0 border-t theme-border px-3.5 py-1.5 font-mono text-[11px] theme-muted-text">
        {truncated
          ? t.preview.csvFirstRows(shown.length, columnCount)
          : t.preview.csvRows(body.length, columnCount)}
      </div>
    </div>
  )
}

const asBytes = (bytes: Uint8Array<ArrayBuffer>) => bytes

function WorkbookView({
  node,
  url,
  onDownload,
  storage,
  onCorsRetry,
  markdownComponents,
}: FetchViewProps & Pick<PreviewTarget, 'markdownComponents'>) {
  const t = useFileExplorerStrings()
  const limits = previewLimitsFor(storage)
  const { content, loading, error, tooLarge, corsError } = useObjectBytes(url, {
    maxBytes: limits.tabularBytes,
    knownSize: node.size,
    cacheKey: node.path,
    toContent: asBytes,
  })
  const { Part: WorkbookTable, attempt } = workbookTable.usePart('WorkbookTable')
  useEffect(() => workbookTable.preload(), [])

  return (
    <PreviewFetchState
      loading={loading}
      tooLarge={tooLarge}
      size={node.size}
      error={error}
      corsError={corsError}
      storage={storage}
      onCorsRetry={onCorsRetry}
      onDownload={onDownload}
    >
      {content && (
        <LoadBoundary key={attempt} failed={<PreviewError onDownload={onDownload} />}>
          <Suspense fallback={<PreviewLoading />}>
            <WorkbookTable
              bytes={content}
              maxRows={limits.tabularRows}
              unreadable={
                <InlineError message={t.preview.workbookParseError} onDownload={onDownload} />
              }
              loading={<PreviewLoading />}
              link={markdownComponents?.a}
            />
          </Suspense>
        </LoadBoundary>
      )}
    </PreviewFetchState>
  )
}

function NotebookView({
  node,
  url,
  onDownload,
  storage,
  onCorsRetry,
  markdownComponents,
}: FetchViewProps & Pick<PreviewTarget, 'markdownComponents'>) {
  const { text, loading, error, tooLarge, corsError } = useObjectText(url, {
    maxBytes: previewLimitsFor(storage).notebookBytes,
    knownSize: node.size,
    cacheKey: node.path,
  })

  return (
    <PreviewFetchState
      loading={loading}
      tooLarge={tooLarge}
      size={node.size}
      error={error}
      corsError={corsError}
      storage={storage}
      onCorsRetry={onCorsRetry}
      onDownload={onDownload}
    >
      <NotebookBody text={text ?? ''} onDownload={onDownload} components={markdownComponents} />
    </PreviewFetchState>
  )
}

function NotebookBody({
  text,
  onDownload,
  components,
}: {
  text: string
  onDownload?: (() => void) | undefined
  components: MarkdownProps['components'] | undefined
}) {
  const t = useFileExplorerStrings()
  const notebook = parseNotebook(text)
  if (!notebook) {
    return <InlineError message={t.preview.notebookParseError} onDownload={onDownload} />
  }

  return (
    <div className="h-full w-full overflow-auto bg-(--theme-app-bg) p-4">
      <div className="mx-auto flex max-w-4xl flex-col gap-3">
        {withPositionKeys(notebook.cells, 'cell').map(({ key, item: cell }) => {
          const source = joinSource(cell.source)
          if (cell.cell_type === 'markdown') {
            return (
              <div key={key} className="rounded-lg border theme-border px-4 py-3">
                <Markdown
                  controls={PREVIEW_MARKDOWN_CONTROLS}
                  {...(components ? { components } : {})}
                >
                  {source}
                </Markdown>
              </div>
            )
          }
          if (cell.cell_type === 'code') {
            return (
              <div key={key} className="flex gap-2">
                <span className="w-14 shrink-0 pt-3 font-mono text-[11px] theme-muted-text">
                  {typeof cell.execution_count === 'number'
                    ? `In [${cell.execution_count}]:`
                    : 'In [ ]:'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="rounded-lg border theme-border px-1 py-1 text-xs">
                    <Markdown>{toFencedCode(source, 'python')}</Markdown>
                  </div>
                  {withPositionKeys(cell.outputs ?? [], 'output').map(
                    ({ key: outputKey, item: output }) => (
                      <NotebookOutputView key={outputKey} output={output} />
                    ),
                  )}
                </div>
              </div>
            )
          }
          return null
        })}
      </div>
    </div>
  )
}

function NotebookOutputView({ output }: { output: NotebookOutput }) {
  const t = useFileExplorerStrings()
  const [imgError, setImgError] = useState(false)
  const png = output.data?.['image/png']
  if ((typeof png === 'string' || Array.isArray(png)) && !imgError) {
    return (
      <div className="mt-2 rounded-lg bg-white p-3">
        <img
          src={`data:image/png;base64,${joinSource(png as string | string[])}`}
          alt={t.preview.notebookOutput}
          className="max-w-full"
          onError={() => setImgError(true)}
        />
      </div>
    )
  }

  if (output.output_type === 'stream') {
    return (
      <pre className="mt-2 overflow-auto rounded-lg bg-(--theme-panel-bg) px-3 py-2 font-mono text-[11px] theme-muted-text">
        {joinSource(output.text)}
      </pre>
    )
  }

  if (output.output_type === 'error') {
    return (
      <pre className="mt-2 overflow-auto rounded-lg bg-(--theme-error-muted) px-3 py-2 font-mono text-[11px] text-(--theme-error-text)">
        {stripAnsi((output.traceback ?? []).join('\n'))}
      </pre>
    )
  }

  const plain = output.data?.['text/plain']
  if (plain !== undefined) {
    return (
      <pre className="mt-2 overflow-auto rounded-lg bg-(--theme-panel-bg) px-3 py-2 font-mono text-[11px]">
        {joinSource(plain as string | string[])}
      </pre>
    )
  }

  return null
}

function PreviewLoading() {
  return (
    <div className="flex h-full items-center justify-center">
      <Loader size={36} />
    </div>
  )
}

function PreviewFetchState({
  loading,
  tooLarge,
  size,
  error,
  corsError,
  storage,
  onCorsRetry,
  onDownload,
  children,
}: {
  loading: boolean
  tooLarge: boolean
  size?: number | undefined
  error: string | null
  corsError: boolean
  storage: TStorage | null
  onCorsRetry: CorsAwareRefresh | undefined
  onDownload?: (() => void) | undefined
  children: React.ReactNode
}) {
  if (loading) {
    return <PreviewLoading />
  }
  if (corsError && onCorsRetry) {
    return (
      <div className="flex h-full w-full items-center justify-center p-6">
        <CorsIssuePreview selectedStorage={storage} onRefresh={onCorsRetry} />
      </div>
    )
  }
  if (tooLarge) {
    return <TooLargeInline size={size} onDownload={onDownload} />
  }
  if (error) {
    return <PreviewError onDownload={onDownload} />
  }
  return <>{children}</>
}

function NotPreviewable({
  icon,
  title,
  message,
  detail,
  onDownload,
}: {
  icon: React.ReactNode
  title: string
  message: string
  /** The error's own text, shown under the message as technical detail. */
  detail?: string | undefined
  onDownload?: (() => void) | undefined
}) {
  const t = useFileExplorerStrings()
  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <div className="flex h-18 w-18 items-center justify-center rounded-2xl theme-muted-panel">
          {icon}
        </div>
        <div>
          <div className="font-semibold">{title}</div>
          <div className="mt-1 text-sm theme-muted-text">{message}</div>
          {detail && (
            <div className="mt-3 w-full rounded-md border theme-border bg-(--theme-muted-panel-bg) px-3 py-2">
              <FailureDetail detail={detail} />
            </div>
          )}
        </div>
        {onDownload && (
          <Button variant="primary" icon={<DownloadIcon />} onClick={onDownload}>
            {t.preview.downloadInstead}
          </Button>
        )}
      </div>
    </div>
  )
}

function TooLargeInline({
  size,
  onDownload,
}: {
  size?: number | undefined
  onDownload?: (() => void) | undefined
}) {
  const t = useFileExplorerStrings()
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <div className="text-sm theme-muted-text">
          {typeof size === 'number'
            ? t.preview.tooLargeSize(formatBytes(size))
            : t.preview.tooLarge}
        </div>
        {onDownload && (
          <Button variant="primary" icon={<DownloadIcon />} onClick={onDownload}>
            {t.preview.downloadInstead}
          </Button>
        )}
      </div>
    </div>
  )
}

function InlineError({
  message,
  onDownload,
}: {
  message: string
  onDownload?: (() => void) | undefined
}) {
  const t = useFileExplorerStrings()
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <div className="text-sm theme-muted-text">{message}</div>
        {onDownload && (
          <Button variant="secondary" icon={<DownloadIcon />} onClick={onDownload}>
            {t.preview.downloadInstead}
          </Button>
        )}
      </div>
    </div>
  )
}
