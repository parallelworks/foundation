import { createContext, type ReactNode, Suspense, useContext, useMemo } from 'react'
import { buttonClasses } from '../../../components/buttonClasses'
import { fieldBox } from '../../../components/fieldBox'
import { LoadBoundary, onDemand } from '../../../components/onDemand'
import { useStrings } from '../../../components/Provider'
import { cx } from '../../../cx'
import { CopyIcon, DownloadIcon, SearchIcon } from '../../../icons'
import { stripTerminalEscapes } from '../../agent/toolfmt'
import { useChatConfig } from '../../core/config'

// The log viewer, its virtualizer and its color parser outweigh the rest of a call's row, and show
// only once a command's output is opened, so they load when one is about to open.
const logViewer = onDemand(() => import('../../../logviewer/LogViewer'))

/** Starts loading the viewer a command's output opens in. */
export const preloadCommandOutput = logViewer.preload

export type LogViewerModule = typeof import('../../../logviewer/LogViewer')

// A story holds or fails the download through this, to show what a reader sees meanwhile.
const ViewerLoader = createContext(logViewer)
export const CommandOutputLoader = ViewerLoader.Provider

const barClasses =
  'flex select-none items-center gap-x-2 p-2 bg-[var(--theme-panel-bg)] border-b border-[var(--theme-border)]'

/** The viewer's tools as they will sit, dimmed, so the output below doesn't move when they arrive. */
function LoadingBar() {
  const { common, logviewer: t } = useStrings()
  const button = buttonClasses({ variant: 'secondary', size: 'sm' })
  return (
    <div inert className={cx(barClasses, 'opacity-50')} data-testid="output-loading">
      <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
        <div className="flex flex-auto flex-wrap gap-2">
          <span className={button}>
            <CopyIcon />
            {t.copyAll}
          </span>
        </div>
        {/* A field's placeholder, as the viewer's is, so find doesn't match it. */}
        <span className="relative flex min-w-40 flex-1 items-center sm:w-48 sm:flex-none">
          <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-(--theme-muted-text-color)" />
          <input
            readOnly
            aria-label={t.filterLogs}
            placeholder={t.filterLogs}
            className={cx(fieldBox(), 'pl-8 pr-8')}
          />
        </span>
        <span className={button}>
          <DownloadIcon />
          {common.download}
        </span>
      </div>
    </div>
  )
}

function FailedBar({ onRetry }: { onRetry: () => void }) {
  const { common } = useStrings()
  const t = useChatConfig().strings.agentTranscript
  return (
    <div className={barClasses}>
      {/* As tall as the viewer's search field, so the lines stay put when Retry loads it. */}
      <div className="flex min-h-8 w-full items-center justify-between gap-x-2">
        <span role="alert" className="text-[11px] text-(--theme-error-text)">
          {t.outputViewerFailed}
        </span>
        <button
          type="button"
          onClick={onRetry}
          className={buttonClasses({ variant: 'secondary', size: 'sm' })}
        >
          {common.retry}
        </button>
      </div>
    </div>
  )
}

/** The output's lines without their colors, drawn as the viewer draws a plain line, so they keep
 *  their place when the viewer takes over and find reads them before it arrives. */
function PlainLines({ log }: { log: string }) {
  const lines = useMemo(() => stripTerminalEscapes(log).split('\n'), [log])
  return (
    <div className="w-full overflow-x-auto">
      <div className="min-w-max">
        {lines.map((line, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
            key={i}
            className="flex items-start text-sm font-mono text-(--theme-app)"
            style={{ minHeight: '20px', lineHeight: '20px' }}
          >
            <pre className="grow text-left whitespace-pre m-0 py-0.5 pr-2 flex items-center">
              <span>{line}</span>
            </pre>
          </div>
        ))}
      </div>
    </div>
  )
}

/** A command's output in the log viewer. Until the viewer has loaded it shows as plain lines, and
 *  if the viewer fails to load, as plain lines under a Retry. */
export function CommandOutput({ log }: { log: string }) {
  const { Part: LogViewer, attempt, retry } = useContext(ViewerLoader).usePart('LogViewer')
  const plain = (bar: ReactNode) => (
    <>
      {bar}
      <PlainLines log={log} />
    </>
  )
  return (
    <div className="rounded-md overflow-hidden border theme-border">
      <LoadBoundary key={attempt} failed={plain(<FailedBar onRetry={retry} />)}>
        <Suspense fallback={plain(<LoadingBar />)}>
          <LogViewer log={log} width="100%" height="unset" inline lineNumbers={false} hideExpand />
        </Suspense>
      </LoadBoundary>
    </div>
  )
}
