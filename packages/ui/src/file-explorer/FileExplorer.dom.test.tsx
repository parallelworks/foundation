// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { isPlainClick } from '../components/AppLink'
import { type UILinkComponent, UIProvider } from '../components/Provider'
import { clearSelection, selectText } from '../test/selection'
import { CorsError } from './lib/errors'
import type { TListPageRequest } from './lib/paging'
import type { ExplorerObject, TreeNode, TStorage, TStorageObject } from './lib/types'

const responsive = vi.hoisted(() => ({ width: null as number | null }))
vi.mock('../components/useWidth', () => ({ useWidth: () => responsive.width }))

vi.mock('./FilePreview', () => ({ FilePreview: () => null }))
vi.mock('./FilePreview/Inline', () => ({ FilePreviewInline: () => null }))

import FileExplorer from './FileExplorer'
import { FileExplorerProvider } from './FileExplorerContext'
import { dialogPreviewRoot, loadPreviewContent } from './FilePreview/previewCache'

const VIEWPORT = 600

beforeAll(() => {
  // react-virtual measures with offsetHeight and watches with a ResizeObserver;
  // jsdom does no layout and provides neither.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const isScroller = (el: HTMLElement) =>
    el.classList?.contains('overflow-auto') &&
    (el.classList?.contains('h-full') || el.getAttribute('role') === 'tree')
  for (const property of ['clientHeight', 'offsetHeight']) {
    Object.defineProperty(HTMLElement.prototype, property, {
      configurable: true,
      get(this: HTMLElement) {
        return isScroller(this) ? VIEWPORT : 0
      },
    })
  }
  HTMLElement.prototype.scrollTo = vi.fn()
})

type ListCall = { dir: string; cursor: string | undefined }

const file = (path: string, size = 1): TStorageObject => ({
  path,
  type: 'file',
  size,
})
const dir = (path: string): TStorageObject => ({ path, type: 'directory' })

const PAGES: Record<string, TStorageObject[][]> = {
  '': [[dir('a/'), dir('b/')]],
  'a/': [[file('a/one.txt'), file('a/two.txt', 2), dir('a/sub/')]],
  'a/sub/': [[file('a/sub/deep.txt', 3)]],
  'b/': [[file('b/three.txt', 3)]],
}

/** Serves each directory from scripted pages, keyed by the object-key prefix the
 *  explorer asks for, and records every listing request. */
function scriptedStorage(pages: Record<string, TStorageObject[][]> = PAGES) {
  const fixture = new Map(Object.entries(pages))
  const calls: ListCall[] = []
  const failures = new Map<string, Error>()
  type Response = TStorageObject[] | Error | undefined
  type Gate = { opened: Promise<Response>; open: (response?: Response) => void }
  const pending = new Map<string, Gate[]>()
  const parked = new Map<string, Gate[]>()
  const gateKey = (dir: string, cursor?: string) => `${dir}@${cursor ?? ''}`

  const client = {
    getExpiresAt: () => new Date(Date.now() + 3_600_000),
    async listDirectory(input: unknown) {
      const { dir, cursor } = input as ListCall
      calls.push({ dir, cursor })
      const key = gateKey(dir, cursor)
      const gate = pending.get(key)?.shift()
      let response: Response
      if (gate) {
        parked.set(key, [...(parked.get(key) ?? []), gate])
        response = await gate.opened
      }
      if (response instanceof Error) {
        throw response
      }
      const failure = failures.get(dir)
      if (failure) {
        throw failure
      }
      if (response) {
        return { objects: response, next: undefined }
      }
      const dirPages = fixture.get(dir) ?? [[]]
      const index = cursor ? Number(cursor) : 0
      return {
        objects: dirPages[index] ?? [],
        next: index + 1 < dirPages.length ? String(index + 1) : undefined,
      }
    },
    getFile: async () => [null, null] as [string | null, Error | null],
    async deleteFiles(input: unknown) {
      const { keys } = input as { keys: string[] }
      for (const [path, dirPages] of fixture) {
        fixture.set(
          path,
          dirPages.map((page) => page.filter((o) => !keys.includes(o.path))),
        )
      }
      return {}
    },
    uploadFile: async () => ({}),
    async renameEntry(input: unknown) {
      const { from, name } = input as { from: string; name: string }
      const to = from.replace(/[^/]+(\/?)$/, `${name}$1`)
      for (const [path, dirPages] of fixture) {
        fixture.set(
          path,
          dirPages.map((page) => page.map((o) => (o.path === from ? { ...o, path: to } : o))),
        )
      }
      return {}
    },
  }
  const provider = {
    listDirectoryInput: (_storage: TStorage, dirPath = '', page: TListPageRequest = {}) => ({
      dir: dirPath,
      cursor: page.cursor,
    }),
    convertDataToStorageObjects: (data: unknown) => (data as { objects: TStorageObject[] }).objects,
    nextPageCursor: (data: unknown) => (data as { next?: string }).next,
    deleteFilesInput: (_name: string, nodes: TreeNode[]) => ({
      keys: nodes.map((n) => n.relativePath ?? n.path),
    }),
    renameInput: (_name: string, node: TreeNode, name: string) => ({
      from: node.relativePath ?? node.path,
      name,
    }),
  }

  return {
    calls,
    callsFor: (path: string) => calls.filter((c) => c.dir === path),
    fixture,
    failWith: (path: string, error: Error) => failures.set(path, error),
    recover: (path: string) => failures.delete(path),
    /** Parks the next request for this directory and cursor until `release`;
     *  each call parks one more request. */
    hold(path: string, cursor?: string) {
      let open: Gate['open'] = () => {}
      const opened = new Promise<Response>((resolve) => {
        open = resolve
      })
      const key = gateKey(path, cursor)
      pending.set(key, [...(pending.get(key) ?? []), { opened, open }])
    },
    /** Lets the oldest parked request through, answering with `response` in
     *  place of the fixture when given. */
    async release(path: string, cursor?: string, response?: Response) {
      const key = gateKey(path, cursor)
      const gate = parked.get(key)?.shift() ?? pending.get(key)?.shift()
      gate?.open(response)
      await act(async () => {})
    },
    getProviderAndClient: async () => ({ provider, client }),
  }
}

