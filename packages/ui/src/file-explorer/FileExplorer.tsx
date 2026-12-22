import { Menu } from '@base-ui/react/menu'
import { DateTime } from 'luxon'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { Button } from '../components/Button'
import { buttonClasses } from '../components/buttonClasses'
import { Callout } from '../components/Callout'
import { ConfirmModal } from '../components/ConfirmModal'
import { useContextMenu } from '../components/ContextMenu'
import { CopyButton, CopyCodeBlock } from '../components/CopyButton'
import { CreateModal } from '../components/CreateModal'
import { Drawer } from '../components/Drawer'
import { InfoTip } from '../components/InfoTip'
import { keyedByContent } from '../components/keys'
import { Loader } from '../components/Loader'
import { MenuGroupLabel, MenuItem, MenuPopup, MenuSeparator } from '../components/Menu'
import { ActionRow, type MenuEntry } from '../components/MenuEntries'
import {
  useLocale,
  useNavigation,
  usePersistedState,
  useSlots,
  useStrings,
} from '../components/Provider'
import { RefreshButton } from '../components/RefreshButton'
import { RelativeTime } from '../components/relativeTime'
import { SegmentedControl } from '../components/SegmentedControl'
import { StatusBadge } from '../components/StatusBadge'
import { useSplitter } from '../components/splitter'
import { Table } from '../components/Table'
import { Tabs } from '../components/Tabs'
import { toast } from '../components/Toast'
import { Tooltip } from '../components/Tooltip'
import { useCopy } from '../components/useCopy'
import { useWidth } from '../components/useWidth'
import { cx } from '../cx'
import { formatBytes, formatDateTime } from '../format'
import {
  AccessIcon,
  ChevronDownIcon,
  CollapseIcon,
  DownloadIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  FolderTreeIcon,
  LinkIcon,
  PreviewIcon,
  RenameIcon,
  ShareIcon,
  TrashIcon,
  UploadIcon,
} from '../icons'
import {
  assembleRowMenu,
  ListActionsHeader,
  ListSkeleton,
  listTableFixedProps,
  listTableProps,
  type RowAction,
  useCopySubmenu,
} from '../list/index'
import { safeUrl } from '../safeUrl'
import { type Failure, FailureLine, FailureText, ShownError, useErrorText } from './errorText'
import { useFileExplorer } from './FileExplorerContext'
import { FilePreview } from './FilePreview'
import { FilePreviewInline } from './FilePreview/Inline'
import { clearPreviewCache, isExplorerPreview } from './FilePreview/previewCache'
import { canPreview, PREVIEW_URL_EXPIRES_IN } from './FilePreview/previewType'
import { UserRow } from './FileRow'
import { FileTable } from './FileTable'
import { FileTableHeaders } from './FileTableHeaders'
import {
  DragDropZone,
  GROUP_BY_STORAGE_KEY,
  getNodeIcon,
  NoDataAvailablePreview,
  NoFileSelectedPreview,
  NotFoundPreview,
  renderUploadNodes,
  ShareFileButton,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_STORAGE_KEY,
} from './helpers'
import { CorsError } from './lib/errors'
import type { IFileExplorerClient, IFileExplorerProvider } from './lib/fileExplorer'
import {
  advanceListing,
  beginLoadingMore,
  canAutoLoadMore,
  clearListingError,
  clearListingsUnder,
  hasMore,
  incompletePaths,
  isListed,
  isLoadingMore,
  loadMoreError,
  loadMoreErrorDetail,
  nextHydrationStep,
  recordListingError,
  replaceListing,
  retainListings,
  type TListings,
} from './lib/paging'
import type { ExplorerObject, TreeNode, TStorage, TStorageGroup, UploadNode } from './lib/types'
import {
  calculateUploadNodesTotalSize,
  createTreeBuilder,
  ensureTrailingSlash,
  exceededTransferLimit,
  filterTree,
  getDirectoryNameError,
  getDirectoryObjectPath,
  getNodeChildren,
  getObjectKeyFromNode,
  getParentPath,
  getStorageRoots,
  getUploadNodesFromDataTransferItems,
  getUriScheme,
  pruneNodesInsideSelectedDirectories,
  removeLeadingAndTrailingSlashes,
} from './lib/utils'
import { useFileExplorerStrings } from './strings'
import { TreeView } from './TreeView'

// The URI stays selectable text; its own button copies it whole.
function UriCard({ value }: { value: string }) {
  const t = useFileExplorerStrings()
  const scheme = getUriScheme(value)
  return (
    <div className="flex items-stretch overflow-hidden rounded-lg border theme-border bg-(--theme-input-bg)">
      {scheme && (
        <span className="shrink-0 inline-flex items-center px-3 bg-(--theme-muted-panel-bg) border-r theme-border font-mono text-[11px] font-semibold uppercase tracking-widest theme-muted-text">
          {scheme}
        </span>
      )}
      <span className="flex-1 min-w-0 inline-flex items-center px-3 py-2 font-mono text-[12.5px] leading-snug break-all text-(--theme-focus)">
        {value}
      </span>
      <span className="shrink-0 inline-flex items-center border-l theme-border px-1.5">
        <CopyButton text={value} aria-label={t.preview.copyUri} />
      </span>
    </div>
  )
}

/** How the explorer moves between folders and files. */
type ExplorerNavigation =
  | {
      /** The URL of a path, for a host that keeps the path in its URL. Rows, the
       * tree, the trail and each row menu's "Open folder" are then links through
       * the host's router (`useLink`), so a path opens in a new tab, shows its
       * URL and can be copied, and back and forward move between paths. */
      pathHref: (path: string) => string
      /** Moves to a path without a link: from the keyboard, a delete, an upload.
       * Absent, the explorer goes to `pathHref(path)` through the provider's
       * `navigation.goTo`. */
      onPathChange?: ((path: string) => void) | undefined
    }
  | {
      pathHref?: undefined
      onPathChange: (path: string) => void
    }

type IFileExplorerProps = ExplorerNavigation & {
  storages: TStorage[]
  /** Resolves the storage's injected provider pair; the host owns caching. */
  getProviderAndClient: (storage: TStorage) => Promise<{
    provider: IFileExplorerProvider | null
    client: IFileExplorerClient | null
  }>
  onRefresh?: () => void
  /** Handles activating a file instead of previewing it. Lets a host embed the
   * explorer as a file picker (the notebook editor opens .ipynb this way);
   * return false to fall through to the built-in preview. */
  onOpenFile?: ((node: TreeNode, storage: TStorage | undefined) => boolean) | undefined
  showUserHierarchy?: boolean
  storageGroups?: readonly TStorageGroup[] | undefined
  viewer?: string | undefined
  groups?: { name: string; id?: string | undefined }[] | undefined
  groupsLoading?: boolean
  selectedPath: string
  /** Renders only the tree, for a host that embeds it as a navigator and owns
   * the pane beside it (the notebooks page puts its editor there). The host
   * also owns the width, so the tree fills its container instead of carrying
   * its own resize handle. */
  treeOnly?: boolean
  /** Narrows the tree to the folders and files `keep` accepts, and to each
   *  folder on the way to one it does; the pane beside the tree is not narrowed.
   *  Only listed folders are searched, so an unexpanded folder shows by its own
   *  name alone, and the roots always stay. */
  filter?:
    | {
        keep: (node: TreeNode) => boolean
        /** A row's name with what it matched marked; the name itself when left out. */
        mark?: ((name: string) => ReactNode) | undefined
        /** Said under the roots once the listed folders hold nothing `keep` accepts. */
        empty?: ReactNode | undefined
      }
    | undefined
  /** Changes when the host has written into the selected folder outside the
   * explorer's own upload flow, so the folder is re-listed and shows the file. */
  refreshKey?: unknown
  /** Seeds the expanded folders on mount, so a host can restore the tree's open
   * state across reloads. Read once; the explorer owns the set from then on. */
  initialExpandedPaths?: readonly string[]
  /** Fires whenever the expanded folders change, for the host to persist. */
  onExpandedPathsChange?: (paths: string[]) => void
  /** URIs that name an object, shown on its details and offered under Copy;
   * the first is what Copy URI copies. None hides them. */
  objectUris?: ((storage: TStorage, key: string) => string[]) | undefined
  /** A shell command that downloads files, offered beside the browser download under
   * `label`, which names it as the other way: "Or use the CLI". An empty command hides
   * it for that selection. */
  downloadCommand?: { label: string; build: (objects: ExplorerObject[]) => string } | undefined
  /** Host actions for a row's menu, placed after the built-in ones and before Copy. */
  extraRowActions?: ((node: TreeNode, storage: TStorage | undefined) => RowAction[]) | undefined
  /** Host content for the selected folder's header, before its badges. */
  headerAccessory?: ((node: TreeNode, storage: TStorage | undefined) => ReactNode) | undefined
  /** A crumb's label in the selected folder's trail; undefined keeps its name. */
  crumbLabel?: ((node: TreeNode, storage: TStorage | undefined) => string | undefined) | undefined
}

/** `href` resolved against the page, as the browser's "Copy link" gives it. */
function absoluteUrl(href: string | undefined): string | undefined {
  const url = safeUrl(href)
  if (!url || typeof window === 'undefined') {
    return url
  }
  return new URL(url, window.location.href).href
}

const MAX_UPLOAD_SIZE = 80 * 1024 * 1024 * 1024 // 80 GB

function isUploadSizeExceeded(size: number): boolean {
  return size > MAX_UPLOAD_SIZE
}

function isStorageDirectory(
  node: TreeNode | null,
): node is TreeNode & { storageId: string; type: 'directory' } {
  return node?.type === 'directory' && !!node.storageId
}

function isWithinRoots(roots: [string, string][]) {
  return (path: string) => roots.some(([, root]) => path.startsWith(root))
}

/** Directory paths from the storage root down to `path`. */
function getAncestorDirPaths(path: string): string[] {
  const isDir = path.endsWith('/')
  const normalized = isDir ? path.slice(0, -1) : path
  const segments = normalized.split('/').filter(Boolean)
  const dirSegmentCount = isDir ? segments.length : segments.length - 1
  const ancestors: string[] = []
  for (let i = 1; i <= dirSegmentCount; i++) {
    ancestors.push(`${segments.slice(0, i).join('/')}/`)
  }
  return ancestors
}

/** The tree's width is the host's when the tree is embedded on its own, and this
 * component's when it is showing the details pane beside it. */
