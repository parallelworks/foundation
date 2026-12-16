import type { Meta, StoryObj } from '@storybook/react-vite'
import { type ComponentProps, useEffect, useState } from 'react'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../components/Button'
import { type UILinkComponent, UIProvider } from '../components/Provider'
import { toast } from '../components/Toast'
import { BucketIcon, ClusterIcon } from '../icons'
import { FailureLine, FailureText } from './errorText'
import FileExplorer from './FileExplorer'
import { FileExplorerProvider } from './FileExplorerContext'
import { CorsPropagatingPreview, NoDataAvailablePreview } from './helpers'
import { StorageResponseError } from './lib/errors'
import type { IFileExplorerClient, IFileExplorerProvider } from './lib/fileExplorer'
import type {
  ExplorerObject,
  TStorage,
  TStorageGroup,
  TStorageObject,
  UploadSession,
} from './lib/types'
import { useFileExplorerStrings } from './strings'
import { UploadSessionToast } from './toasts'

const meta: Meta = {
  title: 'UI/FileExplorer',
  parameters: {
    docs: {
      description: {
        component:
          'The explorer against a mock in-memory provider with simulated ' +
          'latency — the same injection seam real CSP providers use.',
      },
    },
  },
}
export default meta

// An in-memory object store. Keys are object keys; directories are implied.
const OBJECTS: Record<string, string> = {
  'README.md': '# Demo storage\n\nThis tree lives in memory.\n',
  'data/input.csv': 'id,value\n1,alpha\n2,beta\n',
  'scripts/train.go': [
    'package main',
    '',
    'import (',
    '\t"fmt"',
    '\t"os"',
    ')',
    '',
    '// Trains for the epochs given, 12 by default.',
    'func main() {',
    '\tepochs := 12',
    '\tif len(os.Args) > 1 {',
    '\t\tfmt.Sscan(os.Args[1], &epochs)',
    '\t}',
    '\tfor epoch := 1; epoch <= epochs; epoch++ {',
    '\t\tfmt.Printf("epoch %d/%d ... done\\n", epoch, epochs)',
    '\t}',
    '}',
    '',
  ].join('\n'),
  'scripts/report.sql': [
    '-- The best loss of each run, lowest first.',
    'SELECT run_id, MIN(loss) AS best_loss, COUNT(*) AS epochs',
    'FROM metrics',
    "WHERE created_at > NOW() - INTERVAL '7 days'",
    'GROUP BY run_id',
    'ORDER BY best_loss ASC',
    'LIMIT 10;',
    '',
  ].join('\n'),
  'results/run-001/metrics.json': '{ "loss": 0.021, "epochs": 12 }\n',
  'results/run-001/stdout.log': 'epoch 1/12 ... done\nepoch 12/12 ... done\n',
  'results/run-002/metrics.json': '{ "loss": 0.018, "epochs": 14 }\n',
  'results/run-002/checkpoints/epoch-14-validation-loss-0.018-summary.json':
    '{ "epoch": 14, "loss": 0.018 }\n',
  'results/run-002/report.ipynb': JSON.stringify({
    cells: [{ cell_type: 'markdown', metadata: {}, source: ['# Run 002 report'] }],
    metadata: {},
    nbformat: 4,
    nbformat_minor: 5,
  }),
}

const LATENCY_MS = 350

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type MockListInput = { directoryPath: string }

function listEntries(directoryPath: string): TStorageObject[] {
  const prefix = directoryPath ? `${directoryPath.replace(/\/+$/, '')}/` : ''
  const seen = new Set<string>()
  const out: TStorageObject[] = []
  for (const key of Object.keys(OBJECTS)) {
    if (!key.startsWith(prefix)) {
      continue
    }
    const rest = key.slice(prefix.length)
    const slash = rest.indexOf('/')
    if (slash === -1) {
      out.push({
        path: `${prefix}${rest}`,
        type: 'file',
        key,
        size: OBJECTS[key]?.length,
        modified: new Date().toISOString(),
      })
    } else {
      const dir = rest.slice(0, slash)
      if (!seen.has(dir)) {
        seen.add(dir)
        out.push({
          path: `${prefix}${dir}/`,
          type: 'directory',
          key: `${prefix}${dir}/`,
        })
      }
    }
  }
  return out
}

