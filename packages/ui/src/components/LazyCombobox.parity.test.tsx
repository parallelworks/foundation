// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { mockListLayout } from '../test/layout'
import { Combobox, type ComboboxProps } from './Combobox'
import { Field } from './Field'
import { LazyCombobox, LazyComboboxStandIn } from './LazyCombobox'

const items = [
  { label: 'Small', value: 'small' },
  { label: 'Large', value: 'large' },
]
const trigger = <button type="button">Pick</button>

// Attributes that name other elements, compared by the text they name, since their ids are
// generated apart in each render.
const ID_REFS = new Set([
  'aria-labelledby',
  'aria-describedby',
  'aria-controls',
  'aria-owns',
  'aria-details',
  'aria-errormessage',
  'aria-activedescendant',
])

/** The trigger's role, focus, state, ARIA and data attributes, as data a diff can show. */
function attributesOf(element: HTMLElement) {
  const shown: Record<string, string> = {}
  for (const { name, value } of element.attributes) {
    if (!/^(role|tabindex|disabled|aria-.+|data-.+)$/.test(name)) {
      continue
    }
    shown[name] = ID_REFS.has(name)
      ? value
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => document.getElementById(id)?.textContent ?? `<no element #${id}>`)
          .join(' | ')
      : value
  }
  return shown
}

/** The closed trigger as rendered, with its accessible name. Given `name`, it is found by that
 *  name, as a person using a screen reader would find it. */
function renderTrigger(
  control: ReactElement,
  wrap: (control: ReactNode) => ReactNode,
  name?: string,
) {
  render(wrap(control))
  let named = ''
  const element = screen.getByRole('combobox', {
    name:
      name ??
      ((accessibleName) => {
        named = accessibleName
        return true
      }),
  })
  const attributes = attributesOf(element)
  cleanup()
  return { name: name ?? named, attributes }
}

type CaseProps = Pick<
  ComboboxProps<string>,
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-describedby'
  | 'aria-invalid'
  | 'placeholder'
  | 'disabled'
  | 'required'
> & { value?: string | null }

type Case = [name: string, props: CaseProps, wrap?: (control: ReactNode) => ReactNode]

const cases: Case[] = [
  ['a selected value', { 'aria-label': 'Model', value: 'small' }],
  [
    'no value, showing the placeholder',
    { 'aria-label': 'Model', value: null, placeholder: 'Pick' },
  ],
  ['disabled', { 'aria-label': 'Model', value: 'small', disabled: true }],
  [
    'required inside a Field, named by its label',
    { value: 'small' },
    (control) => (
      <Field label="Model" required>
        {control}
      </Field>
    ),
  ],
  [
    'named by aria-labelledby',
    { 'aria-labelledby': 'heading', value: 'small' },
    (control) => (
      <>
        <h2 id="heading">Pick a model</h2>
        {control}
      </>
    ),
  ],
  [
    'inside a Field with a description and an error',
    { value: 'small' },
    (control) => (
      <Field label="Model" description="Billed per token." error="Pick a model you can use">
        {control}
      </Field>
    ),
  ],
  [
    'inside a disabled Field',
    { value: 'small' },
    (control) => (
      <Field label="Model" disabled>
        {control}
      </Field>
    ),
  ],
  [
    'named by aria-label inside a Field',
    { 'aria-label': 'Model', value: 'small' },
    (control) => <Field label="Pick a model">{control}</Field>,
  ],
  [
    'described by its own props inside a Field with a description',
    { value: 'small', 'aria-describedby': 'hint' },
    (control) => (
      <>
        <p id="hint">Only models you can use.</p>
        <Field label="Model" description="Billed per token.">
          {control}
        </Field>
      </>
    ),
  ],
  [
    'invalid, required and described by its own props',
    {
      'aria-label': 'Model',
      value: null,
      required: true,
      'aria-invalid': true,
      'aria-describedby': 'hint',
    },
    (control) => (
      <>
        <p id="hint">Only models you can use.</p>
        {control}
      </>
    ),
  ],
]

beforeAll(() => {
  mockListLayout()
})

describe('LazyComboboxStandIn', () => {
  it.each(cases)("matches the Combobox's closed trigger when %s", (_, props, wrap = (c) => c) => {
    const real = renderTrigger(
      <Combobox<string> items={items} trigger={trigger} {...props} />,
      wrap,
    )
    expect(real.name).not.toBe('')
    const standIn = renderTrigger(
      <LazyComboboxStandIn<string>
        items={items}
        trigger={trigger}
        {...props}
        waiting={false}
        failed={false}
      />,
      wrap,
      real.name,
    )
    expect(standIn.attributes).toEqual(real.attributes)
  })

  it("leaves the Field's label naming its button once the Combobox replaces it, and a press on the label opens it", async () => {
    render(
      <Field label="Model">
        <LazyCombobox<string> items={items} value="small" trigger={trigger} />
      </Field>,
    )
    const standIn = screen.getByRole('combobox', { name: 'Model' })
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).not.toBe(standIn))
    fireEvent.click(screen.getByText('Model'))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })
})