type Script = ReturnType<typeof scriptedStorage>

const storage: TStorage = {
  id: 'storage-1',
  name: 'bucket',
  user: 'user',
  displayName: 'bucket',
  csp: 'aws',
  type: 'bucket',
  canWrite: true,
}

// Tree paths are keyed on the owning user, and the router strips the trailing
// slash off a directory, which is the shape the explorer receives for a folder.
const ROOT = `${storage.user}/${storage.name}`
const FOLDER_A = `${ROOT}/a`
const FOLDER_B = `${ROOT}/b`

const explorer = (
  selectedPath: string,
  script: Script,
  storages: TStorage[] = [storage],
  errorMessage?: (error: unknown) => string | undefined,
) => (
  <FileExplorerProvider errorMessage={errorMessage}>
    <FileExplorer
      getProviderAndClient={script.getProviderAndClient}
      storages={storages}
      selectedPath={selectedPath}
      onPathChange={() => {}}
    />
  </FileExplorerProvider>
)

async function renderExplorer(
  selectedPath: string,
  script: Script = scriptedStorage(),
  errorMessage?: (error: unknown) => string | undefined,
) {
  const utils = render(explorer(selectedPath, script, [storage], errorMessage))
  await act(async () => {})
  return {
    ...utils,
    script,
    /** Re-renders with a new prop value, the way the router does on back/forward. */
    async navigate(path: string, storages?: TStorage[]) {
      utils.rerender(explorer(path, script, storages))
      await act(async () => {})
    },
  }
}

const deleteButton = () => screen.getByLabelText('Delete')
const refreshButton = () => screen.getByLabelText('Refresh')
const check = (name: string) => fireEvent.click(screen.getByLabelText(`Select ${name}`))
const rowNames = () =>
  screen
    .getAllByLabelText(/^Select /)
    .map((el) => el.getAttribute('aria-label')?.replace('Select ', ''))
    .filter((name) => name !== 'all')
const treeItem = (name: string) =>
  screen.getAllByRole('treeitem').find((el) => el.textContent === name)
const findTreeItem = (name: string) =>
  waitFor(() => {
    const item = treeItem(name)
    expect(item).toBeDefined()
    return item as HTMLElement
  })
const grid = () => screen.getByRole('grid')
const loadMoreButton = () => within(grid()).queryByRole('button', { name: 'Load more' })
const listCall = (path: string, cursor?: string): ListCall => ({
  dir: path,
  cursor,
})

describe('FileExplorer listing on demand', () => {
  it('lists the root and then the deep-linked folder once each, with a skeleton in between', async () => {
    const script = scriptedStorage()
    script.hold('a/')
    await renderExplorer(FOLDER_A, script)

    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(1))
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument()
    expect(screen.queryByText('This folder is empty')).not.toBeInTheDocument()

    await script.release('a/')

    expect(await screen.findByLabelText('Select one.txt')).toBeInTheDocument()
    expect(script.calls).toEqual([listCall(''), listCall('a/')])
  })

  it('lists a folder expanded with ArrowRight once, and not again when re-expanded', async () => {
    const { script } = await renderExplorer(ROOT)
    await screen.findByLabelText('Select a')
    expect(script.callsFor('a/')).toHaveLength(0)

    fireEvent.keyDown(treeItem('a') as HTMLElement, { key: 'ArrowRight' })

    expect(await findTreeItem('one.txt')).toBeInTheDocument()
    expect(script.callsFor('a/')).toEqual([listCall('a/')])

    fireEvent.keyDown(treeItem('a') as HTMLElement, { key: 'ArrowLeft' })
    await act(async () => {})
    expect(treeItem('one.txt')).toBeUndefined()
    fireEvent.keyDown(treeItem('a') as HTMLElement, { key: 'ArrowRight' })
    await act(async () => {})

    expect(treeItem('one.txt')).toBeDefined()
    expect(script.callsFor('a/')).toHaveLength(1)
  })

  it('re-lists an expanded subfolder after its parent is refreshed', async () => {
    const { script, navigate } = await renderExplorer(`${FOLDER_A}/sub`)
    await screen.findByLabelText('Select deep.txt')
    await navigate(FOLDER_A)
    await screen.findByLabelText('Select one.txt')

    fireEvent.click(refreshButton())

    await waitFor(() => expect(script.callsFor('a/sub/')).toHaveLength(2))
    expect(script.callsFor('a/').at(-1)).toEqual(listCall('a/'))
    expect(await findTreeItem('deep.txt')).toBeInTheDocument()

    await navigate(`${FOLDER_A}/sub`)

    expect(await screen.findByLabelText('Select deep.txt')).toBeInTheDocument()
    expect(script.callsFor('a/sub/')).toHaveLength(2)
  })

  it('drops a row the refreshed listing no longer returns, and leaves collapsed folders alone', async () => {
    const { script } = await renderExplorer(FOLDER_A)
    await screen.findByLabelText('Select two.txt')
    script.fixture.set('a/', [[file('a/one.txt'), dir('a/sub/')]])

    fireEvent.click(refreshButton())

    await waitFor(() => expect(screen.queryByLabelText('Select two.txt')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Select one.txt')).toBeInTheDocument()
    expect(script.callsFor('a/')).toHaveLength(2)
    expect(script.callsFor('')).toHaveLength(2)
    expect(script.callsFor('a/sub/')).toHaveLength(0)
    expect(script.callsFor('b/')).toHaveLength(0)
  })

  it('lists a collapsed folder again when it is opened after a refresh', async () => {
    const { script } = await renderExplorer(ROOT)
    await screen.findByLabelText('Select a')
    fireEvent.keyDown(treeItem('a') as HTMLElement, { key: 'ArrowRight' })
    await findTreeItem('one.txt')
    fireEvent.keyDown(treeItem('a') as HTMLElement, { key: 'ArrowLeft' })
    script.fixture.set('a/', [[file('a/one.txt'), file('a/new.txt')]])

    fireEvent.click(refreshButton())
    await waitFor(() => expect(script.callsFor('')).toHaveLength(2))
    expect(script.callsFor('a/')).toHaveLength(1)
    fireEvent.keyDown(treeItem('a') as HTMLElement, { key: 'ArrowRight' })

    expect(await findTreeItem('new.txt')).toBeInTheDocument()
    expect(script.callsFor('a/')).toHaveLength(2)
  })

  it('keeps the tree and the folder actions in place while a refresh is in flight', async () => {
    const { script } = await renderExplorer(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    script.hold('a/')

    fireEvent.click(refreshButton())
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(2))

    expect(treeItem('one.txt')).toBeDefined()
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument()
    expect(deleteButton()).toBeInTheDocument()

    await script.release('a/')

    expect(await screen.findByLabelText('Select two.txt')).toBeInTheDocument()
  })

  // A refresh bypasses the in-flight guard, so the first page it superseded can
  // still land or fail afterwards. Neither may undo the refresh.
  it('keeps the refreshed rows when the first page it superseded lands afterwards', async () => {
    const script = scriptedStorage()
    script.hold('a/')
    script.hold('a/')
    await renderExplorer(FOLDER_A, script)
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(1))

    fireEvent.click(refreshButton())
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(2))
    await script.release('a/', undefined, [file('a/stale.txt')])
    await script.release('a/')

    expect(await screen.findByLabelText('Select one.txt')).toBeInTheDocument()
    expect(rowNames()).not.toContain('stale.txt')
    expect(script.callsFor('a/')).toHaveLength(2)
  })

  it('keeps the refreshed rows when the first page it superseded fails afterwards', async () => {
    const script = scriptedStorage()
    script.hold('a/')
    script.hold('a/')
    await renderExplorer(FOLDER_A, script)
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(1))

    fireEvent.click(refreshButton())
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(2))
    await script.release('a/', undefined, new Error('boom'))
    await script.release('a/')

    expect(await screen.findByLabelText('Select one.txt')).toBeInTheDocument()
    expect(screen.queryByText('Connection issue')).toBeNull()
    expect(screen.queryByText(/boom/)).toBeNull()
  })
})