function createMockClient(): IFileExplorerClient {
  return {
    getExpiresAt: () => new Date(Date.now() + 60 * 60 * 1000),
    async listDirectory(input: unknown) {
      await sleep(LATENCY_MS)
      return input as MockListInput
    },
    async getFile(input: unknown) {
      await sleep(LATENCY_MS)
      const { key } = input as { key: string }
      const content = OBJECTS[key]
      if (content === undefined) {
        return [null, new Error(`No such object: ${key}`)]
      }
      return [URL.createObjectURL(new Blob([content], { type: 'text/plain' })), null]
    },
    async deleteFiles(input: unknown) {
      await sleep(LATENCY_MS)
      const { keys } = input as { keys: string[] }
      for (const key of keys) {
        delete OBJECTS[key]
      }
      return {}
    },
    async uploadFile(input: unknown, onProgress) {
      const { key, file } = input as { key: string; file: File | Blob }
      const total = file.size || 1
      for (const pct of [15, 45, 80, 100]) {
        await sleep(200)
        onProgress?.({
          loadedBytes: Math.round((total * pct) / 100),
          totalBytes: total,
          percentage: pct,
        })
      }
      OBJECTS[key] = `(uploaded ${total} bytes)`
      return {}
    },
  }
}

const mockProvider: IFileExplorerProvider = {
  convertDataToStorageObjects(data: unknown) {
    return listEntries((data as MockListInput).directoryPath)
  },
  listDirectoryInput: (_storage, dir_path = '') => ({
    directoryPath: dir_path,
  }),
  getFileInput: (_storageName, node) => ({
    key: node.relativePath ?? node.path,
  }),
  deleteFilesInput: (_storageName, nodes) => ({
    keys: nodes.map((n) => n.relativePath ?? n.path),
  }),
  uploadFileInput: (_storageName, objectPath, file) => ({
    key: objectPath,
    file,
  }),
}

const STORAGE: TStorage = {
  id: 'demo-storage',
  name: 'demo-bucket',
  user: 'storybook',
  type: 'bucket',
  csp: 'aws',
  canWrite: true,
  canUpload: true,
  canShare: false,
  canManageAccess: false,
}
const STORAGES = [STORAGE]

const COMPUTE_STORAGE: TStorage = {
  id: 'demo-compute',
  name: 'cluster~demo-cluster',
  displayName: 'demo-cluster',
  user: 'storybook',
  type: 'cluster',
  csp: 'compute',
  canWrite: true,
  canUpload: true,
  canDelete: false,
  canShare: false,
  canManageAccess: false,
  previewLimits: { codeLines: 1, notebookBytes: 64 },
}

function ExplorerDemo({
  storages = STORAGES,
  storageGroups,
  viewer,
  initialPath = '',
  width,
  client = createMockClient,
  errorMessage,
  downloadCommand,
  filter,
}: {
  storages?: TStorage[]
  storageGroups?: TStorageGroup[]
  viewer?: string
  initialPath?: string
  width?: number
  client?: () => IFileExplorerClient
  errorMessage?: ((error: unknown) => string | undefined) | undefined
  downloadCommand?: { label: string; build: (objects: ExplorerObject[]) => string } | undefined
  filter?: ComponentProps<typeof FileExplorer>['filter']
}) {
  const [path, setPath] = useState(initialPath)
  return (
    <div style={{ height: 560, width }}>
      <FileExplorerProvider errorMessage={errorMessage}>
        <FileExplorer
          storages={storages}
          showUserHierarchy
          storageGroups={storageGroups}
          viewer={viewer}
          getProviderAndClient={async () => ({
            provider: mockProvider,
            client: client(),
          })}
          selectedPath={path}
          onPathChange={setPath}
          downloadCommand={downloadCommand}
          filter={filter}
        />
      </FileExplorerProvider>
    </div>
  )
}

