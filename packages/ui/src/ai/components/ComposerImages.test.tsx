// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ComposerImages } from './ComposerImages'
import { ImageUploadProgress } from './ImageUploadProgress'

const images = ['a', 'b'].map((id) => ({ id, name: `${id}.png`, src: 'blob:preview' }))
const props = { images, label: 'Draft', removeLabel: (name: string) => `Remove ${name}` }

it('holds independent positions through send until the host clears each upload', () => {
  const remove = vi.fn()
  const progress = (entries: [string, number][], sending = false) => (
    <ImageUploadProgress percentages={new Map(entries)} label={(id) => `Sending ${id}`}>
      <ComposerImages {...props} onRemove={sending ? undefined : remove} />
    </ImageUploadProgress>
  )
  const { rerender } = render(
    progress([
      ['a', 0],
      ['b', 25],
    ]),
  )
  const first = screen.getByRole('button', { name: 'a.png' })
  const second = screen.getByRole('button', { name: 'b.png' })
  expect(first).toHaveStyle({ '--pw-image-sent': '0%' })
  expect(screen.getByRole('progressbar', { name: 'Sending a' })).toHaveValue(0)
  expect(screen.getByRole('status')).toHaveTextContent('Uploading…')
  fireEvent.click(screen.getByRole('button', { name: 'Remove a.png' }))
  expect(remove).toHaveBeenCalledWith('a')
  rerender(
    progress(
      [
        ['a', 100],
        ['b', 25],
      ],
      true,
    ),
  )
  expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
  expect(first).toHaveStyle({ '--pw-image-sent': '100%' })
  expect(second).toHaveStyle({ '--pw-image-sent': '25%' })
  rerender(progress([['b', 52.5]], true))
  expect(first).not.toHaveClass('pw-image-upload')
  expect(second).toHaveStyle({ '--pw-image-sent': '52.5%' })
  expect(screen.getByRole('progressbar')).toHaveValue(52.5)
  rerender(progress([]))
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(second).not.toHaveClass('pw-image-upload')
})

it('keeps the viewed image by ID and does not reopen it after restoration', async () => {
  const { rerender } = render(<ComposerImages {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'b.png' }))
  await screen.findByRole('dialog', { name: 'b.png' })
  rerender(<ComposerImages {...props} images={images.slice(1)} />)
  expect(screen.getByRole('dialog')).toHaveAccessibleName('b.png')
  rerender(<ComposerImages {...props} images={[]} />)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  rerender(<ComposerImages {...props} />)
  expect(screen.queryByRole('dialog')).toBeNull()
})
