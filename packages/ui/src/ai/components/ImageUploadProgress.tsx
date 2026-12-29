import { type CSSProperties, createContext, type ReactNode, useContext } from 'react'
import { cx } from '../../cx'

const Uploads = createContext<ReadonlyMap<string, number> | undefined>(undefined)

/** The host can keep updating thumbnails without replacing the messages that contain them. */
export function ImageUploadProgress({
  percentages,
  label,
  children,
}: {
  /** Percent sent (0–100) by attachment ID. Omit an ID once its upload settles. */
  percentages: ReadonlyMap<string, number>
  /** Accessible name of each upload, including the image's name. */
  label: (id: string) => string
  children: ReactNode
}) {
  return (
    <Uploads.Provider value={percentages}>
      {children}
      {Array.from(percentages, ([id, percent]) => (
        <progress key={id} className="sr-only" aria-label={label(id)} value={percent} max={100} />
      ))}
    </Uploads.Provider>
  )
}

export function useImageUploads() {
  return useContext(Uploads)
}

export function thumbnailProps(className: string, percent: number | undefined) {
  return {
    className: cx(className, percent !== undefined && 'pw-image-upload'),
    style:
      percent === undefined ? undefined : ({ '--pw-image-sent': `${percent}%` } as CSSProperties),
  }
}