export const Default: StoryObj = {
  render: () => <ExplorerDemo />,
}

const DOWNLOAD_COMMAND = {
  label: 'Or use the CLI',
  build: (objects: ExplorerObject[]) =>
    objects
      .map(
        ({ key, name, type }) =>
          `storage cp ${type === 'directory' ? '-r ' : ''}'s3://demo-bucket/${key}' './${name}'`,
      )
      .join('\n'),
}

/** The Download menu on a file: save it through the browser, or copy a command that
 *  downloads it from a terminal. */
export const DownloadOptions: StoryObj = {
  render: () => (
    <ExplorerDemo
      downloadCommand={DOWNLOAD_COMMAND}
      initialPath="storybook/demo-bucket/results/run-001/metrics.json"
    />
  ),
  play: async ({ canvasElement }) => {
    const trigger = await within(canvasElement).findByRole(
      'button',
      { name: 'Download' },
      { timeout: 10000 },
    )
    await waitFor(() => expect(trigger).toBeEnabled())
    await userEvent.click(trigger)
    await expect(await screen.findByRole('menu')).toBeVisible()
  },
}

/** The Download menu on a folder: the browser can't save a folder, so only the command
 *  downloads it. */
export const DownloadFolder: StoryObj = {
  render: () => (
    <ExplorerDemo
      downloadCommand={DOWNLOAD_COMMAND}
      initialPath="storybook/demo-bucket/results/run-001"
    />
  ),
  play: async ({ canvasElement }) => {
    const trigger = await within(canvasElement).findByRole(
      'button',
      { name: 'Download' },
      { timeout: 10000 },
    )
    await waitFor(() => expect(trigger).toBeEnabled())
    await userEvent.click(trigger)
    const browser = await screen.findByRole('menuitem', { name: /Download to this computer/ })
    await expect(browser).toHaveAttribute('aria-disabled', 'true')
    await expect(await screen.findByText(/storage cp -r/)).toBeVisible()
  },
}

// An API error, as a host's client reports one: a code the host words in the reader's language.
class ProblemError extends Error {
  readonly code = 'forbidden'
  readonly status = 403
}

// Errors as the storage SDKs throw them: each names its refusal by a code or status, and says
// what happened in its own words.
const FAILURES = {
  api: () => new ProblemError('forbidden'),
  accessDenied: () =>
    Object.assign(
      new Error(
        'User: arn:aws:sts::123456789012:assumed-role/explorer/session is not authorized to perform: s3:ListBucket on resource: "arn:aws:s3:::demo-bucket" because no identity-based policy allows the s3:ListBucket action',
      ),
      { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } },
    ),
  notFound: () =>
    Object.assign(new Error('The specified bucket does not exist'), {
      name: 'NoSuchBucket',
      $metadata: { httpStatusCode: 404 },
    }),
  credentials: () =>
    Object.assign(
      new Error(
        'Server failed to authenticate the request. Make sure the value of Authorization header is formed correctly including the signature.',
      ),
      { name: 'RestError', code: 'AuthenticationFailed', statusCode: 403 },
    ),
  // A host that calls the service without its SDK reports the status it answered.
  throttled: () => new StorageResponseError(429, 'Rate limit exceeded for bucket demo-bucket'),
  network: () => new TypeError('Failed to fetch'),
  other: () => new Error('unexpected EOF while reading the listing response (offset 4096)'),
} satisfies Record<string, () => unknown>

type FailureCase = keyof typeof FAILURES

function createFailingClient(failure: FailureCase) {
  return (): IFileExplorerClient => ({
    ...createMockClient(),
    async listDirectory(input: unknown) {
      await sleep(LATENCY_MS)
      if ((input as MockListInput).directoryPath.replace(/\/+$/, '') === 'data') {
        throw FAILURES[failure]()
      }
      return input as MockListInput
    },
  })
}

const hostErrorMessage = (error: unknown) =>
  error instanceof ProblemError ? 'You don’t have access to this folder.' : undefined

