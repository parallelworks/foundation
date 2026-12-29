// The log viewer's box, shared with what stands in for it while it downloads, so the stand-in's
// lines sit where the viewer draws them. Strings only: a module that imports this must not take
// the viewer with it.

/** A line's height before it is measured; a wrapped or annotated line is taller. */
export const LINE_HEIGHT = 20

export const lineStyle = (height: number) => ({
  minHeight: `${height}px`,
  lineHeight: `${height}px`,
})

/** A line's row, and the text in it. */
export const lineRowClasses = 'flex items-start text-sm font-mono text-(--theme-app)'
export const lineTextClasses = 'grow text-left whitespace-pre m-0 py-0.5 pr-2 flex items-center'

/** The box the lines scroll sideways in, and the layer of rows as wide as the widest. */
export const contentClasses = 'w-full overflow-x-auto'
export const rowsClasses = 'min-w-max'

/** The toolbar above the lines, and its look when the viewer sits inline in other content. */
export const toolbarClasses = 'flex select-none items-center gap-x-2 p-2'
export const inlineToolbarClasses =
  'bg-[var(--theme-panel-bg)] border-b border-[var(--theme-border)]'

/** The toolbar's row, at least as tall as its search field, so a row without one is as tall. */
export const toolbarRowClasses = 'flex w-full min-w-0 min-h-8 flex-wrap items-center gap-2'
/** The tools on the row's start, before the search field. */
export const toolbarToolsClasses = 'flex flex-auto flex-wrap gap-2'
export const searchFieldClasses = 'min-w-40 flex-1 sm:w-48 sm:flex-none'
