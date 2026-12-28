// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AttachmentRef } from '../types'
import { ImageUploadProgress } from './ImageUploadProgress'
import MessageAttachments from './MessageAttachments'

const PREVIEW = 'data:image/png;base64,iVBORw0KGgo='

function image(id: string, extra?: Partial<AttachmentRef>): AttachmentRef {
  return {
    id,
    filename: `${id}.png`,
    contentType: 'image/png',
    size: 100,
    uploadedAt: '2026-01-01T00:00:00Z',
    ...extra,
  }
}

const download = (id: string) => `/dl/${id}`

// jsdom loads no images, so each one a test makes waits for it to say how it went.
const loads: { src: string; onload: (() => void) | null; onerror: (() => void) | null }[] = []
let cached = false
class FakeImage {
  src = ''
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  complete = cached
  naturalWidth = cached ? 1 : 0
  constructor() {
    loads.push(this)
  }
  decode() {
    return new Promise<void>((resolve, reject) => {
      this.onload = resolve
      this.onerror = () => reject(new Error('undecodable'))
    })
  }
}

beforeEach(() => {
  loads.length = 0
  cached = false
  vi.stubGlobal('Image', FakeImage)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function viewerImage(name: string) {
  return within(screen.getByRole('dialog', { name })).getByRole('img', { name })
}

it('matches progress by ID even when links and buttons share a preview', async () => {
  const message = (
    <MessageAttachments
      attachments={[image('a', { previewUrl: PREVIEW }), image('b', { previewUrl: PREVIEW })]}
      downloadUrl={(id) => (id === 'a' ? download(id) : '')}
    />
  )
  const show = (percentages: Map<string, number>) => (
    <ImageUploadProgress percentages={percentages} label={(id) => `Sending ${id}`}>
      {message}
    </ImageUploadProgress>
  )
  const { rerender } = render(
    show(
      new Map([
        ['b', 25],
        ['a', 75],
      ]),
    ),
  )
  const link = screen.getByRole('link', { name: 'a.png' })
  const button = screen.getByRole('button', { name: 'b.png' })
  expect(link).toHaveStyle({ '--pw-image-sent': '75%' })
  expect(button).toHaveStyle({ '--pw-image-sent': '25%' })
  fireEvent.click(button)
  await screen.findByRole('dialog', { name: 'b.png' })
  rerender(show(new Map()))
  expect(link).not.toHaveClass('pw-image-upload')
  expect(button).not.toHaveClass('pw-image-upload')
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(viewerImage('b.png')).toHaveAttribute('src', PREVIEW)
})

describe('message image viewer', () => {
  it('opens on a plain click and closes on its close button, returning focus to the thumbnail', async () => {
    render(<MessageAttachments attachments={[image('a')]} downloadUrl={download} />)
    const thumbnail = screen.getByRole('link', { name: 'a.png' })
    fireEvent.click(thumbnail)
    const dialog = await screen.findByRole('dialog', { name: 'a.png' })
    expect(viewerImage('a.png')).toHaveAttribute('src', '/dl/a')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(thumbnail).toHaveFocus()
  })

  it('closes on Escape', async () => {
    render(<MessageAttachments attachments={[image('a')]} downloadUrl={download} />)
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('link', { name: 'a.png' })).toHaveFocus()
  })

  it('closes on a click on the backdrop', async () => {
    render(<MessageAttachments attachments={[image('a')]} downloadUrl={download} />)
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    const outside = dialog.parentElement as HTMLElement
    fireEvent.pointerDown(outside)
    fireEvent.mouseDown(outside)
    fireEvent.pointerUp(outside)
    fireEvent.mouseUp(outside)
    fireEvent.click(outside)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('shows the preview as the thumbnail and never links to it', () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    const thumbnail = screen.getByRole('img', { name: 'a.png' })
    expect(thumbnail).toHaveAttribute('src', PREVIEW)
    expect(screen.getByRole('link', { name: 'a.png' })).toHaveAttribute('href', '/dl/a')
    for (const link of document.querySelectorAll('a')) {
      expect(link.getAttribute('href')).not.toBe(PREVIEW)
    }
  })

  // An image holds no room until it loads, so a browser would load every picture of a long
  // conversation at once, and the conversation would move as each arrived.
  it.each([
    ['wider than it is tall', 640, 400, '200px', '125px'],
    ['taller than it is wide', 400, 640, '125px', '200px'],
    ['smaller than a thumbnail', 120, 80, '120px', '80px'],
  ])('holds the place of a preview %s at the size it will draw', (_, width, height, w, h) => {
    render(
      <MessageAttachments
        attachments={[
          image('a', { previewUrl: '/previews/a', previewWidth: width, previewHeight: height }),
        ]}
        downloadUrl={download}
      />,
    )
    const thumbnail = screen.getByRole('img', { name: 'a.png' })
    expect(thumbnail).toHaveStyle({ width: w, height: h })
    expect(thumbnail).toHaveAttribute('loading', 'lazy')
  })

  it("leaves a thumbnail to its picture when the preview's size is unknown, or it shows the file itself", () => {
    render(
      <MessageAttachments
        attachments={[
          image('unsized', { previewUrl: PREVIEW }),
          image('half', { previewUrl: PREVIEW, previewWidth: 640 }),
          image('file', { previewWidth: 640, previewHeight: 400 }),
        ]}
        downloadUrl={download}
      />,
    )
    for (const name of ['unsized.png', 'half.png', 'file.png']) {
      expect(screen.getByRole('img', { name }).getAttribute('style')).toBeNull()
    }
  })

  it('swaps the preview for the full image once it loads', async () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    await screen.findByRole('dialog')
    expect(viewerImage('a.png')).toHaveAttribute('src', PREVIEW)
    const full = loads.find((load) => load.src === '/dl/a')
    expect(full).toBeDefined()
    act(() => full?.onload?.())
    expect(viewerImage('a.png')).toHaveAttribute('src', '/dl/a')
  })

  it('keeps the preview when the full image fails to load', async () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    await screen.findByRole('dialog')
    act(() => loads.find((load) => load.src === '/dl/a')?.onerror?.())
    expect(viewerImage('a.png')).toHaveAttribute('src', PREVIEW)
  })

  it('says it is loading over a blurred preview until the full image arrives', async () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('status')).toHaveTextContent('Loading…')
    expect(viewerImage('a.png')).toHaveClass('blur-lg', 'size-full')
    act(() => loads.find((load) => load.src === '/dl/a')?.onload?.())
    expect(within(dialog).getByRole('status')).toBeEmptyDOMElement()
    expect(viewerImage('a.png')).not.toHaveClass('blur-lg')
    expect(viewerImage('a.png')).not.toHaveClass('size-full')
  })

  it('stops loading and says it is showing a preview when the full image fails', async () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    act(() => loads.find((load) => load.src === '/dl/a')?.onerror?.())
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      "Couldn't load the full image. Showing a preview.",
    )
    expect(viewerImage('a.png')).not.toHaveClass('blur-lg')
    expect(viewerImage('a.png')).not.toHaveClass('size-full')
  })

  it('opens straight on a full image the browser already holds', async () => {
    cached = true
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    expect(viewerImage('a.png')).toHaveAttribute('src', '/dl/a')
    expect(within(dialog).getByRole('status')).toBeEmptyDOMElement()
    expect(viewerImage('a.png')).not.toHaveClass('blur-lg')
  })

  it('loads nothing for a file that is its own preview, and still offers it to download', async () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW, size: 8 })]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    expect(loads).toHaveLength(0)
    expect(viewerImage('a.png')).toHaveAttribute('src', PREVIEW)
    expect(viewerImage('a.png')).not.toHaveClass('blur-lg')
    expect(within(dialog).getByRole('status')).toBeEmptyDOMElement()
    expect(within(dialog).getByRole('link', { name: 'Download a.png' })).toHaveAttribute(
      'href',
      '/dl/a',
    )
  })

  it('carries on with the same load when the viewer closes and opens again', async () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    const thumbnail = screen.getByRole('link', { name: 'a.png' })
    fireEvent.click(thumbnail)
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(thumbnail)
    const dialog = await screen.findByRole('dialog')
    const started = loads.filter((load) => load.src === '/dl/a')
    expect(started).toHaveLength(1)
    expect(within(dialog).getByRole('status')).toHaveTextContent('Loading…')
    act(() => started[0]?.onload?.())
    expect(viewerImage('a.png')).toHaveAttribute('src', '/dl/a')
  })

  it('keeps a zoomed preview at its zoom while the full image loads', async () => {
    render(
      <MessageAttachments
        attachments={[image('a', { previewUrl: PREVIEW })]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(dialog, { key: '+' })
    expect(viewerImage('a.png')).toHaveStyle({ width: '125%' })
    expect(viewerImage('a.png')).toHaveClass('blur-lg')
    expect(viewerImage('a.png')).not.toHaveClass('size-full')
  })

  it('leaves the click to a host that opens attachments itself', () => {
    const onOpen = vi.fn()
    const att = image('a')
    render(<MessageAttachments attachments={[att]} downloadUrl={download} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    expect(onOpen).toHaveBeenCalledWith(att)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('leaves a modified click to the browser', () => {
    render(<MessageAttachments attachments={[image('a')]} downloadUrl={download} />)
    const link = screen.getByRole('link', { name: 'a.png' })
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
      // fireEvent returns false when a handler prevented the default.
      expect(fireEvent.click(link, { [modifier]: true })).toBe(true)
    }
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers a download only for a URL that cannot run script', async () => {
    const { unmount } = render(
      <MessageAttachments attachments={[image('a')]} downloadUrl={download} />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('link', { name: 'Download a.png' })).toHaveAttribute(
      'href',
      '/dl/a',
    )
    unmount()

    // An image's own data: URL still shows, but is never a link.
    const dataUrl = (id: string) => `data:image/png;base64,${id}`
    render(<MessageAttachments attachments={[image('b')]} downloadUrl={dataUrl} />)
    expect(screen.queryByRole('link')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'b.png' }))
    const unlinked = await screen.findByRole('dialog', { name: 'b.png' })
    expect(within(unlinked).queryByRole('link')).toBeNull()
  })

  it('opens a preview with no download, named for an unnamed image', async () => {
    render(<MessageAttachments attachments={[image('a', { filename: '', previewUrl: PREVIEW })]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Image attachment' }))
    expect(await screen.findByRole('dialog', { name: 'Image attachment' })).toBeInTheDocument()
    expect(viewerImage('Image attachment')).toHaveAttribute('src', PREVIEW)
  })

  it('steps between a message’s images with the arrow keys and buttons', async () => {
    render(
      <MessageAttachments
        attachments={[image('a'), { ...image('doc'), contentType: 'text/plain' }, image('b')]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog', { name: 'a.png' })
    expect(within(dialog).getByText('1 of 2')).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(screen.getByRole('dialog', { name: 'b.png' })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }))
    expect(screen.getByRole('dialog', { name: 'a.png' })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Previous image' }))
    expect(screen.getByRole('dialog', { name: 'b.png' })).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('link', { name: 'b.png' })).toHaveFocus()
  })

  it('keeps an image with no picture to show as a plain chip', () => {
    render(<MessageAttachments attachments={[image('a')]} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('a.png')).toBeInTheDocument()
  })
})

describe('message image viewer stage', () => {
  it('closes on a click around the picture, not on the picture', async () => {
    render(<MessageAttachments attachments={[image('a')]} downloadUrl={download} />)
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    await screen.findByRole('dialog')
    const picture = viewerImage('a.png') as HTMLImageElement
    fireEvent.click(picture)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(picture.parentElement as HTMLElement)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes on a click in the room beside the bar, not on the bar', async () => {
    render(<MessageAttachments attachments={[image('a')]} downloadUrl={download} />)
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByText('a.png'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(dialog)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('opens with focus on the dialog, not its first button', async () => {
    render(<MessageAttachments attachments={[image('a'), image('b')]} downloadUrl={download} />)
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog', { name: 'a.png' })
    await waitFor(() => expect(dialog).toHaveFocus())
  })

  it('steps with the arrow keys the other way round right to left', async () => {
    render(
      <MessageAttachments
        attachments={[image('a'), image('b'), image('c')]}
        downloadUrl={download}
      />,
    )
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    const dialog = await screen.findByRole('dialog', { name: 'a.png' })
    // jsdom maps no dir attribute to a computed direction, so the dialog states its own.
    dialog.style.direction = 'rtl'
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
    expect(screen.getByRole('dialog', { name: 'b.png' })).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(screen.getByRole('dialog', { name: 'a.png' })).toBeInTheDocument()
  })

  it('never scales a picture past its own size', async () => {
    render(<MessageAttachments attachments={[image('a')]} downloadUrl={download} />)
    fireEvent.click(screen.getByRole('link', { name: 'a.png' }))
    await screen.findByRole('dialog')
    const picture = viewerImage('a.png') as HTMLImageElement
    expect(picture).toHaveStyle({ maxWidth: '100%', maxHeight: '100%' })
    expect(picture.style.width).toBe('')
  })
})

describe('message image viewer zoom', () => {
  async function openViewer(attachments: AttachmentRef[]) {
    render(<MessageAttachments attachments={attachments} downloadUrl={download} />)
    fireEvent.click(screen.getByRole('link', { name: attachments[0]?.filename ?? '' }))
    return screen.findByRole('dialog')
  }

  it('zooms with its buttons, showing the zoom', async () => {
    const dialog = await openViewer([image('a')])
    expect(within(dialog).getByText('100%')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }))
    expect(within(dialog).getByText('125%')).toBeInTheDocument()
    expect(viewerImage('a.png')).toHaveStyle({ width: '125%' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom out' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom out' }))
    expect(within(dialog).getByText('75%')).toBeInTheDocument()
  })

  it('zooms with + or =, out with -, and fits again with 0', async () => {
    const dialog = await openViewer([image('a')])
    fireEvent.keyDown(dialog, { key: '+' })
    fireEvent.keyDown(dialog, { key: '=' })
    expect(within(dialog).getByText('150%')).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: '-' })
    expect(within(dialog).getByText('125%')).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: '0' })
    expect(within(dialog).getByText('100%')).toBeInTheDocument()
    expect(viewerImage('a.png')).toHaveStyle({ maxWidth: '100%', maxHeight: '100%' })
  })

  it('leaves a modified + to the browser’s own page zoom', async () => {
    const dialog = await openViewer([image('a')])
    fireEvent.keyDown(dialog, { key: '=', metaKey: true })
    fireEvent.keyDown(dialog, { key: '+', ctrlKey: true })
    expect(within(dialog).getByText('100%')).toBeInTheDocument()
  })

  it('fits the next image when it steps, and fits again when it reopens', async () => {
    const dialog = await openViewer([image('a'), image('b')])
    fireEvent.keyDown(dialog, { key: '+' })
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(screen.getByRole('dialog', { name: 'b.png' })).toBeInTheDocument()
    expect(within(dialog).getByText('100%')).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: '+' })
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('link', { name: 'b.png' }))
    const reopened = await screen.findByRole('dialog', { name: 'b.png' })
    expect(within(reopened).getByText('100%')).toBeInTheDocument()
  })
})