const FOLDER_FAILS_TEXT: Record<FailureCase, string> = {
  api: 'Failed to load contents for data: You don’t have access to this folder.',
  accessDenied: 'Failed to load contents for data: You don’t have access to this storage',
  notFound: 'Failed to load contents for data: This bucket or file doesn’t exist',
  credentials: 'Failed to load contents for data: The storage credentials expired or aren’t valid',
  throttled: 'Failed to load contents for data: The storage service is busy. Try again in a moment',
  network: 'Failed to load contents for data: Couldn’t reach the storage service',
  other: 'Failed to load contents for data: The storage service returned an error',
}

/** A folder that fails to list. An API error shows the host's `errorMessage`, such as a
 *  localized message for its code. A storage service's refusal is named by its code (access
 *  denied, not found, expired credentials, throttling, network), and any other error falls back
 *  to a generic reason. Whatever the error said itself shows under it as detail, with a copy
 *  button, so the reason is clearer than before and nothing is lost. */
export const FolderFails: StoryObj<{ failure: FailureCase }> = {
  args: { failure: 'accessDenied' },
  argTypes: {
    failure: {
      description: 'What the listing fails with',
      control: 'select',
      options: Object.keys(FAILURES),
    },
  },
  render: ({ failure }) => (
    <ExplorerDemo
      key={failure}
      initialPath="storybook/demo-bucket/data"
      client={createFailingClient(failure)}
      errorMessage={hostErrorMessage}
    />
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(FOLDER_FAILS_TEXT[args.failure])).toBeVisible()
  },
}

/** How a failed delete, download link and refresh after an upload read in a toast: the place's
 *  sentence, the reason, and the error's own text with its copy button. */
export const FailureToasts: StoryObj = {
  render: () => <FailureToastsDemo />,
}

function FailureToastsDemo() {
  const t = useFileExplorerStrings()
  return (
    <div className="flex flex-wrap gap-2 p-8">
      <Button
        onClick={() =>
          toast.error(
            <FailureLine
              failure={{ detail: FAILURES.other().message }}
              sentence={t.messages.deleteFailed}
            />,
          )
        }
      >
        Delete fails
      </Button>
      <Button
        onClick={() =>
          toast.error(
            <FailureText
              summary={t.messages.downloadLinkFailed}
              failure={{
                reason: t.messages.cloudErrors.accessDenied,
                detail: FAILURES.accessDenied().message,
              }}
            />,
          )
        }
      >
        Download link fails
      </Button>
    </div>
  )
}

const STORAGE_GROUPS: TStorageGroup[] = [
  { id: '~clusters', label: 'Clusters', icon: ClusterIcon },
  { id: '~buckets', label: 'Buckets', icon: BucketIcon },
]
const GROUPED_STORAGES: TStorage[] = [
  { ...STORAGE, group: '~buckets' },
  { ...STORAGE, id: 'shared-storage', user: 'ada', group: '~buckets' },
  { ...COMPUTE_STORAGE, group: '~clusters' },
  {
    ...COMPUTE_STORAGE,
    id: 'shared-compute',
    name: 'cluster~ada~gpu',
    displayName: 'gpu',
    owner: 'ada',
    group: '~clusters',
  },
]

export const GroupedByType: StoryObj<{ viewer: string }> = {
  args: { viewer: 'storybook' },
  argTypes: {
    viewer: {
      description: 'The user whose storages carry no owner name',
      control: 'text',
    },
  },
  render: ({ viewer }) => (
    <ExplorerDemo storages={GROUPED_STORAGES} storageGroups={STORAGE_GROUPS} viewer={viewer} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Type' }))
    await expect(await canvas.findByRole('treeitem', { name: /Clusters/ })).toBeVisible()
  },
}

// The path lives in the frame's hash, so a link opened in a new tab, or the
// browser's back and forward, lands on the same folder.
const HASH_PREFIX = '#/'
const pathFromHash = () =>
  window.location.hash.startsWith(HASH_PREFIX)
    ? decodeURI(window.location.hash.slice(HASH_PREFIX.length))
    : ''
const hashHref = (path: string) => `${HASH_PREFIX}${encodeURI(path)}`

