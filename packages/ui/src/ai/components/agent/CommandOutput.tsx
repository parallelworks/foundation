import {
  createContext,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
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

/** In place of the viewer's tools when it failed to download. The viewer arriving another way,
 *  such as another output's Retry, draws it here too. */
function FailedBar({ onRetry }: { onRetry: () => void }) {
  const { common } = useStrings()
  const t = useChatConfig().strings.agentTranscript
  const loader = useContext(ViewerLoader)
  const arrived = useSyncExternalStore(loader.subscribe, loader.loaded, loader.loaded)
  useEffect(() => {
    if (arrived) {
      onRetry()
    }
  }, [arrived, onRetry])
  return (
    <div className={barClasses}>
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