function TreeFrame({
  treeOnly,
  sidebarWidth,
  onWidthChange,
  children,
}: {
  treeOnly: boolean
  sidebarWidth: number
  onWidthChange: (width: number) => void
  children: ReactNode
}) {
  const splitter = useSplitter({
    width: sidebarWidth,
    onWidthChange,
    min: 200,
    max: 800,
    side: 'right',
    defaultWidth: SIDEBAR_WIDTH_DEFAULT,
  })
  if (treeOnly) {
    return <div className="h-full w-full min-w-0">{children}</div>
  }
  return (
    <div className="relative h-full shrink-0" style={{ width: splitter.width }}>
      {children}
      <div {...splitter.separatorProps} />
    </div>
  )
}

// This won't have references because it's lazily loaded
export default function FileExplorer({
  storages,
  onRefresh,
  refreshKey,
  onOpenFile,
  showUserHierarchy = false,
  storageGroups,
  viewer,
  groups = [],
  groupsLoading = false,
  selectedPath,
  onPathChange,
  pathHref,
  getProviderAndClient,
  treeOnly = false,
  filter,
  initialExpandedPaths,
  onExpandedPathsChange,
  objectUris,
  downloadCommand,
  extraRowActions,
  headerAccessory,
  crumbLabel,
}: IFileExplorerProps) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const frameWidth = useWidth(frame)
  const narrow = !treeOnly && frameWidth !== null && frameWidth < 640
  const [foldersPath, setFoldersPath] = useState<string | null>(null)
  useEffect(() => {
    if (!narrow || foldersPath !== selectedPath) {
      setFoldersPath(null)
    }
  }, [selectedPath, narrow, foldersPath])
  const copySubmenu = useCopySubmenu()
  const t = useFileExplorerStrings()
  const { common } = useStrings()
  const locale = useLocale()
  const { copy } = useCopy()
  const slots = useSlots()
  const { goTo } = useNavigation()

  const fileExplorerContext = useFileExplorer()
  const errorText = useErrorText()

  // A path with a record was tried; `isListed` says whether a page landed.
  const [listings, setListings] = useState<TListings>(() => new Map())
  // Claimed synchronously, so the hydration walk and the sentinels can tell
  // "in flight" from "already tried and failed". Holds the newest request per
  // path, which is the only one allowed to write the path's record.
  const fetchesInFlightRef = useRef(new Map<string, object>())
  // Held stable while the contents hold: treeMap depends on this, and flipping
  // loadingMore leaves the cursor set identical.
  const incompleteDirsRef = useRef<Set<string>>(new Set())
  const incompleteDirs = useMemo(() => {
    const next = incompletePaths(listings)
    const previous = incompleteDirsRef.current
    if (previous.size === next.size && [...next].every((p) => previous.has(p))) {
      return previous
    }
    incompleteDirsRef.current = next
    return next
  }, [listings])

  const [storedGroupBy, setGroupBy] = usePersistedState(GROUP_BY_STORAGE_KEY, 'user')
  const groupBy = storedGroupBy === 'type' ? 'type' : 'user'
  const canGroupByType = showUserHierarchy && !!storageGroups?.length
  const typeGroups = canGroupByType && groupBy === 'type' ? storageGroups : undefined
  const [buildTree] = useState(createTreeBuilder)
  const { treeMap, parentToChildrenMap, rootNodes } = useMemo(
    () =>
      buildTree(storages, {
        listings,
        forceUserHierarchy: showUserHierarchy,
        storageGroups: typeGroups,
        viewer,
        unsortedParents: incompleteDirs,
      }),
    [buildTree, storages, listings, showUserHierarchy, typeGroups, viewer, incompleteDirs],
  )
  // The tree alone narrows; the explorer's own reads of the map, such as the pane's, see every row.
  const keep = filter?.keep
  const shown = useMemo(
    () => (keep ? filterTree(parentToChildrenMap, keep) : null),
    [parentToChildrenMap, keep],
  )

  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(new Set())
  // Effects claim the first listings; before that commit, nothing is known to be still coming.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  // The filter leaves nothing below the roots and no listing is on its way.
  const nothingLeft =
    mounted &&
    !!filter &&
    shown !== null &&
    Object.keys(shown).length === 0 &&
    loadingPaths.size === 0

  // The router may strip trailing slashes on directory paths; tree keys
  // carry them for dirs. Prefer the dir form when both the raw value and
  // a directory counterpart exist, so selection stays consistent.
  const normalizedSelectedPath = useMemo(() => {
    if (!selectedPath) {
      return ''
    }
    if (selectedPath.endsWith('/')) {
      return selectedPath
    }
    if (treeMap[selectedPath]) {
      return selectedPath
    }
    return `${selectedPath}/`
  }, [selectedPath, treeMap])
  const setSelectedPath = (path: string) =>
    onPathChange ? onPathChange(path) : pathHref && goTo(pathHref(path))
  const linkedGroupBy = !canGroupByType
    ? undefined
    : storageGroups?.some((group) => normalizedSelectedPath.startsWith(`${group.id}/`))
      ? 'type'
      : storages.some((storage) => ensureTrailingSlash(storage.user) === normalizedSelectedPath)
        ? 'user'
        : undefined
  const adoptGroupBy = useEffectEvent((next: 'user' | 'type') => {
    if (next !== groupBy) {
      setGroupBy(next)
    }
  })
  useEffect(() => {
    if (linkedGroupBy) {
      adoptGroupBy(linkedGroupBy)
    }
  }, [linkedGroupBy])

  // A Set, not an array: membership is tested once per tree row, so an array scan
  // made expansion O(rows x expanded).
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(
    () => new Set(['', ...(initialExpandedPaths ?? [])]),
  )
  const onExpandedPathsChangeRef = useRef(onExpandedPathsChange)
  onExpandedPathsChangeRef.current = onExpandedPathsChange
  useEffect(() => {
    onExpandedPathsChangeRef.current?.([...expandedPaths])
  }, [expandedPaths])
  const selectedNode = useMemo<TreeNode | null>(
    () => (normalizedSelectedPath ? (treeMap[normalizedSelectedPath] ?? null) : null),
    [normalizedSelectedPath, treeMap],
  )
  const seenRefreshKey = useRef(refreshKey)
  useEffect(() => {
    if (refreshKey === seenRefreshKey.current) {
      return
    }
    seenRefreshKey.current = refreshKey
    if (selectedNode?.type === 'directory' && selectedNode.storageId) {
      void fetchNodeChildren(selectedNode, { replace: true })
    }
  }, [refreshKey, selectedNode])
  const [checkedItems, setCheckedItems] = useState<Set<string>>(new Set())
  const [detailTab, setDetailTab] = useState<'details' | 'preview'>('details')
  // The path is a prop the router owns, so back and forward, and a row's link,
  // move it with none of the handlers here running. Compared against the raw
  // prop, not the normalized one, which also recomputes when the tree fills in.
  const [checkedItemsPath, setCheckedItemsPath] = useState(selectedPath)
  if (checkedItemsPath !== selectedPath) {
    setCheckedItemsPath(selectedPath)
    setCheckedItems(new Set())
    setDetailTab('details')
  }
  const selectedNodeChildren = useMemo(
    () => (selectedNode ? getNodeChildren(parentToChildrenMap, selectedNode.path) : []),
    [parentToChildrenMap, selectedNode],
  )
  const findStorage = (storageId: string | undefined) => storages.find((s) => s.id === storageId)
  const storageCanWrite = (storageId?: string) => findStorage(storageId)?.canWrite === true
  const storageCanUpload = (storageId?: string) => findStorage(storageId)?.canUpload !== false
  const storageCanDelete = (storage: TStorage | undefined) =>
    (storage?.canDelete ?? storage?.canWrite) === true
  const selectedStorage = findStorage(selectedNode?.storageId)
  const selectedNodeCanWrite = selectedStorage?.canWrite === true
  const selectedNodeCanUpload = selectedStorage?.canUpload !== false
  const selectedNodeCanDelete = storageCanDelete(selectedStorage)
  const selectedNodeCanShare = selectedStorage?.canShare !== false
  const selectedNodeCanManageAccess = selectedStorage?.canManageAccess !== false
  const [accessDrawerOpen, setAccessDrawerOpen] = useState(false)
  const [connectionIssuesMessage, updateConnectionIssuesMessage] = useState<
    Map<string, Failure | null>
  >(new Map())
  const [hasCorsIssue, setHasCorsIssue] = useState<Map<string, boolean>>(new Map())

  const [previewNode, setPreviewNode] = useState<TreeNode | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)

  const storageRoots = useMemo(() => {
    const roots = new Map<string, string>()
    for (const root of getStorageRoots(parentToChildrenMap, rootNodes)) {
      if (root.storageId) {
        roots.set(root.storageId, root.path)
      }
    }
    return roots
  }, [rootNodes, parentToChildrenMap])
  const storageRootPaths = useMemo(
    () => new Map(storages.map((storage) => [storage.id, storage.rootPath])),
    [storages],
  )
  const seenStorageRootsRef = useRef(storageRoots)
  const seenRootPathsRef = useRef(storageRootPaths)
  const dropStorageListings = (roots: [string, string][]) => {
    const isUnder = (path: string) =>
      roots.some(([, root]) => path !== root && path.startsWith(root))
    const isWithin = isWithinRoots(roots)
    for (const path of [...fetchesInFlightRef.current.keys()]) {
      if (isWithin(path)) {
        fetchesInFlightRef.current.delete(path)
      }
    }
    setListings((prev) => roots.reduce((next, [, root]) => clearListingsUnder(next, root), prev))
    setLoadingPaths((prev) => new Set([...prev].filter((path) => !isWithin(path))))
    setExpandedPaths((prev) => new Set([...prev].filter((path) => !isUnder(path))))
    setCheckedItems((prev) => new Set([...prev].filter((path) => !isWithin(path))))
    const withoutDropped = <T,>(prev: Map<string, T>) => {
      const next = new Map(prev)
      for (const [id] of roots) {
        next.delete(id)
      }
      return next
    }
    updateConnectionIssuesMessage(withoutDropped)
    setHasCorsIssue(withoutDropped)
  }
  const forgetStorages = useEffectEvent((removed: [string, string][]) => {
    dropStorageListings(removed)
    const selectedRoot = removed.find(([, root]) => normalizedSelectedPath.startsWith(root))?.[1]
    if (selectedRoot) {
      const parent = getParentPath(selectedRoot)
      setSelectedPath(treeMap[parent] ? parent : '')
    }
  })
  const rerootStorages = useEffectEvent((rerooted: [string, string][]) => {
    dropStorageListings(rerooted)
    clearPreviewCache(isWithinRoots(rerooted))
    if (previewNode && rerooted.some(([id]) => id === previewNode.storageId)) {
      setPreviewOpen(false)
      setPreviewNode(null)
    }
    const selectedRoot = rerooted.find(([, root]) => normalizedSelectedPath.startsWith(root))?.[1]
    if (selectedRoot && selectedRoot !== normalizedSelectedPath) {
      setSelectedPath(selectedRoot)
    }
  })
  useEffect(() => {
    const seenRootPaths = seenRootPathsRef.current
    const removed = [...seenStorageRootsRef.current].filter(([id]) => !storageRoots.has(id))
    const rerooted = [...storageRoots].filter(
      ([id]) => seenRootPaths.has(id) && seenRootPaths.get(id) !== storageRootPaths.get(id),
    )
    seenStorageRootsRef.current = storageRoots
    seenRootPathsRef.current = storageRootPaths
    if (removed.length > 0) {
      forgetStorages(removed)
    }
    if (rerooted.length > 0) {
      rerootStorages(rerooted)
    }
  }, [storageRoots, storageRootPaths])

  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [createFolderTarget, setCreateFolderTarget] = useState<TreeNode | null>(null)
  const [renameTarget, setRenameTarget] = useState<TreeNode | null>(null)
  const [pendingUpload, setPendingUpload] = useState<{
    targetPath: string
    uploadNodes: UploadNode[]
    totalSize: number
    skipped: UploadNode[]
    transferLimit?: number | undefined
  } | null>(null)
  const [waitForUpload, setWaitForUpload] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)

  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<TreeNode[] | null>(null)
  // The table row a single delete came from. The re-list after it draws the table again, so
  // focus moves on to the grid rather than to the page.
  const [pendingDeleteRow, setPendingDeleteRow] = useState<Element | null>(null)

  useEffect(() => () => clearPreviewCache(isExplorerPreview), [])
  const { openMenu, contextMenu } = useContextMenu()

  const [sidebarWidth, setSidebarWidth] = usePersistedState(
    SIDEBAR_WIDTH_STORAGE_KEY,
    SIDEBAR_WIDTH_DEFAULT,
  )

  const handleToggleExpand = useCallback((path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      if (!next.delete(path)) {
        next.add(path)
      }
      return next
    })
  }, [])

  const collapseAll = useCallback(() => {
    setExpandedPaths(new Set(['']))
  }, [])

  const getStorageProviderAndClient = async (storageId: string | undefined) => {
    const storage = findStorage(storageId)
    if (!storage) {
      toast.error(t.messages.storageUnavailable)
      return null
    }
    const { provider, client } = await getProviderAndClient(storage).catch(() => ({
      provider: null,
      client: null,
    }))
    if (!provider || !client) {
      const message = t.messages.connectFailed
      updateConnectionIssuesMessage((prev) => new Map(prev).set(storage.id, { reason: message }))
      return null
    }

    updateConnectionIssuesMessage((prev) => {
      const next = new Map(prev)
      next.delete(storage.id)
      return next
    })
    return { storage, provider, client }
  }

  // useEffectEvent: a fresh identity every render would loop the effects calling it.
  const fetchNodeChildren = useEffectEvent(
    async (
      node: TreeNode,
      options?: {
        replace?: boolean
        silent?: boolean | undefined
        more?: boolean
      },
    ): Promise<{ corsError: boolean }> => {
      const more = options?.more ?? false
      // `silent` cannot apply to a load-more: it skips the bookkeeping below, which
      // would leave the sentinel spinning on a page that already landed.
      const silent = !more && (options?.silent ?? false)
      const nodeStorageId = node.storageId ?? ''

      // A ref, not state: state lags a render, so two observer fires in one tick would
      // append the same page. A refresh is the user asking again, so it is not dropped.
      if (!options?.replace && fetchesInFlightRef.current.has(node.path)) {
        return { corsError: false }
      }
      // A silent probe writes nothing, so it never takes the path over from a
      // request that does.
      const request = silent ? undefined : {}
      if (request) {
        fetchesInFlightRef.current.set(node.path, request)
      }
      const owns = () =>
        request !== undefined && fetchesInFlightRef.current.get(node.path) === request

      if (more) {
        setListings((prev) => beginLoadingMore(prev, node.path))
      } else if (request) {
        setLoadingPaths((prev) => new Set(prev).add(node.path))
      }

      const cursor = more ? listings.get(node.path)?.cursor : undefined

      try {
        const factory = await getStorageProviderAndClient(node.storageId)
        if (!factory) {
          // Thrown, not returned: loadingMore is already set and only the catch below
          // clears it, so returning wedged the folder on a spinning sentinel.
          throw new ShownError(t.messages.connectFailed)
        }
        const { storage, provider, client } = factory

        if (provider.listDirectoryInput && provider.convertDataToStorageObjects) {
          const dir_path = node.root ? '' : (node.relativePath ?? '')
          const input = provider.listDirectoryInput(storage, dir_path, cursor ? { cursor } : {})
          const objects = await client.listDirectory(input)
          const entries = provider.convertDataToStorageObjects(objects)
          const nextCursor = provider.nextPageCursor?.(objects)

          if (owns()) {
            const page = { entries, cursor: nextCursor }
            setListings((prev) =>
              options?.replace
                ? replaceListing(prev, node.path, page)
                : advanceListing(prev, node.path, page),
            )
          }
        }
        if (owns()) {
          setHasCorsIssue((prev) => {
            if (!prev.has(nodeStorageId)) {
              return prev
            }
            const next = new Map(prev)
            next.delete(nodeStorageId)
            return next
          })
        }
        return { corsError: false }
      } catch (error) {
        const isCorsError = error instanceof CorsError
        const failure = errorText(error)
        const reason = failure.reason ?? t.messages.cloudErrors.other
        // Every owned failure, not just a page: the storage-level banner only
        // renders on an empty folder, and this is what re-runs the hydration walk.
        // A failed re-list drops the old rows so the banner has that empty folder.
        if (owns()) {
          setListings((prev) =>
            recordListingError(
              options?.replace ? clearListingsUnder(prev, node.path) : prev,
              node.path,
              reason,
              failure.detail,
            ),
          )
          updateConnectionIssuesMessage((prev) =>
            new Map(prev).set(nodeStorageId, {
              reason: t.messages.loadFailed(node.displayName || node.name, reason),
              detail: failure.detail,
            }),
          )
          if (isCorsError) {
            setHasCorsIssue((prev) => new Map(prev).set(nodeStorageId, true))
          }
        }
        return { corsError: isCorsError }
      } finally {
        if (owns()) {
          fetchesInFlightRef.current.delete(node.path)
          if (!more) {
            setLoadingPaths((prev) => {
              const next = new Set(prev)
              next.delete(node.path)
              return next
            })
          }
        }
      }
    },
  )

  const handleSelectTreeItem = async (path: string, node: TreeNode) => {
    if (normalizedSelectedPath !== path) {
      setCheckedItems(new Set())
      setDetailTab('details')
    }
    setSelectedPath(path)
    if (node.type === 'directory' && node.storageId && !isListed(listings, path)) {
      await fetchNodeChildren(node)
    }
  }

  const selectedGroupPath = getAncestorDirPaths(normalizedSelectedPath)
    .map((path) => treeMap[path]?.groupPath)
    .find(Boolean)
  useEffect(() => {
    if (!normalizedSelectedPath) {
      return
    }
    const ancestors = getAncestorDirPaths(normalizedSelectedPath)
    if (selectedGroupPath) {
      ancestors.unshift(selectedGroupPath)
    }
    if (ancestors.length === 0) {
      return
    }
    setExpandedPaths((prev) => {
      if (ancestors.every((p) => prev.has(p))) {
        return prev
      }
      const next = new Set(prev)
      for (const p of ancestors) {
        next.add(p)
      }
      return next
    })
  }, [normalizedSelectedPath, selectedGroupPath])

  // One request per run, each settling into an update that re-triggers this effect
  // until the chain resolves or reports itself stuck. useLayoutEffect so
  // setLoadingPaths commits before paint, or a deep-linked directory flashes "No
  // files". Keyed by target, so selecting anything else reads as un-stuck without
  // a reset effect.
  const [stuck, setStuck] = useState<{
    target: string
    deepest: string
  } | null>(null)
  const hydrationStuck = stuck?.target === normalizedSelectedPath
  const hydrationPagesRef = useRef({ path: '', pages: 0 })
  useLayoutEffect(() => {
    if (!normalizedSelectedPath) {
      return
    }
    if (hydrationPagesRef.current.path !== normalizedSelectedPath) {
      hydrationPagesRef.current = { path: normalizedSelectedPath, pages: 0 }
    }
    const step = nextHydrationStep({
      targetResolved: !!treeMap[normalizedSelectedPath],
      ancestors: getAncestorDirPaths(normalizedSelectedPath),
      isListableDir: (path: string) => {
        const node = treeMap[path]
        return !!node && node.type === 'directory' && !!node.storageId
      },
      listings,
      inFlight: fetchesInFlightRef.current,
      pagesPulled: hydrationPagesRef.current.pages,
    })
    if (step.kind === 'stuck') {
      setStuck({ target: normalizedSelectedPath, deepest: step.path })
      return
    }
    if (step.kind === 'done') {
      return
    }
    const node = treeMap[step.path]
    if (!node) {
      return
    }
    if (step.kind === 'fetch') {
      fetchNodeChildren(node)
      return
    }
    hydrationPagesRef.current.pages += 1
    fetchNodeChildren(node, { more: true })
  }, [normalizedSelectedPath, treeMap, listings])

  // ArrowRight and a spring-loaded drag only flip expandedPaths, unlike selecting a
  // folder, so expanding has to guarantee a listing on its own.
  useEffect(() => {
    for (const path of expandedPaths) {
      const node = treeMap[path]
      if (
        node?.type === 'directory' &&
        node.storageId &&
        !listings.has(path) &&
        !fetchesInFlightRef.current.has(path)
      ) {
        fetchNodeChildren(node)
        return
      }
    }
  }, [expandedPaths, treeMap, listings])

  // Derived from the counts, never the checkbox's own `checked`: while pages remain
  // the box renders indeterminate-but-unchecked, so every click reports `checked`.
  const handleBatchCheckbox = () => {
    if (selectedNode?.type !== 'directory') {
      return
    }
    const selectAll = selectedInFolderCount < selectedNodeChildren.length
    const newCheckedItems = new Set(checkedItems)
    for (const item of selectedNodeChildren) {
      if (selectAll) {
        newCheckedItems.add(item.path)
      } else {
        newCheckedItems.delete(item.path)
      }
    }
    setCheckedItems(newCheckedItems)
  }

  const handleItemCheckbox = (node: TreeNode, isChecked: boolean) => {
    setCheckedItems((prev) => {
      const newCheckedItems = new Set(prev)
      if (isChecked) {
        newCheckedItems.add(node.path)
      } else {
        newCheckedItems.delete(node.path)
      }
      return newCheckedItems
    })
  }

  // Counted per state change, not per render: an inline .every() would walk every
  // row of the folder on each FileExplorer render.
  const selectedInFolderCount = useMemo(
    () =>
      selectedNodeChildren.reduce(
        (count, item) => (checkedItems.has(item.path) ? count + 1 : count),
        0,
      ),
    [selectedNodeChildren, checkedItems],
  )
  const folderHasMore = selectedNode ? hasMore(listings, selectedNode.path) : false
  // Never fully checked while pages are missing: the Delete and download paths read
  // this, and "everything" over page 1 of 200 deletes less than the user agreed to.
  const allItemsSelected =
    selectedNodeChildren.length > 0 &&
    selectedInFolderCount === selectedNodeChildren.length &&
    !folderHasMore
  const loadMoreProps =
    selectedNode && folderHasMore
      ? {
          loading: isLoadingMore(listings, selectedNode.path),
          error: loadMoreError(listings, selectedNode.path),
          errorDetail: loadMoreErrorDetail(listings, selectedNode.path),
          auto: canAutoLoadMore(listings, selectedNode.path),
          onLoadMore: () => {
            fetchNodeChildren(selectedNode, { more: true })
          },
        }
      : undefined

  const treePaging = {
    incompletePaths: incompleteDirs,
    isLoading: (path: string) => isLoadingMore(listings, path),
    hasFailed: (path: string) => !!loadMoreError(listings, path),
    onLoadMore: (node: TreeNode) => {
      fetchNodeChildren(node, { more: true })
    },
  }

  const onDropFiles = async (targetPath: string, files: FileList | DataTransferItemList) => {
    const targetStorageId = treeMap[targetPath]?.storageId
    if (!storageCanWrite(targetStorageId)) {
      toast.error(t.messages.noWriteAccess)
      return
    }
    if (!storageCanUpload(targetStorageId)) {
      toast.error(t.messages.uploadsUnsupported)
      return
    }

    let uploadNodes: UploadNode[] = []

    if (waitForUpload) {
      toast.warning(t.messages.waitForCurrentUpload)
      return
    }

    setWaitForUpload(true)

    const isDirectoryUploadSupported =
      files instanceof DataTransferItemList &&
      files.length &&
      files[0] &&
      typeof (files[0] as DataTransferItem).webkitGetAsEntry === 'function'

    if (isDirectoryUploadSupported) {
      const prepareData = await getUploadNodesFromDataTransferItems(files as DataTransferItemList)
      uploadNodes = prepareData.uploadNodes
    } else {
      uploadNodes = Array.from(files as FileList).map((file) => ({
        name: file.name,
        file,
        relativePath: file.name,
      }))
    }

    queueUpload(targetPath, targetStorageId, uploadNodes)
    setWaitForUpload(false)
  }

  const queueUpload = (targetPath: string, storageId: string | undefined, nodes: UploadNode[]) => {
    const transferLimit = findStorage(storageId)?.transferLimitBytes
    const fits = (node: UploadNode) =>
      transferLimit === undefined || node.file.size <= transferLimit
    const uploadNodes = nodes.filter(fits)
    setPendingUpload({
      targetPath,
      uploadNodes,
      totalSize: calculateUploadNodesTotalSize(uploadNodes),
      skipped: nodes.filter((node) => !fits(node)),
      transferLimit,
    })
    setUploadModalOpen(true)
  }

  // The checked items, or else the open file or folder. A storage's root is
  // where it opens, so it is never offered for download as a whole.
  const getNodesToDownload = (): TreeNode[] => {
    const nodes =
      checkedItems.size > 0
        ? Array.from(checkedItems)
            .map((path) => treeMap[path])
            .filter((node): node is TreeNode => node !== undefined)
        : selectedNode
          ? [selectedNode]
          : []
    return nodes.filter((node) => !node.root)
  }

  const hasFolderSelected = (): boolean =>
    getNodesToDownload().some((node) => node.type === 'directory')

  const getFilesToDownload = (): TreeNode[] =>
    getNodesToDownload().filter((node) => node.type === 'file')

  const handleDownload = async () => {
    const filesToDownload = getFilesToDownload()
    const firstFile = filesToDownload[0]
    if (!firstFile) {
      toast.error(t.messages.noFilesForDownload)
      return
    }

    const factory = await getStorageProviderAndClient(firstFile.storageId)
    if (!factory) {
      return
    }
    const { provider, client } = factory

    if (!provider.getFileInput) {
      toast.error(t.messages.downloadUnsupported)
      return
    }

    for (const [index, node] of filesToDownload.entries()) {
      const input = provider.getFileInput(node.storageName ?? '', node, undefined, node.name)
      const [presignedUrl, error] = await client.getFile(input)

      if (error || !presignedUrl) {
        toast.error(
          <FailureText
            summary={t.messages.downloadLinkFailed}
            failure={error ? errorText(error) : {}}
          />,
        )
        continue
      }

      triggerBrowserDownload(presignedUrl, node.name)

      if (index < filesToDownload.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 150))
      }
    }
  }

  const onShareFileButtonClick = async (node: TreeNode) => {
    const factory = await getStorageProviderAndClient(node.storageId)
    if (!factory) {
      return
    }

    const { provider, client } = factory

    if (!provider.getFileInput) {
      toast.error(t.messages.sharingUnsupported)
      return
    }

    const input = provider.getFileInput(node.storageName ?? '', node)
    const [presignedUrl, error] = await client.getFile(input)

    if (error || !presignedUrl) {
      toast.error(
        <FailureText summary={t.messages.fileLinkFailed} failure={error ? errorText(error) : {}} />,
      )
      return
    }

    await copy(presignedUrl, { label: t.fileLink })
  }

  const triggerBrowserDownload = (url: string, filename: string) => {
    const href = safeUrl(url)
    if (!href) {
      return
    }
    if (new URL(href, window.location.href).origin !== window.location.origin) {
      const frame = document.createElement('iframe')
      frame.hidden = true
      frame.src = href
      document.body.appendChild(frame)
      setTimeout(() => frame.remove(), 60_000)
      return
    }
    const a = document.createElement('a')
    a.href = href
    a.download = filename
    document.body.appendChild(a)
    a.click()
    setTimeout(() => {
      document.body.removeChild(a)
    }, 300)
  }

  const getPresignedUrl = async (
    node: TreeNode,
    downloadFilename?: string,
  ): Promise<[string | null, Error | null]> => {
    const factory = await getStorageProviderAndClient(node.storageId)
    if (!factory) {
      return [null, new ShownError(t.messages.connectFailed)]
    }
    const { provider, client } = factory
    if (!provider.getFileInput) {
      return [null, new ShownError(t.messages.previewUnsupported)]
    }
    const input = provider.getFileInput(
      node.storageName ?? '',
      node,
      PREVIEW_URL_EXPIRES_IN,
      downloadFilename,
    )
    return client.getFile(input)
  }

  const previewSiblings = useMemo(
    () =>
      previewNode
        ? getNodeChildren(parentToChildrenMap, getParentPath(previewNode.path)).filter(
            (n) => n.type === 'file',
          )
        : [],
    [previewNode, parentToChildrenMap],
  )

  const openPreview = (node: TreeNode) => {
    if (node.type !== 'file') {
      return
    }
    if (onOpenFile?.(node, findStorage(node.storageId))) {
      return
    }
    setPreviewNode(node)
    setPreviewOpen(true)
  }

  const closePreview = () => {
    setPreviewOpen(false)
  }

  // With no details pane beside it, the tree is the only way to reach a file,
  // so choosing one there opens it.
  const openFromTree = (node: TreeNode) => {
    if (treeOnly && node.type === 'file') {
      openPreview(node)
    }
  }

  const openUserNode = (node: TreeNode) => {
    handleSelectTreeItem(node.path, node)
    if (!expandedPaths.has(node.path)) {
      handleToggleExpand(node.path)
    }
  }

  const getNodeUris = (node: TreeNode): string[] => {
    const storage = findStorage(node.storageId)
    if (!storage || !objectUris) {
      return []
    }
    return objectUris(storage, getObjectKeyFromNode(node))
  }

  const copyNodeUri = async (node: TreeNode) => {
    const uri = getNodeUris(node)[0]
    if (!uri) {
      toast.error(t.messages.noUri)
      return
    }
    await copy(uri, { label: t.uri })
  }

  const downloadNode = async (node: TreeNode) => {
    const [presignedUrl, error] = await getPresignedUrl(node, node.name)
    if (error || !presignedUrl) {
      toast.error(
        <FailureText
          summary={t.messages.downloadLinkFailed}
          failure={error ? errorText(error) : {}}
        />,
      )
      return
    }
    triggerBrowserDownload(presignedUrl, node.name)
  }

  const deleteNode = (node: TreeNode, row?: Element | null) => {
    if (!storageCanDelete(findStorage(node.storageId))) {
      toast.error(t.messages.noWriteAccess)
      return
    }
    setPendingDeleteRow(row ?? null)
    setPendingDelete([node])
    setDeleteModalOpen(true)
  }

  const openCreateFolder = async (node: TreeNode) => {
    if (!isStorageDirectory(node)) {
      return
    }
    if (!isListed(listings, node.path)) {
      await fetchNodeChildren(node)
    }
    setCreateFolderTarget(node)
  }

  const getCreateFolderActions = (node: TreeNode, storage?: TStorage): RowAction[] => {
    if (node.type !== 'directory' || storage?.canWrite !== true || storage.canUpload === false) {
      return []
    }
    return [
      {
        key: 'create-folder',
        label: t.createFolder.action,
        icon: <FolderIcon />,
        onClick: () => openCreateFolder(node),
      },
    ]
  }

  // Order: lead → actions → Copy → delete last.
  const buildRowMenu = (node: TreeNode, row?: Element | null): MenuEntry[] => {
    const storage = findStorage(node.storageId)
    const nodeCanDelete = storageCanDelete(storage)
    const nodeCanShare = storage?.canShare !== false
    const isFile = node.type === 'file'
    const uris = getNodeUris(node)

    const actions: RowAction[] = []
    if (isFile && canPreview(node)) {
      actions.push({
        key: 'preview',
        label: t.preview.preview,
        icon: <PreviewIcon />,
        onClick: () => openPreview(node),
      })
    }
    if (isFile) {
      const transferLimit = exceededTransferLimit(node, storage)
      actions.push({
        key: 'download',
        label: common.download,
        icon: <DownloadIcon />,
        disabled: transferLimit !== undefined,
        disabledReason:
          transferLimit === undefined
            ? undefined
            : t.messages.transferLimitExceeded(formatBytes(transferLimit)),
        onClick: () => downloadNode(node),
      })
      if (nodeCanShare) {
        actions.push({
          key: 'share',
          label: t.preview.shareFile,
          icon: <ShareIcon />,
          onClick: () => onShareFileButtonClick(node),
        })
      }
    }
    actions.push(...getCreateFolderActions(node, storage))
    if (storage?.canRename === true && !node.root) {
      actions.push({
        key: 'rename',
        label: t.rename.action,
        icon: <RenameIcon />,
        onClick: () => setRenameTarget(node),
      })
    }
    actions.push(...(extraRowActions?.(node, storage) ?? []))
    // The storage root has no tree parent to refresh after a delete, and
    // deleting the whole storage is not a file-explorer operation — omit it.
    if (nodeCanDelete && !node.root) {
      actions.push({
        key: 'delete',
        label: common.delete,
        icon: <TrashIcon />,
        destructive: true,
        onClick: () => deleteNode(node, row),
      })
    }

    const open = {
      label: isFile ? t.preview.viewDetails : t.preview.openFolder,
      icon: isFile ? <FileTextIcon /> : <FolderIcon />,
    }
    const href = pathHref?.(node.path)
    const lead: MenuEntry[] = [
      href ? { ...open, href } : { ...open, onClick: () => handleSelectTreeItem(node.path, node) },
    ]

    // The menu takes the right-click from the row's link, and with it the
    // browser's own "Copy link", so it offers that copy itself.
    const copy = copySubmenu({
      name: isFile ? node.name : undefined,
      extra: [
        {
          label: t.preview.path,
          // The root's node path would otherwise yield the storage's name. A
          // folder's key is a prefix ending in a slash; a path names it without.
          value: node.root ? undefined : getObjectKeyFromNode(node).replace(/\/$/, ''),
          icon: <FolderTreeIcon />,
        },
        { label: t.preview.link, value: absoluteUrl(href), icon: <LinkIcon /> },
        ...uris.map((value) => ({
          label: `${getUriScheme(value).toUpperCase()} URI`,
          value,
          icon: <LinkIcon />,
        })),
      ],
    })

    return assembleRowMenu({
      lead,
      actions,
      copy: copy.items.length > 0 ? copy : undefined,
    })
  }

  const openNodeContextMenu = (e: React.MouseEvent, node: TreeNode) => {
    const items = buildRowMenu(node)
    if (items.length === 0) {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    openMenu(e, items)
  }

  // Folder path from the storage root down to the current node; segments before
  // the last navigate back up the tree.
  const renderBreadcrumb = () => {
    const chain: TreeNode[] = []
    let cur: TreeNode | undefined = selectedNode ?? undefined
    const seen = new Set<string>()
    while (cur && !seen.has(cur.path)) {
      seen.add(cur.path)
      chain.unshift(cur)
      if (cur.root) {
        break
      }
      cur = treeMap[getParentPath(cur.path)]
    }
    if (chain.length === 0) {
      return null
    }
    return (
      <Breadcrumbs
        label={t.chrome.location}
        current="location"
        crumbs={chain.map((node) => ({
          label: crumbLabel?.(node, findStorage(node.storageId)) || node.displayName || node.name,
          href: pathHref?.(node.path),
        }))}
        onSelect={(_, i) => {
          const node = chain[i]
          if (node) {
            handleSelectTreeItem(node.path, node)
          }
        }}
      />
    )
  }

  const generateDownloadCommand = (): string => {
    const nodesToDownload = getNodesToDownload()
    if (!downloadCommand || nodesToDownload.length === 0) {
      return ''
    }
    const objects = nodesToDownload.flatMap((node) => {
      const storage = findStorage(node.storageId)
      return storage
        ? [{ storage, key: getObjectKeyFromNode(node), name: node.name, type: node.type }]
        : []
    })
    return downloadCommand.build(objects)
  }

  const onDeleteClick = () => {
    if (!selectedNodeCanDelete) {
      toast.error(t.messages.noWriteAccess)
      return
    }
    let nodesToDelete: TreeNode[] = []
    if (checkedItems.size > 0) {
      nodesToDelete = Array.from(checkedItems)
        .map((path) => treeMap[path])
        .filter((node): node is TreeNode => Boolean(node))
    } else if (selectedNode) {
      nodesToDelete = [selectedNode]
    }
    setPendingDeleteRow(null)
    setPendingDelete(pruneNodesInsideSelectedDirectories(nodesToDelete))
    setDeleteModalOpen(true)
  }

  const handlePostDelete = (selectedNode: TreeNode | null) => {
    if (!selectedNode) {
      return
    }

    if (selectedNode.type === 'file') {
      let parentPath = getParentPath(selectedNode.path)
      let parentNode = treeMap[parentPath]

      // Find the nearest non-empty folder or root
      while (parentNode) {
        const children = getNodeChildren(parentToChildrenMap, parentPath)
        if (children.length > 0) {
          break
        }
        if (parentNode.storageId && parentNode.root) {
          break
        }
        parentPath = getParentPath(parentPath)
        parentNode = treeMap[parentPath]
      }

      if (parentNode) {
        handleSelectTreeItem(parentPath, parentNode)
      }
    } else if (selectedNode.type === 'directory') {
      // Go back to parent folder if all children are deleted
      const currentFolderChildren = getNodeChildren(parentToChildrenMap, selectedNode.path)
      const allChildrenChecked =
        currentFolderChildren.length > 0 &&
        currentFolderChildren.every((child) => checkedItems.has(child.path))

      if (allChildrenChecked) {
        const parentPath = getParentPath(selectedNode.path)
        const parentNode = treeMap[parentPath]
        if (parentNode) {
          handleSelectTreeItem(parentPath, parentNode)
        }
      }
    }
  }

  const handleDelete = async () => {
    const firstPending = pendingDelete?.[0]
    if (!pendingDelete || !firstPending) {
      toast.error(t.messages.noItemsForDeletion)
      return
    }

    const parentPath = getParentPath(firstPending.path)
    const parentNode = treeMap[parentPath]

    const factory = await getStorageProviderAndClient(firstPending.storageId)
    if (!factory) {
      return
    }
    const { storage, provider, client } = factory

    if (!provider.deleteFilesInput) {
      toast.error(t.messages.deleteUnsupported)
      return
    }

    const deleting = toast.loading(t.messages.deleting)
    try {
      const input = provider.deleteFilesInput(storage.bucketName || storage.name, pendingDelete)
      const response = await client.deleteFiles(input)

      // A node above the storage root (e.g. the bare user) is not in the
      // tree; skip the child refetch rather than dereference an undefined node.
      if (parentNode) {
        await fetchNodeChildren(parentNode, { replace: true })
      }

      setPendingDelete(null)
      setCheckedItems(new Set())
      setDeleteModalOpen(false)

      if (response?.Errors?.length) {
        toast.update(deleting, { tone: 'error', message: t.messages.deleteSomeFailed })
        return
      }

      // Only reposition when the file open in the detail pane was itself removed,
      // either deleted directly or as a descendant of a deleted folder (which the
      // provider expands, so the descendants are not in pendingDelete).
      const deletedPaths = new Set(pendingDelete.map((n) => n.path))
      const deletedDirPrefixes = pendingDelete
        .filter((n) => n.type === 'directory')
        .map((n) => (n.path.endsWith('/') ? n.path : `${n.path}/`))
      const selectedRemoved =
        !!selectedNode &&
        (deletedPaths.has(selectedNode.path) ||
          deletedDirPrefixes.some((p) => selectedNode.path.startsWith(p)))
      if (selectedNode && (selectedNode.type === 'directory' || selectedRemoved)) {
        handlePostDelete(selectedNode)
      }
      toast.update(deleting, { tone: 'success', message: t.messages.deleteSuccess })
    } catch (err) {
      toast.update(deleting, {
        tone: 'error',
        message: <FailureLine failure={errorText(err)} sentence={t.messages.deleteFailed} />,
      })
    }
  }

  const handleUploadInputChange = (files: FileList | null, selectedNode: TreeNode | null) => {
    if (!files || !selectedNode || selectedNode.type === 'file') {
      return
    }
    if (!storageCanWrite(selectedNode.storageId)) {
      toast.error(t.messages.noWriteAccess)
      return
    }
    if (!storageCanUpload(selectedNode.storageId)) {
      toast.error(t.messages.uploadsUnsupported)
      return
    }
    if (waitForUpload) {
      toast.warning(t.messages.waitForCurrentUpload)
      return
    }

    const uploadNodes: UploadNode[] = Array.from(files).map((file) => ({
      name: file.name,
      file,
      relativePath: file.webkitRelativePath || file.name,
    }))
    queueUpload(selectedNode.path, selectedNode.storageId, uploadNodes)

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
    if (folderInputRef.current) {
      folderInputRef.current.value = ''
    }
  }

  const handleUpload = async () => {
    if (!pendingUpload) {
      toast.error(t.messages.noFilesToUpload)
      return
    }
    if (waitForUpload) {
      toast.info(t.messages.waitForUpload)
      return
    }

    const targetNode = treeMap[pendingUpload.targetPath]
    if (!targetNode?.storageId) {
      toast.error(t.messages.invalidUploadTarget)
      return
    }

    const factory = await getStorageProviderAndClient(targetNode.storageId)
    if (!factory) {
      toast.error(t.messages.connectFailed)
      return
    }
    const { storage, provider, client } = factory
    const storageName = storage.bucketName || storage.name

    const cleanTargetPath = targetNode.root
      ? ''
      : removeLeadingAndTrailingSlashes(targetNode.relativePath || '')

    if (!provider.uploadFileInput) {
      toast.error(t.messages.uploadUnsupported)
      return
    }

    const sessionId = fileExplorerContext.addUploadSession(
      storageName,
      cleanTargetPath,
      pendingUpload.uploadNodes,
      client,
      provider,
      targetNode,
      (node) => fetchNodeChildren(node, { replace: true }),
    )

    const sessionQueueIndex = fileExplorerContext.getUploadQueueIndex(sessionId)
    if (sessionQueueIndex === -1) {
      toast.update(sessionId, {
        message: t.messages.uploadInitFailed,
        tone: 'error',
      })
      return
    } else if (
      sessionQueueIndex > 0 &&
      fileExplorerContext.uploadQueue[sessionQueueIndex - 1] !== sessionId
    ) {
      toast.update(sessionId, {
        message: t.messages.uploadQueuedInfo,
        tone: 'info',
        timeout: false,
      })
      return
    }

    setUploadModalOpen(false)
    setPendingUpload(null)
  }

  const validateFolderName = (name: string): string | null => {
    if (createFolderTarget?.type !== 'directory') {
      return null
    }
    const error = getDirectoryNameError(
      name,
      getNodeChildren(parentToChildrenMap, createFolderTarget.path),
    )
    return error ? t.createFolder.validation[error] : null
  }

  const handleCreateFolder = async (name: string): Promise<boolean> => {
    if (!isStorageDirectory(createFolderTarget)) {
      toast.error(t.createFolder.invalidTarget)
      return false
    }
    if (!storageCanWrite(createFolderTarget.storageId)) {
      toast.error(t.messages.noWriteAccess)
      return false
    }
    if (!storageCanUpload(createFolderTarget.storageId)) {
      toast.error(t.createFolder.unsupported)
      return false
    }

    try {
      const factory = await getStorageProviderAndClient(createFolderTarget.storageId)
      if (!factory) {
        return false
      }
      const { storage, provider, client } = factory
      if (!provider.uploadFileInput) {
        toast.error(t.createFolder.unsupported)
        return false
      }

      const input = provider.uploadFileInput(
        storage.bucketName || storage.name,
        getDirectoryObjectPath(createFolderTarget, name),
        new Blob(),
      )
      await client.uploadFile(input)
      await fetchNodeChildren(createFolderTarget, { replace: true })
      toast.success(t.createFolder.success(name))
      return true
    } catch (error) {
      toast.error(<FailureLine failure={errorText(error)} sentence={t.createFolder.error} />)
      return false
    }
  }

  const validateRename = (name: string): string | null => {
    if (!renameTarget || name === renameTarget.name) {
      return null
    }
    const error = getDirectoryNameError(
      name,
      getNodeChildren(parentToChildrenMap, getParentPath(renameTarget.path)),
    )
    return error ? t.rename.validation[error] : null
  }

  const handleRename = async (name: string): Promise<boolean> => {
    const node = renameTarget
    if (!node || name === node.name) {
      return true
    }
    try {
      const factory = await getStorageProviderAndClient(node.storageId)
      if (!factory) {
        return false
      }
      const { storage, provider, client } = factory
      if (!provider.renameInput || !client.renameEntry) {
        toast.error(t.rename.unsupported)
        return false
      }
      await client.renameEntry(provider.renameInput(storage.bucketName || storage.name, node, name))
      const parentPath = getParentPath(node.path)
      const parentNode = treeMap[parentPath]
      if (parentNode) {
        await fetchNodeChildren(parentNode, { replace: true })
      }
      const dirPrefix = node.path.endsWith('/') ? node.path : `${node.path}/`
      const isRenamed = (path: string) => path === node.path || path.startsWith(dirPrefix)
      clearPreviewCache(isRenamed)
      if (selectedNode && isRenamed(selectedNode.path) && parentNode) {
        handleSelectTreeItem(parentPath, parentNode)
      }
      toast.success(t.rename.success(name))
      return true
    } catch (error) {
      toast.error(<FailureText summary={t.rename.failed} failure={errorText(error)} />)
      return false
    }
  }

  const handleRefresh = async (opts?: { silent?: boolean }): Promise<{ corsError: boolean }> => {
    // Re-list every open folder, not just the selected one, so files written
    // outside the explorer (e.g. by a running notebook) show up wherever they
    // landed in the visible tree.
    const dirs = [...expandedPaths]
      .map((path) => treeMap[path])
      .filter((node): node is TreeNode => !!node && node.type === 'directory' && !!node.storageId)
    if (
      selectedNode?.type === 'directory' &&
      selectedNode.storageId &&
      !dirs.some((dir) => dir.path === selectedNode.path)
    ) {
      dirs.push(selectedNode)
    }
    setListings((prev) => retainListings(prev, new Set(dirs.map((dir) => dir.path))))
    if (dirs.length > 0) {
      const results = await Promise.all(
        dirs.map((dir) => fetchNodeChildren(dir, { replace: true, silent: opts?.silent })),
      )
      return { corsError: results.some((result) => result.corsError) }
    }
    if (onRefresh) {
      // only for user nodes in the unified explorer
      onRefresh()
    }
    return { corsError: false }
  }

  const downloadCommandText = generateDownloadCommand()
  const nothingToDownload = getNodesToDownload().length === 0
  const folderSelected = hasFolderSelected()
  const downloadBlockedLimit = getFilesToDownload()
    .map((node) => exceededTransferLimit(node, findStorage(node.storageId)))
    .find((limit) => limit !== undefined)
  const downloadBlockedReason =
    downloadBlockedLimit === undefined
      ? undefined
      : t.messages.transferLimitExceeded(formatBytes(downloadBlockedLimit))
  const downloadTrigger = (
    <Menu.Trigger
      aria-label={common.download}
      className={buttonClasses({
        variant: selectedNode?.type === 'file' ? 'primary' : 'outline',
        size: 'sm',
      })}
      disabled={
        nothingToDownload ||
        (folderSelected && !downloadCommandText) ||
        !selectedNode?.storageId ||
        downloadBlockedReason !== undefined
      }
    >
      <DownloadIcon />
      <span className="hidden @4xl:inline">{common.download}</span>
      <ChevronDownIcon />
    </Menu.Trigger>
  )

  const tree = (
    <TreeFrame
      treeOnly={treeOnly || narrow}
      sidebarWidth={sidebarWidth}
      onWidthChange={setSidebarWidth}
    >
      {/* File Tree - Left sidebar */}
      <div className="h-full flex flex-col border-r theme-border bg-(--theme-panel-bg)/60">
        <div
          className={cx(
            'flex items-center h-10 px-3 shrink-0 border-b theme-border',
            canGroupByType ? 'justify-between gap-2' : 'justify-end',
          )}
        >
          {canGroupByType && (
            <SegmentedControl
              size="sm"
              label={t.chrome.groupBy}
              value={groupBy}
              onValueChange={(next) => {
                setGroupBy(next)
                if (selectedNode && !selectedNode.storageId) {
                  setSelectedPath('')
                }
              }}
              options={[
                { value: 'user', label: t.chrome.groupByUser },
                { value: 'type', label: t.chrome.groupByType },
              ]}
            />
          )}
          <div className="flex gap-x-0.5">
            <RefreshButton iconOnly onRefresh={() => handleRefresh()} />

            <Tooltip content={common.collapse}>
              <button
                type="button"
                aria-label={common.collapse}
                className="inline-flex items-center justify-center h-7 w-7 rounded-md cursor-pointer theme-muted-text hover:theme-text hover:theme-hover transition-colors duration-150 focus:outline-none focus-visible:ring-1 focus-visible:ring-(--theme-focus)"
                onClick={collapseAll}
              >
                <CollapseIcon className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Tree Contents Section */}
        <TreeView
          rootNodes={rootNodes}
          parentToChildrenMap={shown ?? parentToChildrenMap}
          expandedPaths={expandedPaths}
          selectedPath={normalizedSelectedPath}
          loadingPaths={loadingPaths}
          onToggleExpand={handleToggleExpand}
          onSelect={(path, node) => {
            void handleSelectTreeItem(path, node)
            openFromTree(node)
          }}
          pathHref={pathHref}
          onFollowLink={openFromTree}
          onDropToFolder={onDropFiles}
          onContextMenu={openNodeContextMenu}
          onPreviewFile={openPreview}
          paging={treePaging}
          mark={filter?.mark}
          afterRows={nothingLeft ? filter?.empty : undefined}
        />
      </div>
    </TreeFrame>
  )

  return (
    <div ref={setFrame} className="@container/files w-full h-full min-w-0 flex relative">
      <div className="w-full h-full min-w-0 flex">
        {narrow ? (
          <Drawer
            open={foldersPath === selectedPath}
            onClose={() => setFoldersPath(null)}
            title={t.chrome.folders}
            side="left"
            width={320}
            padded={false}
          >
            {tree}
          </Drawer>
        ) : (
          tree
        )}
        {/* Details Panel - Right side table */}
        {!treeOnly && (
          <div className="h-full min-h-0 flex flex-col flex-1 min-w-0">
            {narrow && (
              <div className="flex h-10 shrink-0 items-center justify-between border-b theme-border px-3">
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<FolderTreeIcon />}
                  onClick={() => setFoldersPath(selectedPath)}
                >
                  {t.chrome.folders}
                </Button>
                <RefreshButton iconOnly onRefresh={() => handleRefresh()} />
              </div>
            )}
            {!selectedNode && normalizedSelectedPath ? (
              hydrationStuck ? (
                <NotFoundPreview
                  path={normalizedSelectedPath}
                  onRetry={() => {
                    // A folder that still has a cursor keeps its pages and resumes
                    // paging: starting it over could never get past the page bound.
                    const deepest = stuck?.deepest
                    hydrationPagesRef.current = { path: '', pages: 0 }
                    setStuck(null)
                    if (deepest) {
                      setListings((prev) =>
                        hasMore(prev, deepest)
                          ? clearListingError(prev, deepest)
                          : clearListingsUnder(prev, deepest),
                      )
                    }
                  }}
                />
              ) : (
                <ListSkeleton />
              )
            ) : !selectedNode && showUserHierarchy ? (
              <div className="overflow-auto h-full">
                <Table {...listTableProps}>
                  <Table.Header caps={false} className="py-2" style={{ minWidth: 200 }}>
                    {t.chrome.name}
                  </Table.Header>
                  <Table.Header
                    caps={false}
                    className="hidden w-[22%] py-2 @min-[40rem]/files:table-cell"
                  >
                    {t.chrome.type}
                  </Table.Header>
                  <Table.Header caps={false} className="w-[22%] py-2">
                    {t.chrome.storages}
                  </Table.Header>
                  <ListActionsHeader actionCount={1} />
                  {rootNodes.map((rootNode) => {
                    const href = pathHref?.(rootNode.path)
                    const open = { label: t.preview.open, icon: <FolderIcon /> }
                    return (
                      <UserRow
                        key={rootNode.path}
                        node={rootNode}
                        icon={getNodeIcon(rootNode)}
                        href={href}
                        type={rootNode.root ? rootNode.storageType : undefined}
                        storageCount={
                          rootNode.root
                            ? undefined
                            : getStorageRoots(parentToChildrenMap, [rootNode]).length
                        }
                        getItems={() =>
                          rootNode.root
                            ? buildRowMenu(rootNode)
                            : [
                                href
                                  ? { ...open, href }
                                  : { ...open, onClick: () => openUserNode(rootNode) },
                              ]
                        }
                        openMenu={openMenu}
                        onOpen={openUserNode}
                      />
                    )
                  })}
                </Table>
                {rootNodes.length === 0 && (
                  <NoDataAvailablePreview selectedStorage={null} onRefresh={handleRefresh} />
                )}
              </div>
            ) : !selectedNode ? (
              <NoFileSelectedPreview />
            ) : (
              <>
                <div className="@container flex items-center justify-between gap-3 px-4 h-12 shrink-0 border-b theme-border">
                  {renderBreadcrumb()}
                  {/* Action Buttons */}
                  <div className="flex shrink-0 items-center gap-2">
                    {headerAccessory?.(selectedNode, findStorage(selectedNode.storageId))}
                    {/* Without this the row count reads as the folder's real size. */}
                    {folderHasMore && (
                      <StatusBadge variant="muted" className="whitespace-nowrap tabular-nums">
                        {t.partialCount(selectedNodeChildren.length)}
                      </StatusBadge>
                    )}
                    {/* The only cue for rows selected then scrolled out of the
                      window. Counts this folder's rows, since checkedItems can
                      still hold another folder's paths. */}
                    {selectedInFolderCount > 0 && (
                      <StatusBadge variant="muted" className="whitespace-nowrap tabular-nums">
                        {t.selectedCount(selectedInFolderCount)}
                      </StatusBadge>
                    )}
                    {!selectedNodeCanWrite && (
                      <StatusBadge variant="muted" className="uppercase tracking-wider">
                        {t.readOnly}
                      </StatusBadge>
                    )}
                    <input
                      type="file"
                      multiple
                      ref={fileInputRef}
                      className="hidden"
                      onChange={(e) => {
                        handleUploadInputChange(e.target.files, selectedNode)
                      }}
                    />
                    <input
                      type="file"
                      multiple
                      {...{ webkitdirectory: 'true' }}
                      ref={folderInputRef}
                      className="hidden"
                      onChange={(e) => {
                        handleUploadInputChange(e.target.files, selectedNode)
                      }}
                    />

                    {/* Outlined, like the rest of a toolbar, but for the one thing the
                        view is for: Upload into a folder, Download of a file. Labels
                        fold into tooltips below @4xl. */}
                    {selectedNodeCanWrite && selectedNodeCanUpload && (
                      <Tooltip content={t.createFolder.action} side="bottom">
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={t.createFolder.action}
                          icon={<FolderIcon />}
                          disabled={selectedNode.type === 'file' || !selectedNode.storageId}
                          onClick={() => setCreateFolderTarget(selectedNode)}
                        >
                          <span className="hidden @4xl:inline">{t.createFolder.action}</span>
                        </Button>
                      </Tooltip>
                    )}

                    {selectedNodeCanWrite && selectedNodeCanUpload && (
                      <Menu.Root>
                        <Tooltip content={t.chrome.upload} side="bottom">
                          <Menu.Trigger
                            aria-label={t.chrome.upload}
                            className={buttonClasses({
                              variant: selectedNode.type === 'directory' ? 'primary' : 'outline',
                              size: 'sm',
                            })}
                            disabled={selectedNode.type === 'file' || !selectedNode.storageId}
                          >
                            <UploadIcon />
                            <span className="hidden @4xl:inline">{t.chrome.upload}</span>
                            <ChevronDownIcon />
                          </Menu.Trigger>
                        </Tooltip>
                        <MenuPopup align="end" className="w-36">
                          <MenuItem onClick={() => fileInputRef.current?.click()}>
                            {t.chrome.selectFiles}
                          </MenuItem>
                          <MenuItem onClick={() => folderInputRef.current?.click()}>
                            {t.chrome.selectFolder}
                          </MenuItem>
                        </MenuPopup>
                      </Menu.Root>
                    )}

                    <Menu.Root>
                      {downloadBlockedReason === undefined ? (
                        <Tooltip content={common.download} side="bottom">
                          {downloadTrigger}
                        </Tooltip>
                      ) : (
                        <Tooltip key="blocked" content={downloadBlockedReason} side="bottom">
                          <span className="inline-flex">{downloadTrigger}</span>
                        </Tooltip>
                      )}
                      <MenuPopup align="end" className="w-72">
                        <ActionRow
                          action={{
                            label: t.chrome.downloadFromBrowser,
                            description: folderSelected
                              ? t.chrome.downloadFolderWithCli
                              : t.chrome.downloadFromBrowserHint,
                            icon: <DownloadIcon />,
                            disabled: folderSelected,
                            onClick: handleDownload,
                          }}
                        />
                        {downloadCommand && downloadCommandText && (
                          <>
                            <MenuSeparator />
                            <Menu.Group>
                              <MenuGroupLabel>{downloadCommand.label}</MenuGroupLabel>
                              {/* Copyable text, not an action, so it sits outside the items. */}
                              <div className="px-2 pb-1.5">
                                <CopyCodeBlock text={downloadCommandText}>
                                  <div className="overflow-x-auto text-xs">
                                    {keyedByContent(downloadCommandText.split('\n'), (l) => l).map(
                                      ({ key, item: line }) => (
                                        <div key={key} className="whitespace-nowrap">
                                          {line}
                                        </div>
                                      ),
                                    )}
                                  </div>
                                </CopyCodeBlock>
                              </div>
                            </Menu.Group>
                          </>
                        )}
                      </MenuPopup>
                    </Menu.Root>

                    {groups.length > 0 && selectedNodeCanManageAccess && (
                      <Tooltip content={t.chrome.manageAccess} side="bottom">
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={t.chrome.access}
                          icon={<AccessIcon />}
                          disabled={!selectedNode.storageId}
                          onClick={() => setAccessDrawerOpen(true)}
                        >
                          <span className="hidden @4xl:inline">{t.chrome.manageAccess}</span>
                        </Button>
                      </Tooltip>
                    )}

                    {selectedNodeCanDelete && (
                      <Tooltip content={common.delete} side="bottom">
                        {/* Destructive by its text, not a red fill: the confirmation
                            that follows carries the solid danger button. The tone
                            colors the children so it can't lose to the recipe's
                            own text color by stylesheet order. */}
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={common.delete}
                          icon={<TrashIcon />}
                          className="*:text-(--theme-error-text)"
                          disabled={
                            (checkedItems.size === 0 && selectedNode.type !== 'file') ||
                            !selectedNode.storageId
                          }
                          onClick={onDeleteClick}
                        >
                          <span className="hidden @4xl:inline">{common.delete}</span>
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                </div>

                {/* Table View for directories */}
                {selectedNode.type === 'directory' && (
                  <DragDropZone
                    className="min-h-0 flex-1 overflow-hidden"
                    onDropFiles={
                      selectedNodeCanWrite
                        ? (files) => {
                            onDropFiles(selectedNode.path, files)
                          }
                        : undefined
                    }
                  >
                    {/* Skeleton preview for loading folder contents */}
                    {loadingPaths.has(selectedNode.path) && <ListSkeleton />}
                    {!loadingPaths.has(selectedNode.path) &&
                      (selectedNodeChildren.length > 0 || folderHasMore ? (
                        <FileTable
                          nodes={selectedNodeChildren}
                          key={selectedNode.path}
                          checkedItems={checkedItems}
                          allSelected={allItemsSelected}
                          someSelected={selectedInFolderCount > 0}
                          onSelectAll={handleBatchCheckbox}
                          getItems={buildRowMenu}
                          openMenu={openMenu}
                          onOpen={(n) => handleSelectTreeItem(n.path, n)}
                          onToggleCheck={handleItemCheckbox}
                          onPreview={openPreview}
                          pathHref={pathHref}
                          loadMore={loadMoreProps}
                        />
                      ) : (
                        <div className="h-full flex flex-col">
                          <Table {...listTableFixedProps} wrapperClassName="overflow-x-auto">
                            <FileTableHeaders
                              allSelected={allItemsSelected}
                              someSelected={selectedInFolderCount > 0}
                              onSelectAll={handleBatchCheckbox}
                            />
                          </Table>
                          <NoDataAvailablePreview
                            selectedStorage={selectedStorage ?? null}
                            canWrite={selectedNodeCanWrite}
                            onRefresh={handleRefresh}
                            error={
                              hasCorsIssue.get(selectedNode.storageId ?? '')
                                ? new CorsError(
                                    connectionIssuesMessage.get(selectedNode.storageId ?? '')
                                      ?.reason || '',
                                  )
                                : null
                            }
                            connectionIssueMessage={
                              selectedNode.storageId
                                ? connectionIssuesMessage.get(selectedNode.storageId)?.reason
                                : null
                            }
                            connectionIssueDetail={
                              selectedNode.storageId
                                ? connectionIssuesMessage.get(selectedNode.storageId)?.detail
                                : undefined
                            }
                          />
                        </div>
                      ))}
                  </DragDropZone>
                )}

                {/* Details view for files */}
                {selectedNode.type === 'file' &&
                  (() => {
                    const uris = getNodeUris(selectedNode)
                    const fileIcon = getNodeIcon(selectedNode) ?? (
                      <FileIcon className="h-5 w-5 theme-muted-text" />
                    )
                    const modifiedDt = selectedNode.modified
                      ? DateTime.fromISO(selectedNode.modified)
                      : null
                    const createdDt = selectedNode.created
                      ? DateTime.fromISO(selectedNode.created)
                      : null
                    const previewable = canPreview(selectedNode)
                    const effectiveTab = previewable ? detailTab : 'details'
                    return (
                      <div className="flex h-full min-h-0 flex-col">
                        {/* The row hides for a file that has only Details. */}
                        <Tabs
                          label={selectedNode.name}
                          items={[
                            { value: 'details' as const, label: t.preview.detailsTab },
                            ...(previewable
                              ? [{ value: 'preview' as const, label: t.preview.previewTab }]
                              : []),
                          ]}
                          value={effectiveTab}
                          onValueChange={setDetailTab}
                          className="shrink-0 px-3"
                        />
                        {effectiveTab === 'preview' && previewable ? (
                          <FilePreviewInline
                            node={selectedNode}
                            storage={selectedStorage ?? null}
                            getPresignedUrl={getPresignedUrl}
                            onOpenFull={openPreview}
                            onDownload={downloadNode}
                            active={!previewOpen}
                          />
                        ) : (
                          <div className="min-h-0 flex-1 overflow-auto">
                            {/* Hero */}
                            <div className="flex items-start gap-4 px-6 pt-6 pb-5 border-b theme-border">
                              <div className="shrink-0 inline-flex items-center justify-center w-12 h-12 rounded-lg theme-muted-panel">
                                <div className="*:h-5 *:w-5 *:mr-0">{fileIcon}</div>
                              </div>
                              <div className="flex-1 min-w-0">
                                <h2 className="text-lg font-semibold leading-tight break-all">
                                  {selectedNode.name}
                                </h2>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs theme-muted-text">
                                  {selectedNode.contentType && (
                                    <span className="inline-flex items-center rounded-full border theme-border px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-wider">
                                      {selectedNode.contentType}
                                    </span>
                                  )}
                                  {typeof selectedNode.size === 'number' && (
                                    <span className="tabular-nums">
                                      {formatBytes(selectedNode.size)}
                                    </span>
                                  )}
                                  {modifiedDt && (
                                    <>
                                      <span aria-hidden>·</span>
                                      <span>
                                        {t.chrome.modified} <RelativeTime value={modifiedDt} />
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* URIs */}
                            {uris.length > 0 && (
                              <div className="px-6 pt-5 space-y-2">
                                {uris.map((uri) => (
                                  <UriCard key={uri} value={uri} />
                                ))}
                              </div>
                            )}

                            {/* Share */}
                            {selectedNodeCanShare && (
                              <div className="flex items-center gap-2 px-6 pt-4">
                                <ShareFileButton
                                  node={selectedNode}
                                  onShare={onShareFileButtonClick}
                                />
                                <InfoTip text={t.chrome.shareHelp} side="right" />
                              </div>
                            )}

                            {/* Details */}
                            {/* Ruled off only from the links above it; the hero already ends in a rule. */}
                            <div
                              className={cx(
                                'px-6 py-5',
                                (uris.length > 0 || selectedNodeCanShare) &&
                                  'mt-5 border-t theme-border',
                              )}
                            >
                              <h3 className="text-[11px] font-semibold uppercase tracking-widest theme-muted-text mb-3">
                                {t.chrome.details}
                              </h3>
                              <dl className="grid grid-cols-[minmax(0,140px)_1fr] gap-x-6 gap-y-2 text-sm">
                                {typeof selectedNode.size === 'number' && (
                                  <>
                                    <dt className="theme-muted-text">{t.chrome.size}</dt>
                                    <dd className="tabular-nums">
                                      {formatBytes(selectedNode.size)}
                                    </dd>
                                  </>
                                )}
                                {selectedNode.contentType && (
                                  <>
                                    <dt className="theme-muted-text">{t.chrome.contentType}</dt>
                                    <dd className="font-mono text-xs">
                                      {selectedNode.contentType}
                                    </dd>
                                  </>
                                )}
                                {createdDt && (
                                  <>
                                    <dt className="theme-muted-text">{t.chrome.created}</dt>
                                    <dd>
                                      {formatDateTime(createdDt, 'medium', locale)}{' '}
                                      <span className="theme-muted-text">
                                        · <RelativeTime value={createdDt} />
                                      </span>
                                    </dd>
                                  </>
                                )}
                                {modifiedDt && (
                                  <>
                                    <dt className="theme-muted-text">{t.chrome.lastModified}</dt>
                                    <dd>
                                      {formatDateTime(modifiedDt, 'medium', locale)}{' '}
                                      <span className="theme-muted-text">
                                        · <RelativeTime value={modifiedDt} />
                                      </span>
                                    </dd>
                                  </>
                                )}
                                {selectedNode.hash && (
                                  <>
                                    <dt className="theme-muted-text">{t.chrome.hash}</dt>
                                    <dd className="font-mono text-xs break-all">
                                      {selectedNode.hash.replace(/^"|"$/g, '')}
                                    </dd>
                                  </>
                                )}
                                {selectedNode.storageClass && (
                                  <>
                                    <dt className="theme-muted-text">{t.chrome.storageClass}</dt>
                                    <dd className="font-mono text-xs uppercase tracking-wider">
                                      {selectedNode.storageClass}
                                    </dd>
                                  </>
                                )}
                              </dl>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })()}
              </>
            )}
          </div>
        )}
      </div>

      {contextMenu}

      <FilePreview
        open={previewOpen}
        node={previewNode}
        siblings={previewSiblings}
        storage={findStorage(previewNode?.storageId) ?? null}
        getPresignedUrl={getPresignedUrl}
        onNavigate={setPreviewNode}
        onClose={closePreview}
        onDownload={downloadNode}
        onCopyUri={copyNodeUri}
      />

      <CreateModal
        open={!!createFolderTarget}
        onClose={() => setCreateFolderTarget(null)}
        typeIcon={<FolderIcon className="w-3 h-3" />}
        typeLabel={t.createFolder.folder}
        namePlaceholder={t.createFolder.namePlaceholder}
        submitLabel={t.createFolder.submit}
        submittingLabel={t.createFolder.creating}
        validateName={validateFolderName}
        onSubmit={handleCreateFolder}
      />

      <CreateModal
        open={!!renameTarget}
        onClose={() => setRenameTarget(null)}
        align="center"
        typeIcon={
          renameTarget?.type === 'directory' ? (
            <FolderIcon className="w-3 h-3" />
          ) : (
            <FileIcon className="w-3 h-3" />
          )
        }
        typeLabel={renameTarget?.type === 'directory' ? t.createFolder.folder : t.rename.file}
        namePlaceholder={t.rename.namePlaceholder}
        initialName={renameTarget?.name}
        showDescription={false}
        submitLabel={t.rename.submit}
        submittingLabel={t.rename.renaming}
        validateName={validateRename}
        onSubmit={handleRename}
      />

      {waitForUpload && (
        <div className="absolute inset-0 bg-(--theme-app-bg)/75 backdrop-blur-[2px] transition-opacity flex items-center justify-center z-50">
          <Loader />
        </div>
      )}

      <ConfirmModal
        open={uploadModalOpen && !!pendingUpload}
        onClose={() => {
          setUploadModalOpen(false)
          setPendingUpload(null)
        }}
        align="center"
        size="lg"
        title={t.confirmUpload.title}
        description={t.confirmUpload.text(pendingUpload?.targetPath || t.confirmUpload.defaultPath)}
        confirmLabel={t.confirmUpload.confirm}
        onConfirm={handleUpload}
        confirmDisabled={
          pendingUpload
            ? pendingUpload.uploadNodes.length === 0 ||
              isUploadSizeExceeded(pendingUpload.totalSize)
            : false
        }
      >
        <div className="text-sm flex flex-col gap-2 mt-2 text-left">
          {/* An indented tree of folders and files, not a flat list. */}
          <div className="max-h-40 overflow-auto theme-muted-panel py-1 pl-3">
            {pendingUpload?.uploadNodes && renderUploadNodes(pendingUpload.uploadNodes)}
          </div>
          {pendingUpload?.transferLimit !== undefined && pendingUpload.skipped.length > 0 && (
            <Callout
              tone="warning"
              title={t.confirmUpload.skippedOverLimit(formatBytes(pendingUpload.transferLimit))}
            >
              <div className="max-h-24 overflow-auto">
                {renderUploadNodes(pendingUpload.skipped)}
              </div>
            </Callout>
          )}
          <div>
            <span className="font-semibold">{t.confirmUpload.target}</span>{' '}
            {pendingUpload?.targetPath || t.confirmUpload.noPath}
          </div>
          <div className="text-xs mt-1">
            <span className="font-semibold">{t.upload.totalSize}</span>{' '}
            <span
              className={cx(
                isUploadSizeExceeded(pendingUpload?.totalSize ?? 0) &&
                  'text-(--theme-warning-text) font-semibold',
              )}
            >
              {formatBytes(pendingUpload?.totalSize ?? 0)}
            </span>
          </div>
          {isUploadSizeExceeded(pendingUpload?.totalSize ?? 0) && (
            <Callout tone="warning" title={t.confirmUpload.sizeLimitTitle} className="mt-3">
              <p>
                {t.confirmUpload.sizeLimitBody(
                  formatBytes(pendingUpload?.totalSize ?? 0),
                  formatBytes(MAX_UPLOAD_SIZE),
                )}
              </p>
              <p>{t.confirmUpload.sizeLimitHint}</p>
            </Callout>
          )}
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={deleteModalOpen && !!pendingDelete}
        onClose={() => {
          setDeleteModalOpen(false)
          setPendingDelete(null)
          setCheckedItems(new Set())
        }}
        align="center"
        destructive
        removes={pendingDeleteRow}
        title={t.confirmDelete.title}
        description={t.confirmDelete.text}
        confirmLabel={common.delete}
        onConfirm={handleDelete}
      >
        <div className="text-sm flex flex-col gap-2 mt-2 text-left">
          <ul className="list-disc pl-5 max-h-40 overflow-auto theme-muted-panel py-1">
            {pendingDelete?.map((node) => (
              <li key={node.path}>{node.path}</li>
            ))}
          </ul>
        </div>
      </ConfirmModal>
      {/* Access drawer (host slot) */}
      {selectedNode?.storageId &&
        !groupsLoading &&
        slots.accessDrawer?.({
          open: accessDrawerOpen,
          setOpen: setAccessDrawerOpen,
          groups,
          storage: selectedStorage,
        })}
    </div>
  )
}