// A plain anchor, unlike the workshop's link, which keeps every click from
// navigating: here a hash change is the route, and a modified click opens a tab.
const HashLink: UILinkComponent = (props) => <a {...props} />
const hashSlots = { link: HashLink }
const hashNavigation = {
  goTo: (to: string) => {
    window.location.hash = to
  },
}

function LinkedExplorerDemo({ links, initialPath }: { links: boolean; initialPath: string }) {
  const [path, setPath] = useState(() => pathFromHash() || initialPath)
  useEffect(() => {
    const onHashChange = () => setPath(pathFromHash())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  return (
    <UIProvider slots={hashSlots} navigation={hashNavigation}>
      <div style={{ height: 560 }}>
        <FileExplorerProvider>
          {links ? (
            <FileExplorer
              storages={STORAGES}
              getProviderAndClient={async () => ({
                provider: mockProvider,
                client: createMockClient(),
              })}
              selectedPath={path}
              pathHref={hashHref}
            />
          ) : (
            <FileExplorer
              storages={STORAGES}
              getProviderAndClient={async () => ({
                provider: mockProvider,
                client: createMockClient(),
              })}
              selectedPath={path}
              onPathChange={setPath}
            />
          )}
        </FileExplorerProvider>
      </div>
    </UIProvider>
  )
}

/** With `pathHref`, a row's name, tree rows, the trail and each row menu's Open
 *  folder are links: hover one for its URL, open it in a new tab, or go back. A
 *  click anywhere else on a row opens it too, in a new tab with a modified or
 *  middle click, and its text, such as a size, can be selected to copy it. */
export const Links: StoryObj<{ links: boolean }> = {
  args: { links: true },
  argTypes: {
    links: {
      name: 'pathHref',
      description: 'Pass `pathHref`, so every path is a link; off, rows open on a click',
      control: 'boolean',
    },
  },
  render: ({ links }) => (
    <LinkedExplorerDemo links={links} initialPath="storybook/demo-bucket/results" />
  ),
  play: async ({ canvasElement, args }) => {
    if (!args.links) {
      return
    }
    const canvas = within(canvasElement)
    const row = await canvas.findByRole('link', { name: 'run-001' }, { timeout: 10000 })
    await expect(row).toHaveAttribute('href', '#/storybook/demo-bucket/results/run-001/')
  },
}

/** A row's right-click menu with Copy open: the file's name, its path within
 *  the storage and its page's link. Arrow keys reach every entry. */
export const RowMenuCopy: StoryObj = {
  render: () => <LinkedExplorerDemo links initialPath="storybook/demo-bucket/results/run-002" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = await canvas.findByRole('link', { name: 'report.ipynb' }, { timeout: 10000 })
    const { left, top } = row.getBoundingClientRect()
    fireEvent.contextMenu(row, { clientX: left + 24, clientY: top + 8 })
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Copy' }))
    await expect(await screen.findByRole('menuitem', { name: 'Copy path' })).toBeVisible()
  },
}

export const NarrowPane: StoryObj = {
  render: () => (
    <ExplorerDemo width={960} initialPath="storybook/demo-bucket/results/run-002/checkpoints" />
  ),
}

export const Phone: StoryObj = {
  render: () => <ExplorerDemo width={390} initialPath="storybook/demo-bucket/results/run-002" />,
}

export const PhoneFolders: StoryObj = {
  ...Phone,
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Folders' }))
    await expect(await screen.findByRole('dialog', { name: 'Folders' })).toBeVisible()
  },
}

const keepsName = (text: string) => (node: { name: string }) =>
  node.name.toLowerCase().includes(text.trim().toLowerCase())
function markMatches(name: string, text: string) {
  const at = name.toLowerCase().indexOf(text.trim().toLowerCase())
  if (!text.trim() || at === -1) {
    return name
  }
  return (
    <>
      {name.slice(0, at)}
      <mark style={{ background: 'var(--theme-accent-subtle)', color: 'inherit', borderRadius: 4 }}>
        {name.slice(at, at + text.trim().length)}
      </mark>
      {name.slice(at + text.trim().length)}
    </>
  )
}