it.each(['onload', 'onerror'] as const)(
  'keeps an uploaded picture on screen until the one that takes its place is ready (%s)',
  async (settled) => {
    const picked = image('[Image #1]', { previewUrl: 'blob:picked' })
    const { rerender } = render(<MessageAttachments attachments={[picked]} />)
    const picture = screen.getByRole('img')

    const uploaded = image('/files/1', { previewUrl: PREVIEW, filename: '[Image #1].png' })
    rerender(<MessageAttachments attachments={[uploaded]} />)
    expect(screen.getByRole('img')).toBe(picture)
    expect(picture).toHaveAttribute('src', 'blob:picked')

    await act(async () => loads.at(-1)?.[settled]?.())
    expect(screen.getByRole('img')).toBe(picture)
    expect(picture).toHaveAttribute('src', PREVIEW)
  },
)

it('starts from the picture on screen when it becomes a link to the file', async () => {
  const link = (id: string) => (id.startsWith('/files/') ? id : '')
  const { rerender } = render(
    <MessageAttachments
      attachments={[image('[Image #1]', { previewUrl: 'blob:picked' })]}
      downloadUrl={link}
    />,
  )
  expect(screen.queryByRole('link')).not.toBeInTheDocument()

  rerender(
    <MessageAttachments
      attachments={[image('/files/1', { previewUrl: PREVIEW })]}
      downloadUrl={link}
    />,
  )
  const picture = within(screen.getByRole('link')).getByRole('img')
  expect(picture).toHaveAttribute('src', 'blob:picked')
  await act(async () => loads.at(-1)?.onload?.())
  expect(picture).toHaveAttribute('src', PREVIEW)
})

it('swaps a picture at once where the browser cannot decode it ahead', async () => {
  vi.stubGlobal(
    'Image',
    class {
      src = ''
    },
  )
  const { rerender } = render(
    <MessageAttachments attachments={[image('a', { previewUrl: 'blob:picked' })]} />,
  )
  await act(async () =>
    rerender(<MessageAttachments attachments={[image('a', { previewUrl: PREVIEW })]} />),
  )
  expect(screen.getByRole('img')).toHaveAttribute('src', PREVIEW)
})

it('never shows a picture in the place of another once one before it goes', () => {
  const [first, second] = [
    image('a', { previewUrl: 'blob:first' }),
    image('b', { previewUrl: 'blob:second' }),
  ]
  const { rerender } = render(<MessageAttachments attachments={[first, second]} />)
  rerender(<MessageAttachments attachments={[second]} />)
  expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:second')
})
