// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import PermissionPicker from './PermissionPicker'

describe('PermissionPicker', () => {
  it('names a mode past the ceiling', () => {
    render(<PermissionPicker mode="bypass-permissions" ceiling="accept-edits" onPick={vi.fn()} />)
    expect(screen.getByRole('combobox')).toHaveTextContent('Bypass permissions')
  })

  it('offers plan under an accept-edits ceiling and picks it', async () => {
    const onPick = vi.fn()
    render(<PermissionPicker mode="accept-edits" ceiling="accept-edits" onPick={onPick} />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Choose what the agent may do' }))
    const offered = within(await screen.findByRole('listbox'))
    const plan = offered.getByRole('option', { name: /^Plan/ })
    fireEvent.pointerDown(plan)
    fireEvent.click(plan)
    expect(onPick).toHaveBeenCalledWith('plan')
  })

  it('says why plan is unavailable under a read-only ceiling', async () => {
    render(<PermissionPicker mode="read-only" ceiling="read-only" onPick={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Choose what the agent may do' }))
    const plan = within(await screen.findByRole('listbox')).getByRole('option', { name: /^Plan/ })
    expect(plan).toHaveAttribute('aria-disabled', 'true')
    expect(plan).toHaveAccessibleDescription(
      "Unavailable: this machine's settings allow at most Read only from here.",
    )
  })

  it('says why plan is unavailable on a machine that does not accept it', async () => {
    render(
      <PermissionPicker
        mode="accept-edits"
        ceiling="bypass-permissions"
        accepted={['read-only', 'accept-edits']}
        onPick={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('combobox', { name: 'Choose what the agent may do' }))
    const plan = within(await screen.findByRole('listbox')).getByRole('option', { name: /^Plan/ })
    expect(plan).toHaveAttribute('aria-disabled', 'true')
    expect(plan).toHaveAccessibleDescription('Unavailable: this machine does not accept plan mode.')
  })

  it('offers auto up to an auto ceiling', async () => {
    render(
      <PermissionPicker
        mode="auto"
        ceiling="auto"
        accepted={['read-only', 'accept-edits', 'auto', 'bypass-permissions', 'plan']}
        onPick={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('combobox', { name: 'Choose what the agent may do' }))
    const offered = within(await screen.findByRole('listbox'))
    expect(offered.getByRole('option', { name: /^Auto/ })).toBeInTheDocument()
    expect(offered.queryByRole('option', { name: /^Bypass permissions/ })).not.toBeInTheDocument()
  })

  it('leaves auto out for a machine that does not list it', async () => {
    render(<PermissionPicker mode="accept-edits" ceiling="bypass-permissions" onPick={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Choose what the agent may do' }))
    const offered = within(await screen.findByRole('listbox'))
    expect(offered.getByRole('option', { name: /^Bypass permissions/ })).toBeInTheDocument()
    expect(offered.queryByRole('option', { name: /^Auto/ })).not.toBeInTheDocument()
  })

  it('shows an unrecognised mode verbatim', () => {
    render(<PermissionPicker mode="custom-mode" ceiling="accept-edits" onPick={vi.fn()} />)
    expect(screen.getByRole('combobox')).toHaveTextContent('custom-mode')
  })
})
