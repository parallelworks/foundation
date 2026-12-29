import { type ReactNode, useState } from 'react'
import { LazyComboboxLoader } from '../components/LazyCombobox'
import { onDemand } from '../components/onDemand'
import { useStrings } from '../components/Provider'

type ComboboxModule = typeof import('../components/Combobox')

/** A Combobox download that a story or a test controls. A held one waits until `arrive()`, a
 *  failing one fails until `recover()`, and both load the real Combobox after that. */
export function comboboxDownload(initially: 'held' | 'failing') {
  let mode: 'held' | 'failing' | 'through' = initially
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  let loads = 0
  const loader = onDemand<ComboboxModule>(async () => {
    loads++
    if (mode === 'failing') {
      throw new Error('offline')
    }
    if (mode === 'held') {
      await released
    }
    return import('../components/Combobox')
  })
  return {
    loader,
    loads: () => loads,
    arrive() {
      mode = 'through'
      release()
    },
    recover() {
      mode = 'through'
    },
  }
}

/** Draws `children` with their LazyComboboxes on a download that never arrives (`held`), or that
 *  fails until Retry is pressed (`failing`), for a story of their loading and failed states. */
export function ComboboxDownload({
  state,
  children,
}: {
  state: 'held' | 'failing'
  children: ReactNode
}) {
  const { common } = useStrings()
  const [download] = useState(() => comboboxDownload(state))
  return (
    // Retry's note is in a portal, whose presses still pass through here.
    <div
      className="contents"
      onClickCapture={(event) => {
        if ((event.target as Element).closest('button')?.textContent === common.retry) {
          download.recover()
        }
      }}
    >
      <LazyComboboxLoader value={download.loader}>{children}</LazyComboboxLoader>
    </div>
  )
}
