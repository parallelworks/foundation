// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef, type ReactNode } from 'react'
import { onTestFinished } from 'vitest'
import { mockViewport, placeAt } from '../test/layout'
import { openTooltip } from '../test/tooltip'
import { formatInfoTipContent, InfoTip } from './InfoTip'
import { Tooltip, TooltipProvider } from './Tooltip'

function withProvider(ui: ReactNode) {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

// Focus opens a tooltip without the hover delay.
function focus(element: HTMLElement) {
  act(() => element.focus())
}

describe('Tooltip', () => {
  it.each([
    ['inside the provider', withProvider],
    ['on its own', render],
  ])('can also describe its anchor, closed or open, %s', (_, mount) => {
    mount(
      <Tooltip content="New repositories start on this team" describesAnchor>
        <button type="button" aria-describedby="other">
          Make default
        </button>
      </Tooltip>,
    )
    const other = document.createElement('span')
    other.id = 'other'
    other.textContent = 'Owners only.'
    document.body.append(other)
    expect(screen.getByRole('button', { name: 'Make default' })).toHaveAccessibleDescription(
      'Owners only. New repositories start on this team',
    )
    other.remove()
  })

  it.each([
    ['inside the provider', withProvider],
    ['on its own', render],
  ])('hands a ref it is given to its anchor, as a popup trigger gives one, %s', (_, mount) => {
    const ref = createRef<HTMLButtonElement>()
    mount(
      <Tooltip content="Apps" ref={ref}>
        <button type="button">Apps</button>
      </Tooltip>,
    )
    expect(ref.current).toBe(screen.getByRole('button', { name: 'Apps' }))
  })

  it('leaves the anchor undescribed by default', () => {
    withProvider(
      <Tooltip content="Save changes">
        <button type="button">Save</button>
      </Tooltip>,
    )
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-describedby')
  })

  it.each([
    ['inside the provider', withProvider],
    ['on its own', render],
  ])('shows its content when the anchor is focused, %s', async (_, mount) => {
    mount(
      <Tooltip content="Save changes">
        <button type="button">Save</button>
      </Tooltip>,
    )
    focus(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Save changes')).toBeInTheDocument()
  })

  it('serves every anchor from one shared popup', async () => {
    withProvider(
      <>
        <Tooltip content="First">
          <button type="button">One</button>
        </Tooltip>
        <Tooltip content="Second">
          <button type="button">Two</button>
        </Tooltip>
      </>,
    )
    focus(screen.getByRole('button', { name: 'One' }))
    expect(await screen.findByText('First')).toBeInTheDocument()
    focus(screen.getByRole('button', { name: 'Two' }))
    expect(await screen.findByText('Second')).toBeInTheDocument()
    expect(screen.queryByText('First')).not.toBeInTheDocument()
  })

  it.each([
    ['empty content', { content: '' }],
    ['disabled', { content: 'Hidden', disabled: true }],
  ])('stays closed with %s', async (_, props) => {
    withProvider(
      <Tooltip {...props}>
        <button type="button">Anchor</button>
      </Tooltip>,
    )
    focus(screen.getByRole('button'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(openTooltip()).toBeNull()
  })

  it('keeps the anchor’s own props and handlers', () => {
    const onClick = vi.fn()
    withProvider(
      <Tooltip content="Hint">
        <button type="button" className="mine" onClick={onClick}>
          Anchor
        </button>
      </Tooltip>,
    )
    const button = screen.getByRole('button', { name: 'Anchor' })
    expect(button).toHaveClass('mine')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('shows a keyboard shortcut beside the content', async () => {
    withProvider(
      <Tooltip content="Search" shortcut="⌘+F">
        <button type="button">Search</button>
      </Tooltip>,
    )
    focus(screen.getByRole('button'))
    await waitFor(() => expect(openTooltip()).not.toBeNull())
    // One <kbd> for the combination, with one inside it for each key.
    expect([...document.body.querySelectorAll('kbd kbd')].map((k) => k.textContent)).toEqual([
      '⌘',
      'F',
    ])
  })

  it('opens an overflowOnly tooltip only while the text is clipped', async () => {
    withProvider(
      <Tooltip content="a-long-name" overflowOnly>
        <button type="button">a-long-name</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button')
    focus(button)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(openTooltip()).toBeNull()

    act(() => button.blur())
    Object.defineProperty(button, 'scrollWidth', { configurable: true, value: 200 })
    Object.defineProperty(button, 'clientWidth', { configurable: true, value: 100 })
    focus(button)
    await waitFor(() => expect(openTooltip()).not.toBeNull())
  })

  it('closes on Escape', async () => {
    withProvider(
      <Tooltip content="Dismiss me">
        <button type="button">Anchor</button>
      </Tooltip>,
    )
    focus(screen.getByRole('button'))
    expect(await screen.findByText('Dismiss me')).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByText('Dismiss me')).not.toBeInTheDocument())
  })
})

describe('a tooltip positioned against another element', () => {
  const rowOf = (anchor: HTMLElement) => anchor.closest('[data-row]')

  function Rows({ against = rowOf }: { against?: typeof rowOf }) {
    return ['One', 'Two'].map((name) => (
      <div key={name} data-row="" data-testid={name}>
        <Tooltip content={`${name} in full`} side="right" positionAgainst={against}>
          <button type="button">{name}</button>
        </Tooltip>
      </div>
    ))
  }

  function lay() {
    placeAt(screen.getByTestId('One'), 8, 100, 240, 34)
    placeAt(screen.getByTestId('Two'), 8, 136, 240, 34)
    placeAt(screen.getByRole('button', { name: 'One' }), 16, 107, 100, 20)
    placeAt(screen.getByRole('button', { name: 'Two' }), 16, 143, 100, 20)
  }

  it('opens beside what it finds, and moves with the shared popup to the next anchor', async () => {
    onTestFinished(mockViewport())
    withProvider(<Rows />)
    lay()
    focus(screen.getByRole('button', { name: 'One' }))
    await waitFor(() => expect(openTooltip()?.style.transform).toBe('translate(254px, 117px)'))
    focus(screen.getByRole('button', { name: 'Two' }))
    await waitFor(() => expect(openTooltip()).toHaveTextContent('Two in full'))
    await waitFor(() => expect(openTooltip()?.style.transform).toBe('translate(254px, 153px)'))
  })

  it('opens beside the anchor when it finds nothing', async () => {
    onTestFinished(mockViewport())
    withProvider(<Rows against={() => null} />)
    lay()
    focus(screen.getByRole('button', { name: 'One' }))
    await waitFor(() => expect(openTooltip()?.style.transform).toBe('translate(122px, 117px)'))
  })
})

describe('InfoTip', () => {
  it('is a button named for what it reveals', () => {
    withProvider(<InfoTip text="Helpful explanation" />)
    expect(screen.getByRole('button', { name: 'More information' })).toBeInTheDocument()
  })

  it('reveals its text, links included, when pressed', async () => {
    withProvider(<InfoTip text="See [the docs](https://example.com/docs)" />)
    fireEvent.click(screen.getByRole('button', { name: 'More information' }))
    expect(await screen.findByRole('link', { name: /^the docs/ })).toHaveAttribute(
      'href',
      'https://example.com/docs',
    )
  })

  it('wraps its children as the trigger', () => {
    withProvider(<InfoTip text="Why it failed">Failed</InfoTip>)
    expect(screen.getByRole('button', { name: 'Failed' })).toBeInTheDocument()
  })

  it('renders only its children without text', () => {
    withProvider(<InfoTip text="">Failed</InfoTip>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('Failed')).toBeInTheDocument()
  })
})

describe('formatInfoTipContent', () => {
  it('returns null for empty content', () => {
    expect(formatInfoTipContent('')).toBeNull()
  })

  it('breaks lines on newlines and <br>', () => {
    const { container } = render(<p>{formatInfoTipContent('one\ntwo<br />three')}</p>)
    expect(container.querySelectorAll('br')).toHaveLength(2)
  })

  it('keeps HTML as literal text', () => {
    const { container } = render(<p>{formatInfoTipContent('hi <img src=x> there')}</p>)
    expect(container).toHaveTextContent('hi <img src=x> there')
    expect(container.querySelector('img')).toBeNull()
  })
})

describe('a tooltip on a popup trigger', () => {
  // A trigger whose popup the test opens and closes, as a menu's does.
  function Trigger({ expanded }: { expanded: boolean }) {
    return (
      <Tooltip content="Team">
        <button type="button" aria-haspopup="menu" aria-expanded={expanded}>
          Web
        </button>
      </Tooltip>
    )
  }

  it('stays shut when its popup closes and hands focus back, until focus or the pointer leaves', async () => {
    const { rerender } = withProvider(<Trigger expanded />)
    const button = screen.getByRole('button', { name: 'Web' })
    rerender(
      <TooltipProvider>
        <Trigger expanded={false} />
      </TooltipProvider>,
    )
    // The observer reports the change a microtask on.
    await act(async () => {})
    focus(button)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(openTooltip()).toBeNull()
    act(() => button.blur())
    focus(button)
    await waitFor(() => expect(openTooltip()).toHaveTextContent('Team'))
  })
})
