import {
  createContext,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import { buttonClasses } from '../../../components/buttonClasses'
import { LoadBoundary, onDemand } from '../../../components/onDemand'
import { useStrings } from '../../../components/Provider'
import { SearchInput } from '../../../components/SearchInput'
import { cx } from '../../../cx'
import { CopyIcon, DownloadIcon } from '../../../icons'
import {
  contentClasses,
  inlineToolbarClasses,
  LINE_HEIGHT,
  lineRowClasses,
  lineStyle,
  lineTextClasses,
  rowsClasses,
  searchFieldClasses,
  toolbarClasses,
  toolbarRowClasses,
  toolbarToolsClasses,
} from '../../../logviewer/layout'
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

const barClasses = cx(toolbarClasses, inlineToolbarClasses)
const ignore = () => {}

/** The viewer's tools as they will sit, dimmed, so the output below doesn't move when they arrive.
 *  Its search box is a field, as the viewer's is, so find doesn't match its placeholder. */
function LoadingBar() {
  const { common, logviewer: t } = useStrings()
  const button = buttonClasses({ variant: 'secondary', size: 'sm' })
  return (
    <div inert className={cx(barClasses, 'opacity-50')} data-testid="output-loading">
      <div className={toolbarRowClasses}>
        <div className={toolbarToolsClasses}>
          <span className={button}>
            <CopyIcon />
            {t.copyAll}
          </span>
        </div>
        <SearchInput
          label={t.filterLogs}
          value=""
          onValueChange={ignore}
          readOnly
          className={searchFieldClasses}
        />
        <span className={button}>
          <DownloadIcon />
          {common.download}
        </span>
      </div>
    </div>
  )
}

/** Runs `run` once it, and what draws beside it, has drawn. */
function Drawn({ run }: { run: () => void }) {
  useLayoutEffect(() => {
    run()
  }, [run])
  return null
}

/** In place of the viewer's tools when it failed to download. Retry, or the viewer arriving another
 *  way, takes it away, and `onGone` hears whether it held focus as it went. */
function FailedBar({
  onRetry,
  onGone,
}: {
  onRetry: () => void
  onGone: (hadFocus: boolean) => void
}) {
  const { common } = useStrings()
  const t = useChatConfig().strings.agentTranscript
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = bar.current
    // Runs before its buttons leave the page, while the one pressed still has focus.
    return () => onGone(!!node?.contains(document.activeElement))
  }, [onGone])
  return (
    <div ref={bar} className={barClasses}>
      <div className={cx(toolbarRowClasses, 'justify-between')}>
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
    <div className={contentClasses}>
      <div className={rowsClasses}>
        {lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
          <div key={i} className={lineRowClasses} style={lineStyle(LINE_HEIGHT)}>
            <pre className={lineTextClasses}>
              <span>{line}</span>
            </pre>
          </div>
        ))}
      </div>
    </div>
  )
}

const focusable =
  'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

/** A command's output in the log viewer. Until the viewer has loaded it shows as plain lines, and
 *  if the viewer fails to load, as plain lines under a Retry. */
export function CommandOutput({ log }: { log: string }) {
  const { Part: LogViewer, attempt, retry } = useContext(ViewerLoader).usePart('LogViewer')
  const box = useRef<HTMLDivElement>(null)
  // Retry had focus when it went: the output holds it while the viewer loads, which draws no
  // control, and hands it to the first control of what draws next.
  const holding = useRef(false)
  const failedBarGone = useCallback((hadFocus: boolean) => {
    if (hadFocus) {
      holding.current = true
      // Neither focus here moves the transcript: an output taller than the view would jump.
      box.current?.focus({ preventScroll: true })
    }
  }, [])
  const settle = useCallback(() => {
    if (!holding.current) {
      return
    }
    holding.current = false
    // Only focus still waiting on the output moves on. A reader who tabbed or clicked elsewhere
    // took it, even to the page itself, since the transcript doesn't take focus, and one who only
    // scrolled away stays where they scrolled.
    const node = box.current
    if (node && document.activeElement === node) {
      node.querySelector<HTMLElement>(focusable)?.focus({ preventScroll: true })
    }
  }, [])
  const plain = (bar: ReactNode) => (
    <>
      {bar}
      <PlainLines log={log} />
    </>
  )
  return (
    <div
      ref={box}
      tabIndex={-1}
      data-testid="command-output"
      className="rounded-md overflow-hidden border theme-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--theme-focus)"
    >
      <LoadBoundary
        key={attempt}
        failed={plain(
          <>
            <FailedBar onRetry={retry} onGone={failedBarGone} />
            <Drawn run={settle} />
          </>,
        )}
      >
        <Suspense fallback={plain(<LoadingBar />)}>
          <LogViewer log={log} width="100%" height="unset" inline lineNumbers={false} hideExpand />
          <Drawn run={settle} />
        </Suspense>
      </LoadBoundary>
    </div>
  )
}