describe('FileExplorer paging', () => {
  const PAGED = {
    ...PAGES,
    'a/': [[file('a/zeta.txt'), file('a/alpha.txt')], [file('a/mid.txt')]],
  }

  it('appends the next page behind the sentinel and sorts once the folder is complete', async () => {
    const script = scriptedStorage(PAGED)
    await renderExplorer(FOLDER_A, script)
    await screen.findByLabelText('Select alpha.txt')
    expect(rowNames()).toEqual(['zeta.txt', 'alpha.txt'])

    script.hold('a/', '1')
    fireEvent.click(loadMoreButton()!)
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(2))
    expect(within(grid()).getByText('Loading more items…')).toBeInTheDocument()
    await script.release('a/', '1')

    await screen.findByLabelText('Select mid.txt')
    expect(rowNames()).toEqual(['alpha.txt', 'mid.txt', 'zeta.txt'])
    expect(loadMoreButton()).toBeNull()
    expect(script.callsFor('a/')).toEqual([listCall('a/'), listCall('a/', '1')])
  })

  it('drops a page that lands after the folder was refreshed', async () => {
    const script = scriptedStorage(PAGED)
    await renderExplorer(FOLDER_A, script)
    await screen.findByLabelText('Select alpha.txt')

    script.hold('a/', '1')
    fireEvent.click(loadMoreButton()!)
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(2))
    script.hold('a/')
    fireEvent.click(refreshButton())
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(3))

    // The stale page may not show up anywhere, not even in the tree while the
    // table is still a skeleton.
    await script.release('a/', '1')
    expect(treeItem('mid.txt')).toBeUndefined()
    await script.release('a/')

    await screen.findByLabelText('Select alpha.txt')
    expect(rowNames()).toEqual(['zeta.txt', 'alpha.txt'])
    expect(loadMoreButton()).toBeInTheDocument()
    expect(script.callsFor('a/')).toHaveLength(3)
  })

  it('keeps the refreshed folder when the page it superseded fails', async () => {
    const script = scriptedStorage(PAGED)
    await renderExplorer(FOLDER_A, script)
    await screen.findByLabelText('Select alpha.txt')

    script.hold('a/', '1')
    fireEvent.click(loadMoreButton()!)
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(2))
    fireEvent.click(refreshButton())
    await waitFor(() => expect(rowNames()).toEqual(['zeta.txt', 'alpha.txt']))

    script.failWith('a/', new Error('boom'))
    await script.release('a/', '1')

    expect(rowNames()).toEqual(['zeta.txt', 'alpha.txt'])
    expect(screen.queryByText(/boom/)).toBeNull()
    expect(loadMoreButton()).toBeInTheDocument()
  })
})