// Said in the list's text column, where a row's name would start.
function nothingNamed(text: string) {
  return (
    <p
      style={{
        margin: 0,
        padding: '4px 12px 8px 56px',
        color: 'var(--theme-muted-text-color)',
        fontSize: 13,
      }}
    >
      Nothing here is named “{text}”.
    </p>
  )
}

/** A host's filter over the names, typed into a field of its own: what `keep`
 *  accepts and each listed folder on the way to a match stay, with `mark` showing
 *  why a row is here. The pane is not narrowed, nothing is listed again, and the
 *  folders open stay open. Clearing the field brings every row back. */
function FilteredDemo({ initial }: { initial: string }) {
  const [filter, setFilter] = useState(initial)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <input
        aria-label="Filter"
        placeholder="Filter"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        style={{
          alignSelf: 'flex-start',
          minWidth: 240,
          padding: '6px 10px',
          borderRadius: 6,
          border: '1px solid var(--theme-border)',
          background: 'var(--theme-input-bg)',
          color: 'inherit',
          font: 'inherit',
        }}
      />
      <ExplorerDemo
        initialPath="storybook/demo-bucket/results/run-002"
        filter={{
          keep: keepsName(filter),
          mark: (name) => markMatches(name, filter),
          empty: nothingNamed(filter.trim()),
        }}
      />
    </div>
  )
}

export const Filtered: StoryObj<{ filter: string }> = {
  args: { filter: 'run' },
  argTypes: {
    filter: {
      description: 'What the field opens with; a shown row’s name holds it, in any case',
      control: 'text',
    },
  },
  render: ({ filter }) => <FilteredDemo initial={filter} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('treeitem', { name: /^run-002/ }, { timeout: 10000 }),
    ).toBeVisible()
    await expect(canvas.queryByRole('treeitem', { name: /^scripts/ })).not.toBeInTheDocument()
  },
}

/** `empty` is said under the roots once the listed folders hold nothing `keep` accepts. */
export const FilteredEmpty: StoryObj = {
  render: () => (
    <ExplorerDemo filter={{ keep: keepsName('notebook'), empty: nothingNamed('notebook') }} />
  ),
}

/** A deep folder in a pane too narrow for its whole trail: the trail folds all
 *  but the parent into the "…" menu, and choosing a folder there opens it. */
