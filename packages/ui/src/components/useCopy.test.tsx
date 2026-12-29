// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { toast } from './Toast'
import { useCopy } from './useCopy'

const notify = { success: vi.spyOn(toast, 'success'), error: vi.spyOn(toast, 'error') }

function setClipboard(writeText: (text: string) => Promise<void>) {
  Object.assign(navigator, { clipboard: { writeText: vi.fn(writeText) } })
}

beforeEach(() => {
  notify.success.mockClear()
  notify.error.mockClear()
})

describe('useCopy', () => {
  it('copies, says what was copied, and shows copied for a moment', async () => {
    vi.useFakeTimers()
    setClipboard(async () => {})
    const { result } = renderHook(() => useCopy())
    await act(async () => {
      expect(await result.current.copy('a@b.c', { label: 'email address' })).toBe(true)
    })
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('a@b.c')
    expect(notify.success).toHaveBeenCalledWith('Copied email address')
    expect(result.current.copied).toBe(true)
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(result.current.copied).toBe(false)
    vi.useRealTimers()
  })

  it('says it in the caller’s own words when given them', async () => {
    setClipboard(async () => {})
    const { result } = renderHook(() => useCopy())
    await act(() => result.current.copy('x', { label: 'link', success: 'Link copied' }))
    expect(notify.success).toHaveBeenCalledWith('Link copied')
    setClipboard(async () => {
      throw new Error('denied')
    })
    await act(() => result.current.copy('x', { label: 'branch', failure: 'Copy it from the menu' }))
    expect(notify.error).toHaveBeenCalledWith('Copy it from the menu')
  })

  it('stays quiet on success when asked, and still reports a failure', async () => {
    setClipboard(async () => {})
    const { result } = renderHook(() => useCopy())
    await act(() => result.current.copy('x', { quiet: true }))
    expect(notify.success).not.toHaveBeenCalled()

    setClipboard(() => Promise.reject(new Error('denied')))
    await act(async () => {
      expect(await result.current.copy('x', { quiet: true })).toBe(false)
    })
    expect(notify.error).toHaveBeenCalledWith("Couldn't copy to the clipboard")
  })
})

describe('useCopy with text still on its way', () => {
  class FakeClipboardItem {
    items: Record<string, Promise<Blob>>
    constructor(items: Record<string, Promise<Blob>>) {
      this.items = items
    }
  }

  afterEach(() => vi.unstubAllGlobals())

  it('starts the write at once and lets the text follow, saying so only once it is written', async () => {
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    const written: string[] = []
    const write = vi.fn(async (items: FakeClipboardItem[]) => {
      const blob = await items[0]?.items['text/plain']
      written.push((await blob?.text()) ?? '')
    })
    Object.assign(navigator, { clipboard: { write, writeText: vi.fn() } })
    let arrive: (text: string) => void = () => {}
    const { result } = renderHook(() => useCopy())

    let done: Promise<boolean> | undefined
    act(() => {
      done = result.current.copy(new Promise<string>((r) => (arrive = r)), { label: 'message' })
    })
    expect(write).toHaveBeenCalledTimes(1)
    expect(notify.success).not.toHaveBeenCalled()
    expect(result.current.copied).toBe(false)

    await act(async () => {
      arrive('the whole reply')
      expect(await done).toBe(true)
    })
    expect(written).toEqual(['the whole reply'])
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
    expect(notify.success).toHaveBeenCalledWith('Copied message')
    expect(result.current.copied).toBe(true)
  })

  it('waits for the text and writes it where the clipboard takes no promise', async () => {
    setClipboard(async () => {})
    const { result } = renderHook(() => useCopy())

    await act(async () => {
      expect(await result.current.copy(Promise.resolve('the whole reply'))).toBe(true)
    })

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('the whole reply')
    expect(notify.success).toHaveBeenCalled()
  })

  it('falls back to writing the text once the browser refuses a promised item', async () => {
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    const write = vi.fn().mockRejectedValue(new TypeError('promises are not supported'))
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { write, writeText } })
    const { result } = renderHook(() => useCopy())

    await act(async () => {
      expect(await result.current.copy(Promise.resolve('the whole reply'))).toBe(true)
    })

    expect(writeText).toHaveBeenCalledWith('the whole reply')
  })

  it('says the copy failed when the late write is refused, or the text never comes', async () => {
    setClipboard(() => Promise.reject(new DOMException('no longer allowed', 'NotAllowedError')))
    const { result } = renderHook(() => useCopy())
    await act(async () => {
      expect(await result.current.copy(Promise.resolve('the whole reply'))).toBe(false)
    })
    expect(notify.error).toHaveBeenCalledWith("Couldn't copy to the clipboard")
    expect(result.current.copied).toBe(false)

    notify.error.mockClear()
    setClipboard(async () => {})
    await act(async () => {
      expect(await result.current.copy(Promise.reject(new Error('load failed')))).toBe(false)
    })
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenCalledWith("Couldn't copy to the clipboard")
  })
})