describe('FileExplorer listing failures', () => {
  it('reports a failed folder once and re-lists it on Try again', async () => {
    const script = scriptedStorage()
    script.failWith('a/', new Error('boom'))
    await renderExplorer(FOLDER_A, script)

    expect(await screen.findByText('Connection issue')).toBeInTheDocument()
    expect(
      screen.getByText('Failed to load contents for a: The storage service returned an error'),
    ).toBeInTheDocument()
    expect(screen.getByText('boom')).toBeInTheDocument()
    await act(async () => {})
    expect(script.callsFor('a/')).toHaveLength(1)

    script.recover('a/')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByLabelText('Select one.txt')).toBeInTheDocument()
    expect(script.callsFor('a/')).toHaveLength(2)
  })

  it("says why a folder failed in the host's words for an error it knows", async () => {
    const script = scriptedStorage()
    script.failWith('a/', Object.assign(new Error('forbidden'), { code: 'forbidden' }))
    await renderExplorer(FOLDER_A, script, (error) =>
      (error as { code?: string }).code === 'forbidden' ? 'You can’t open this folder.' : undefined,
    )

    expect(
      await screen.findByText('Failed to load contents for a: You can’t open this folder.'),
    ).toBeInTheDocument()
  })

  it("names a storage refusal by its code and keeps the error's own text as detail", async () => {
    const script = scriptedStorage()
    const denied = Object.assign(new Error('User: arn:aws:iam::123:user/x is not authorized'), {
      name: 'AccessDenied',
      $metadata: { httpStatusCode: 403 },
    })
    script.failWith('a/', denied)
    await renderExplorer(FOLDER_A, script, () => 'Something went wrong')

    expect(
      await screen.findByText(
        'Failed to load contents for a: You don’t have access to this storage',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('User: arn:aws:iam::123:user/x is not authorized')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy error' })).toBeInTheDocument()
  })

  it('re-lists the deepest folder it has on Try again, then walks down to the target', async () => {
    const { script } = await renderExplorer(`${ROOT}/nope`)
    await screen.findByText("Couldn't find nope")
    script.fixture.set('', [[dir('a/'), dir('b/'), dir('nope/')]])
    script.fixture.set('nope/', [[file('nope/found.txt')]])

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByLabelText('Select found.txt')).toBeInTheDocument()
    expect(script.calls).toEqual([listCall(''), listCall(''), listCall('nope/')])
  })

  // Restarting the walk would re-list page 1 and hit the same page bound again, so a
  // target sitting past 20 pages could never be reached by retrying.
  it('resumes paging on Try again instead of re-listing the folder from page 1', async () => {
    const script = scriptedStorage({
      '': [[dir('a/')], [dir('deep/')]],
      'deep/': [[file('deep/found.txt')]],
    })
    script.hold('', '1')
    await renderExplorer(`${ROOT}/deep`, script)
    await waitFor(() => expect(script.callsFor('')).toHaveLength(2))
    script.failWith('', new Error('boom'))
    await script.release('', '1')
    const notFound = (await screen.findByText("Couldn't find deep")).parentElement as HTMLElement
    script.recover('')

    // The tree's failed row has its own Retry; this is the panel's.
    fireEvent.click(within(notFound).getByRole('button', { name: 'Retry' }))

    expect(await screen.findByLabelText('Select found.txt')).toBeInTheDocument()
    expect(script.calls).toEqual([
      listCall(''),
      listCall('', '1'),
      listCall('', '1'),
      listCall('deep/'),
    ])
  })

  it('lists the folder once a silent probe gets through after CORS rules are added', async () => {
    const script = scriptedStorage()
    script.failWith('', new CorsError('blocked'))
    const provision = vi.fn(async () => ({}))
    render(
      <UIProvider data={{ provisionCorsRules: provision }}>{explorer(ROOT, script)}</UIProvider>,
    )
    const addRules = await screen.findByRole('button', {
      name: 'Add CORS rules',
    })

    script.recover('')
    vi.useFakeTimers()
    try {
      fireEvent.click(addRules)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000)
      })
    } finally {
      vi.useRealTimers()
    }

    expect(provision).toHaveBeenCalledTimes(1)
    expect(await screen.findByLabelText('Select a')).toBeInTheDocument()
    expect(rowNames()).toEqual(['a', 'b'])
  })
})