export const FoldedTrail: StoryObj = {
  render: () => (
    <ExplorerDemo width={780} initialPath="storybook/demo-bucket/results/run-002/checkpoints" />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trail = await canvas.findByRole('navigation', { name: 'Location' }, { timeout: 10000 })
    const more = await within(trail).findByRole('button', { name: 'Show full path' })
    await expect(within(trail).getByRole('button', { name: 'run-002' })).toBeVisible()
    await userEvent.click(more)
    // The menu fades in.
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'results' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

function ComputeRootDemo() {
  const [connected, setConnected] = useState(true)
  return (
    <div>
      <button type="button" onClick={() => setConnected((c) => !c)}>
        {connected ? 'Disconnect demo-cluster' : 'Reconnect demo-cluster'}
      </button>
      <ExplorerDemo storages={connected ? [STORAGE, COMPUTE_STORAGE] : STORAGES} />
    </div>
  )
}

export const ComputeRoot: StoryObj = {
  render: () => <ComputeRootDemo />,
}

const uploadSession = (
  status: UploadSession['status'],
  overallProgress: number,
  completedFiles: number,
): UploadSession =>
  ({
    id: status,
    storageName: 'demo-bucket',
    targetPath: 'results/run-002',
    uploadNodes: [
      { name: 'metrics.json', file: new Blob(['{}']), relativePath: 'metrics.json' },
      { name: 'stdout.log', file: new Blob(['ok']), relativePath: 'stdout.log' },
    ],
    status,
    queueIndex: 1,
    progress: {
      completedFiles,
      totalFiles: 2,
      totalSizeBytes: 48_000_000,
      overallProgress,
      estimatedSecondsLeft: status === 'uploading' ? 42 : undefined,
      allFiles: new Map([
        [
          'metrics.json',
          { fileKey: 'metrics.json', fileSizeBytes: 16_000_000, percentage: overallProgress },
        ],
        [
          'stdout.log',
          { fileKey: 'stdout.log', fileSizeBytes: 32_000_000, percentage: overallProgress },
        ],
      ]),
    },
    toastId: status,
  }) as unknown as UploadSession

/** An upload's toast in each state; the first shows its details open. */
export const UploadToasts: StoryObj = {
  render: () => (
    <div className="flex w-96 flex-col gap-3">
      {(
        [
          ['uploading', 45, 0],
          ['queued', 0, 0],
          ['completed', 100, 2],
          ['failed', 60, 1],
          ['canceled', 30, 0],
        ] as const
      ).map(([status, progress, done]) => (
        <div key={status} className="panel rounded-lg p-3 shadow">
          <UploadSessionToast session={uploadSession(status, progress, done)} queueLength={3} />
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const [expand] = within(canvasElement).getAllByRole('button', { name: 'Expand details' })
    if (expand) {
      await userEvent.click(expand)
    }
  },
}

/** A folder whose listing failed. */
export const ConnectionIssue: StoryObj = {
  render: () => (
    <div style={{ height: 360 }} className="flex">
      <NoDataAvailablePreview
        selectedStorage={STORAGE}
        connectionIssueMessage="Failed to load contents for results: request timed out"
        onRefresh={async () => {}}
      />
    </div>
  ),
}

/** New CORS rules spreading through the storage; motion stops under reduced motion. */
export const CorsPropagating: StoryObj = {
  render: () => (
    <div style={{ height: 420 }} className="flex items-center">
      <CorsPropagatingPreview />
    </div>
  ),
}

/** A file's details, with Details and Preview tabs. */
export const FileDetails: StoryObj = {
  render: () => <ExplorerDemo initialPath="storybook/demo-bucket/results/run-001/metrics.json" />,
}

/** A source file in the Preview tab, read-only and colored for its language, whatever it is. */
export const CodeFilePreview: StoryObj<{ file: string }> = {
  args: { file: 'go' },
  argTypes: {
    file: {
      control: 'select',
      options: ['go', 'sql', 'markdown'],
      mapping: { go: 'scripts/train.go', sql: 'scripts/report.sql', markdown: 'README.md' },
    },
  },
  render: ({ file }) => <ExplorerDemo key={file} initialPath={`storybook/demo-bucket/${file}`} />,
}

/** Puts back what a story deleted from the in-memory store, so the other stories keep it. */
function restoreObjects() {
  const saved = { ...OBJECTS }
  return () => {
    for (const key of Object.keys(OBJECTS)) {
      delete OBJECTS[key]
    }
    Object.assign(OBJECTS, saved)
  }
}

/** Deleting a file from its row's menu moves focus to the files grid, where the arrow keys
 *  move between rows, rather than leaving it on the page. The delete re-lists the folder
 *  behind a skeleton, which draws the table again, so no row the dialog saw is left. */
export const DeleteMovesFocus: StoryObj = {
  name: 'Delete, focus moves on',
  beforeEach: restoreObjects,
  render: () => <ExplorerDemo initialPath="storybook/demo-bucket/results/run-002" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = await canvas.findByLabelText('Select metrics.json', {}, { timeout: 10000 })
    await userEvent.click(
      within(row.closest('tr') as HTMLElement).getByRole('button', { name: 'More actions' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Confirm delete' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(canvas.queryByLabelText('Select metrics.json')).toBeNull(), {
      timeout: 10000,
    })
    await waitFor(() => expect(canvas.getByRole('grid', { name: 'Files' })).toHaveFocus())
  },
}

/** Checked rows take the theme's selection tint. */
export const CheckedRows: StoryObj = {
  render: () => <ExplorerDemo initialPath="storybook/demo-bucket/results/run-002" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByLabelText('Select metrics.json', {}, { timeout: 10000 }),
    )
    await userEvent.click(
      await canvas.findByLabelText('Select report.ipynb', {}, { timeout: 10000 }),
    )
  },
}