describe('FileExplorer mutations', () => {
  it('re-lists the parent after a delete so the row is gone, and leaves an expanded subfolder alone', async () => {
    const { script, navigate } = await renderExplorer(`${FOLDER_A}/sub`)
    await screen.findByLabelText('Select deep.txt')
    await navigate(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    check('one.txt')
    fireEvent.click(deleteButton())
    await screen.findByText('Confirm delete')
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' }).at(-1)!)

    await waitFor(() => expect(screen.queryByLabelText('Select one.txt')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Select two.txt')).toBeInTheDocument()
    expect(script.callsFor('a/')).toHaveLength(2)
    expect(treeItem('deep.txt')).toBeDefined()
    expect(script.callsFor('a/sub/')).toHaveLength(1)
  })

  it('moves focus to the files grid, not the page, after a file is deleted from its row', async () => {
    const { script } = await renderExplorer(FOLDER_A)
    const one = (await screen.findByLabelText('Select one.txt')).closest('tr') as HTMLElement
    const more = within(one).getByRole('button', { name: 'More actions' })
    more.focus()
    fireEvent.click(more)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Confirm delete' })
    // The re-list after the delete shows the skeleton in the table's place, as it does
    // against a real store, so the table and its rows are drawn again.
    script.hold('a/')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(script.callsFor('a/')).toHaveLength(2))
    await waitFor(() => expect(screen.queryByRole('grid', { name: 'Files' })).toBeNull())
    await script.release('a/')

    await waitFor(() => expect(screen.queryByLabelText('Select one.txt')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('grid', { name: 'Files' })).toHaveFocus())
  })
})

describe('FileExplorer storages prop', () => {
  it('shows a storage added after mount without a remount', async () => {
    const { navigate } = await renderExplorer(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    const other: TStorage = {
      ...storage,
      id: 'storage-2',
      name: 'other',
      displayName: 'other',
    }

    await navigate(FOLDER_A, [storage, other])

    expect(await findTreeItem('other')).toBeInTheDocument()
    expect(screen.getByLabelText('Select one.txt')).toBeInTheDocument()
  })
})

describe('FileExplorer storage groups', () => {
  afterEach(() => localStorage.clear())

  it('grouped by type, opens the group of a deep-linked storage that joins after mount', async () => {
    const script = scriptedStorage()
    const grouped = { ...storage, group: '~buckets' }
    const view = (storages: TStorage[]) => (
      <FileExplorerProvider>
        <FileExplorer
          getProviderAndClient={script.getProviderAndClient}
          storages={storages}
          storageGroups={[{ id: '~buckets', label: 'Buckets' }]}
          selectedPath={FOLDER_A}
          onPathChange={() => {}}
          showUserHierarchy
        />
      </FileExplorerProvider>
    )
    const { rerender } = render(view([]))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Type' }))

    rerender(view([grouped]))
    await act(async () => {})

    expect(await findTreeItem('Buckets')).toHaveAttribute('aria-expanded', 'true')
    expect(await findTreeItem('one.txt')).toBeInTheDocument()
  })

  it('leaves a selected user, which grouping by type removes', async () => {
    const onPathChange = vi.fn()
    render(
      <FileExplorerProvider>
        <FileExplorer
          getProviderAndClient={scriptedStorage().getProviderAndClient}
          storages={[{ ...storage, group: '~buckets' }]}
          storageGroups={[{ id: '~buckets', label: 'Buckets' }]}
          selectedPath={`${storage.user}/`}
          onPathChange={onPathChange}
          showUserHierarchy
        />
      </FileExplorerProvider>,
    )
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: 'Type' }))
    await act(async () => {})

    expect(onPathChange).toHaveBeenCalledWith('')
    expect(screen.getByRole('button', { name: 'Type' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens a link to a type folder grouped by type', async () => {
    render(
      <FileExplorerProvider>
        <FileExplorer
          getProviderAndClient={scriptedStorage().getProviderAndClient}
          storages={[{ ...storage, group: '~buckets' }]}
          storageGroups={[{ id: '~buckets', label: 'Buckets' }]}
          selectedPath="~buckets/"
          onPathChange={() => {}}
          showUserHierarchy
        />
      </FileExplorerProvider>,
    )

    expect(await findTreeItem('Buckets')).toHaveAttribute('aria-selected', 'true')
  })
})

describe('FileExplorer storage removal', () => {
  const other: TStorage = { ...storage, id: 'storage-2', name: 'other', displayName: 'other' }
  const OTHER_ROOT = `${other.user}/${other.name}/`

  async function renderTwo(selectedPath: string) {
    const bucket = scriptedStorage()
    const otherBucket = scriptedStorage()
    const onPathChange = vi.fn()
    const view = (path: string, storages: TStorage[]) => (
      <FileExplorerProvider>
        <FileExplorer
          getProviderAndClient={(s) =>
            (s.id === other.id ? otherBucket : bucket).getProviderAndClient()
          }
          storages={storages}
          selectedPath={path}
          onPathChange={onPathChange}
          showUserHierarchy
          initialExpandedPaths={[`${storage.user}/`, OTHER_ROOT]}
        />
      </FileExplorerProvider>
    )
    const utils = render(view(selectedPath, [storage, other]))
    await act(async () => {})
    return {
      bucket,
      otherBucket,
      onPathChange,
      async rerender(path: string, storages: TStorage[]) {
        utils.rerender(view(path, storages))
        await act(async () => {})
      },
    }
  }

  it('moves a selection inside a removed storage to the user and leaves the other storage alone', async () => {
    const { otherBucket, onPathChange, rerender } = await renderTwo(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    await waitFor(() => expect(otherBucket.callsFor('')).toHaveLength(1))

    await rerender(FOLDER_A, [other])

    expect(onPathChange).toHaveBeenCalledWith(`${storage.user}/`)
    expect(treeItem('bucket')).toBeUndefined()
    expect(await findTreeItem('other')).toBeInTheDocument()
    expect(treeItem('a')).toBeDefined()
    expect(otherBucket.callsFor('')).toHaveLength(1)
  })

  it('lists a storage that comes back afresh instead of showing what it held before', async () => {
    const { bucket, otherBucket, rerender } = await renderTwo(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    expect(bucket.callsFor('')).toHaveLength(1)
    expect(bucket.callsFor('a/')).toHaveLength(1)

    await rerender(`${storage.user}/`, [other])
    bucket.fixture.set('', [[dir('c/')]])
    await rerender(`${storage.user}/`, [storage, other])

    await waitFor(() => expect(bucket.callsFor('')).toHaveLength(2))
    expect(await findTreeItem('c')).toBeInTheDocument()
    expect(bucket.callsFor('a/')).toHaveLength(1)
    expect(otherBucket.callsFor('')).toHaveLength(1)
  })

  it('lists a storage whose root moves from its new root and moves a selection inside it there', async () => {
    const { bucket, otherBucket, onPathChange, rerender } = await renderTwo(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    expect(bucket.callsFor('')).toHaveLength(1)

    bucket.fixture.set('', [[dir('c/')]])
    const rerooted = [{ ...storage, rootPath: '/data' }, other]
    await rerender(FOLDER_A, rerooted)

    const root = `${storage.user}/${storage.name}/`
    expect(onPathChange).toHaveBeenCalledWith(root)
    await rerender(root, rerooted)

    await waitFor(() => expect(bucket.callsFor('')).toHaveLength(2))
    expect(await findTreeItem('c')).toBeInTheDocument()
    expect(screen.getAllByRole('treeitem').filter((el) => el.textContent === 'a')).toHaveLength(1)
    expect(bucket.callsFor('a/')).toHaveLength(1)
    expect(otherBucket.callsFor('')).toHaveLength(1)
  })

  it('unchecks rows at the root of a storage whose root moves', async () => {
    const root = `${storage.user}/${storage.name}/`
    const { bucket, rerender } = await renderTwo(root)
    check('a')

    bucket.fixture.set('', [[dir('a/'), dir('c/')]])
    await rerender(root, [{ ...storage, rootPath: '/data' }, other])

    expect(await findTreeItem('c')).toBeInTheDocument()
    expect(screen.getByLabelText('Select a')).not.toBeChecked()
    expect(deleteButton()).toBeDisabled()
  })
})

describe('FileExplorer selection across navigation', () => {
  // Back/forward changes the path prop with none of the component's own handlers
  // running, so a checked set held over aimed delete at the folder just left.
  it('drops the previous folder from the delete target when the path prop changes', async () => {
    const { navigate } = await renderExplorer(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    check('one.txt')

    await navigate(FOLDER_B)
    await screen.findByLabelText('Select three.txt')
    expect(deleteButton()).toBeDisabled()
    check('three.txt')
    fireEvent.click(deleteButton())

    const confirm = await screen.findByText(/Confirm delete/)
    expect(confirm).toBeInTheDocument()
    expect(screen.getByText(`${FOLDER_B}/three.txt`)).toBeInTheDocument()
    expect(screen.queryByText(`${FOLDER_A}/one.txt`)).not.toBeInTheDocument()
  })

  // The normalized path is derived from the tree as well as the prop, so it
  // recomputes whenever storages arrive. That must not wipe a live selection.
  it('keeps the checked set when the tree data changes but the folder does not', async () => {
    const { navigate } = await renderExplorer(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    check('one.txt')

    await navigate(FOLDER_A, [{ ...storage }])

    expect(screen.getByLabelText('Select one.txt')).toBeChecked()
    expect(deleteButton()).toBeEnabled()
  })
})

describe('FileExplorer filter', () => {
  type Filter = ComponentProps<typeof FileExplorer>['filter']
  const named = (text: string) => (node: TreeNode) => node.name.includes(text)
  const element = (script: Script, filter: Filter, selectedPath = FOLDER_A) => (
    <FileExplorerProvider>
      <FileExplorer
        getProviderAndClient={script.getProviderAndClient}
        storages={[storage]}
        selectedPath={selectedPath}
        onPathChange={() => {}}
        filter={filter}
      />
    </FileExplorerProvider>
  )
  const treeNames = () => screen.getAllByRole('treeitem').map((row) => row.textContent)

  it('keeps the matches and the folders on the way to them, and lists nothing again', async () => {
    const script = scriptedStorage()
    const { rerender } = render(element(script, undefined))
    await act(async () => {})
    await findTreeItem('sub')
    const listed = script.calls.length

    rerender(element(script, { keep: named('sub') }))
    await act(async () => {})

    expect(treeNames()).toEqual(['bucket', 'a', 'sub'])
    expect(script.calls).toHaveLength(listed)
  })

  it('keeps a selection the filter hides, with the tab stopping at the first row meanwhile', async () => {
    const script = scriptedStorage()
    const file = `${FOLDER_A}/one.txt`
    const { rerender } = render(element(script, undefined, file))
    await act(async () => {})
    expect(await findTreeItem('one.txt')).toHaveAttribute('aria-selected', 'true')

    rerender(element(script, { keep: named('sub') }, file))
    await act(async () => {})
    expect(treeNames()).toEqual(['bucket', 'a', 'sub'])
    expect(treeItem('bucket')).toHaveAttribute('tabindex', '0')
    expect(treeItem('sub')).toHaveAttribute('tabindex', '-1')

    rerender(element(script, undefined, file))
    await act(async () => {})
    expect(treeItem('one.txt')).toHaveAttribute('aria-selected', 'true')
    expect(treeItem('one.txt')).toHaveAttribute('tabindex', '0')
  })

  it('says what the host wrote once nothing listed is left, and only then', async () => {
    const script = scriptedStorage()
    script.hold('')
    render(element(script, { keep: named('zzz'), empty: 'Nothing matches' }))
    await act(async () => {})
    await waitFor(() => expect(script.callsFor('')).toHaveLength(1))
    expect(screen.queryByText('Nothing matches')).not.toBeInTheDocument()

    await script.release('')
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument()
    expect(treeNames()).toEqual(['bucket'])
  })

  it('marks what matched in each shown name', async () => {
    const script = scriptedStorage()
    const { rerender } = render(element(script, undefined))
    await act(async () => {})
    await findTreeItem('sub')

    rerender(element(script, { keep: named('sub'), mark: (name) => <mark>{name}</mark> }))
    await act(async () => {})

    expect(within(await findTreeItem('sub')).getByText('sub').tagName).toBe('MARK')
  })
})

describe('FileExplorer host extensions', () => {
  it('adds host row actions to a folder menu and shows host content in the folder header', async () => {
    const script = scriptedStorage()
    const onSelect = vi.fn()
    render(
      <FileExplorerProvider>
        <FileExplorer
          getProviderAndClient={script.getProviderAndClient}
          storages={[storage]}
          selectedPath={FOLDER_A}
          onPathChange={() => {}}
          extraRowActions={(node, owner) =>
            node.type === 'directory' && owner?.id === storage.id
              ? [
                  {
                    key: 'host',
                    label: 'Host action',
                    icon: null,
                    onClick: () => onSelect(node.name),
                  },
                ]
              : []
          }
          headerAccessory={(node) => <span>{`header for ${node.name}`}</span>}
          crumbLabel={(node, owner) => (node.root ? `${owner?.name}:/srv` : undefined)}
        />
      </FileExplorerProvider>,
    )
    await act(async () => {})

    expect(await screen.findByText('header for a')).toBeInTheDocument()
    const trail = within(screen.getByRole('navigation', { name: 'Location' }))
    expect(trail.getByRole('button', { name: `${storage.name}:/srv` })).toBeInTheDocument()

    fireEvent.contextMenu(await findTreeItem('b'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Host action' }))
    expect(onSelect).toHaveBeenCalledWith('b')
  })
})

describe('FileExplorer copy path', () => {
  it.each([
    ['file', 'one.txt', 'a/one.txt'],
    ['folder', 'b', 'b'],
  ])("copies a %s's path within its storage from its Copy menu", async (_, row, path) => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    await renderExplorer(FOLDER_A)

    fireEvent.contextMenu(await findTreeItem(row))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy path' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(path))
  })

  it('offers nothing to copy for the storage root', async () => {
    await renderExplorer(FOLDER_A)

    fireEvent.contextMenu(await findTreeItem(storage.name))
    expect(await screen.findByRole('menuitem', { name: 'Open folder' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Copy' })).not.toBeInTheDocument()
  })
})

describe('FileExplorer write without delete', () => {
  it('offers upload and new folder but no delete when the storage cannot delete', async () => {
    const script = scriptedStorage()
    render(explorer(FOLDER_A, script, [{ ...storage, canUpload: true, canDelete: false }]))
    await act(async () => {})

    expect(screen.getByLabelText('Upload')).toBeInTheDocument()
    expect(screen.getByLabelText('New folder')).toBeInTheDocument()
    expect(screen.queryByLabelText('Delete')).not.toBeInTheDocument()

    fireEvent.contextMenu(await findTreeItem('b'))
    expect(await screen.findByRole('menuitem', { name: 'New folder' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
  })
})

describe('FileExplorer rename', () => {
  it('renames a file from its row menu and re-lists the folder', async () => {
    const script = scriptedStorage()
    render(explorer(FOLDER_A, script, [{ ...storage, canRename: true }]))
    await act(async () => {})

    fireEvent.contextMenu(await findTreeItem('one.txt'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const name = await screen.findByPlaceholderText('New name')
    expect(name).toHaveValue('one.txt')
    fireEvent.change(name, { target: { value: 'two.txt' } })
    expect(await screen.findByText('An item with this name already exists.')).toBeInTheDocument()
    fireEvent.change(name, { target: { value: 'renamed.txt' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))

    expect(await screen.findByLabelText('Select renamed.txt')).toBeInTheDocument()
    expect(screen.queryByLabelText('Select one.txt')).not.toBeInTheDocument()
  })

  it('offers no rename when the storage cannot rename', async () => {
    await renderExplorer(FOLDER_A)

    fireEvent.contextMenu(await findTreeItem('one.txt'))
    expect(await screen.findByRole('menuitem', { name: 'Download' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Rename' })).not.toBeInTheDocument()
  })
})

describe('FileExplorer transfer limit', () => {
  const capped = { ...storage, canUpload: true, transferLimitBytes: 1024 }

  it('disables download for a file above the limit and names the limit', async () => {
    const script = scriptedStorage({
      ...PAGES,
      'a/': [[file('a/small.txt', 1024), file('a/big.bin', 2048)]],
    })
    render(explorer(FOLDER_A, script, [capped]))
    await act(async () => {})

    fireEvent.contextMenu(await findTreeItem('big.bin'))
    const download = await screen.findByRole('menuitem', { name: /^Download/ })
    expect(download).toHaveAttribute('aria-disabled', 'true')
    expect(download).toHaveAccessibleName(expect.stringContaining('1 KB'))

    fireEvent.keyDown(download, { key: 'Escape' })
    fireEvent.contextMenu(await findTreeItem('small.txt'))
    expect(await screen.findByRole('menuitem', { name: 'Download' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('skips files above the limit from an upload and lists them', async () => {
    const { container } = render(explorer(FOLDER_A, scriptedStorage(), [capped]))
    await act(async () => {})

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, {
      target: {
        files: [new File(['x'.repeat(10)], 'ok.txt'), new File(['x'.repeat(2048)], 'huge.bin')],
      },
    })

    const notice = await screen.findByText(/1 KB limit/)
    const followsNotice = (node: Node) =>
      notice.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING
    expect(followsNotice(screen.getByText('huge.bin'))).toBeTruthy()
    expect(followsNotice(screen.getByText('ok.txt'))).toBeFalsy()
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled()
  })
})

describe('FileExplorer folder download', () => {
  const folderExplorer = (
    selectedPath: string,
    downloadCommand?: { label: string; build: (objects: ExplorerObject[]) => string },
  ) => (
    <FileExplorerProvider>
      <FileExplorer
        getProviderAndClient={scriptedStorage().getProviderAndClient}
        storages={[storage]}
        selectedPath={selectedPath}
        onPathChange={() => {}}
        downloadCommand={downloadCommand}
      />
    </FileExplorerProvider>
  )

  it('offers only the command for a folder, and nothing without one or at the root', async () => {
    const command = {
      label: 'Or use the CLI',
      build: (objects: ExplorerObject[]) =>
        objects.map(({ type, key }) => `cp ${type} ${key}`).join('\n'),
    }
    const { rerender } = render(folderExplorer(FOLDER_A, command))
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(
      await screen.findByRole('menuitem', { name: /Download to this computer/ }),
    ).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('cp directory a/')).toBeInTheDocument()

    rerender(folderExplorer(FOLDER_A))
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()

    rerender(folderExplorer(ROOT, command))
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()
  })
})

describe('FileExplorer landmarks and names', () => {
  it("names the folder's trail and marks the open folder", async () => {
    await renderExplorer(FOLDER_A)
    const trail = await screen.findByRole('navigation', { name: 'Location' })
    expect(trail.querySelector('[aria-current]')).toHaveAttribute('aria-current', 'location')
    expect(trail.querySelector('[aria-current]')).toHaveTextContent(/^a$/)
    expect(within(trail).getAllByRole('listitem').length).toBeGreaterThan(1)
  })

  it('goes back up the trail with buttons when the host keeps no path in its URL', async () => {
    const onPathChange = vi.fn()
    render(
      <FileExplorerProvider>
        <FileExplorer
          getProviderAndClient={scriptedStorage().getProviderAndClient}
          storages={[storage]}
          selectedPath={FOLDER_A}
          onPathChange={onPathChange}
        />
      </FileExplorerProvider>,
    )
    await act(async () => {})
    const trail = screen.getByRole('navigation', { name: 'Location' })
    expect(within(trail).queryByRole('link')).toBeNull()
    fireEvent.click(within(trail).getByRole('button', { name: 'bucket' }))
    expect(onPathChange).toHaveBeenCalledWith(`${ROOT}/`)
  })

  it('names the file grid and the folder tree from the provider', async () => {
    await renderExplorer(FOLDER_A)
    expect(await screen.findByRole('grid', { name: 'Files' })).toBeInTheDocument()
    expect(screen.getByRole('tree', { name: 'Folders' })).toBeInTheDocument()
  })
})

describe('FileExplorer links', () => {
  const pathHref = (path: string) => `/files/${path}`

  /** Renders with `pathHref` under a router link that records what it routes,
   *  the way a host's does: a plain click routes, any other is the browser's. */
  async function renderLinked(selectedPath: string, { onPathChange = vi.fn() } = {}) {
    const routed: string[] = []
    const goTo = vi.fn()
    const RouterLink: UILinkComponent = ({ href, onClick, ...props }) => (
      <a
        {...props}
        href={href}
        onClick={(e) => {
          onClick?.(e)
          if (!e.defaultPrevented && isPlainClick(e)) {
            e.preventDefault()
            routed.push(href)
          }
        }}
      />
    )
    render(
      <UIProvider slots={{ link: RouterLink }} navigation={{ goTo }}>
        <FileExplorerProvider>
          <FileExplorer
            getProviderAndClient={scriptedStorage().getProviderAndClient}
            storages={[storage]}
            selectedPath={selectedPath}
            pathHref={pathHref}
            onPathChange={onPathChange}
          />
        </FileExplorerProvider>
      </UIProvider>,
    )
    await act(async () => {})
    return { routed, goTo, onPathChange }
  }

  it('makes file and folder rows, tree rows and the trail links to their paths', async () => {
    await renderLinked(FOLDER_A)
    await screen.findByLabelText('Select one.txt')

    expect(within(grid()).getByRole('link', { name: 'one.txt' })).toHaveAttribute(
      'href',
      `/files/${FOLDER_A}/one.txt`,
    )
    expect(within(grid()).getByRole('link', { name: 'sub' })).toHaveAttribute(
      'href',
      `/files/${FOLDER_A}/sub/`,
    )
    const b = await findTreeItem('b')
    expect(b.tagName).toBe('A')
    expect(b).toHaveAttribute('href', `/files/${FOLDER_B}/`)
    const trail = screen.getByRole('navigation', { name: 'Location' })
    expect(within(trail).getByRole('link', { name: 'bucket' })).toHaveAttribute(
      'href',
      `/files/${ROOT}/`,
    )
  })

  it('routes a plain click through the link alone, and leaves a modified one to the browser', async () => {
    const { routed, onPathChange } = await renderLinked(FOLDER_A)
    const row = await within(grid()).findByRole('link', { name: 'sub' })

    fireEvent.click(row)
    expect(routed).toEqual([`/files/${FOLDER_A}/sub/`])

    fireEvent.click(row, { metaKey: true })
    fireEvent.click(await findTreeItem('b'), { ctrlKey: true })
    expect(routed).toHaveLength(1)
    expect(onPathChange).not.toHaveBeenCalled()
  })

  it('opens a row on a click off its link, in a new tab on a modified or middle one, but not on one that ends selecting its text', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { routed, onPathChange } = await renderLinked(FOLDER_A)
    const link = await within(grid()).findByRole('link', { name: 'sub' })
    const size = link.closest('tr')?.querySelectorAll('td')[1] as HTMLElement

    selectText(size)
    fireEvent.click(size)
    expect(onPathChange).not.toHaveBeenCalled()
    clearSelection()

    fireEvent.click(size, { metaKey: true })
    fireEvent(size, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))
    expect(open.mock.calls).toEqual(
      Array(2).fill([`/files/${FOLDER_A}/sub/`, '_blank', 'noopener']),
    )
    expect(onPathChange).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.click(size)
    })
    expect(onPathChange).toHaveBeenCalledOnce()
    expect(routed).toEqual([])
    open.mockRestore()
  })

  it('moves from the keyboard through pathHref when the host passes no onPathChange', async () => {
    const goTo = vi.fn()
    render(
      <UIProvider navigation={{ goTo }}>
        <FileExplorerProvider>
          <FileExplorer
            getProviderAndClient={scriptedStorage().getProviderAndClient}
            storages={[storage]}
            selectedPath={FOLDER_A}
            pathHref={pathHref}
          />
        </FileExplorerProvider>
      </UIProvider>,
    )
    await act(async () => {})
    await screen.findByLabelText('Select one.txt')

    fireEvent.keyDown(await findTreeItem('a'), { key: 'ArrowDown' })
    expect(goTo).toHaveBeenCalledWith(expect.stringMatching(/^\/files\//))
  })

  it("makes the row menu's Open folder a link and offers to copy it", async () => {
    await renderLinked(FOLDER_A)
    fireEvent.contextMenu(await findTreeItem('b'))

    expect(await screen.findByRole('menuitem', { name: 'Open folder' })).toHaveAttribute(
      'href',
      `/files/${FOLDER_B}/`,
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }))
    expect(await screen.findByRole('menuitem', { name: 'Copy link' })).toBeInTheDocument()
  })

  it('keeps rows, tree rows and the trail free of links without pathHref', async () => {
    await renderExplorer(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect((await findTreeItem('b')).tagName).toBe('DIV')
  })
})

describe('narrow explorer', () => {
  beforeEach(() => {
    responsive.width = 390
  })
  afterEach(() => {
    responsive.width = null
  })

  it('keeps the file list visible and opens folders in a dismissible drawer', async () => {
    await renderExplorer(FOLDER_A)
    await screen.findByLabelText('Select one.txt')
    expect(screen.queryByRole('tree')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Folders' }))
    const drawer = await screen.findByRole('dialog', { name: 'Folders' })
    expect(within(drawer).getByRole('tree')).toBeInTheDocument()
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('closes the folder drawer when navigation changes the selected path', async () => {
    const view = await renderExplorer(FOLDER_A)
    fireEvent.click(screen.getByRole('button', { name: 'Folders' }))
    await screen.findByRole('dialog', { name: 'Folders' })
    await view.navigate(FOLDER_B)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByLabelText('Select three.txt')).toBeInTheDocument()
  })

  it('keeps an embedded tree visible without adding a folder drawer', async () => {
    render(
      <FileExplorerProvider>
        <FileExplorer
          treeOnly
          storages={[storage]}
          getProviderAndClient={scriptedStorage().getProviderAndClient}
          selectedPath={ROOT}
          onPathChange={() => {}}
        />
      </FileExplorerProvider>,
    )
    expect(screen.getByRole('tree')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Folders' })).not.toBeInTheDocument()
  })
})

it("stops its own preview downloads as it unmounts, and not an open dialog's", async () => {
  const pending = () => new Promise<never>(() => {})
  const { unmount } = await renderExplorer('')
  const own = loadPreviewContent('bucket/a.txt', pending)
  const dialogs = loadPreviewContent(`${dialogPreviewRoot('one')}a.txt`, pending)
  unmount()
  expect(own.controller.signal.aborted).toBe(true)
  expect(dialogs.controller.signal.aborted).toBe(false)
})
