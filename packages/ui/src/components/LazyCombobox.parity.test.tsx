// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { ListPage } from '../list/ListPage'
import { useListView } from '../list/listView'
import { mockListLayout } from '../test/layout'
import { comboboxDownload } from '../test/lazyCombobox'
import { memoryStorage } from '../test/storage'
import { Breadcrumbs } from './Breadcrumbs'
import { Combobox, type ComboboxProps } from './Combobox'
import { CreateModalSelect } from './CreateModal'
import { Field } from './Field'
import { LazyCombobox, LazyComboboxLoader, LazyComboboxStandIn } from './LazyCombobox'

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

/** The trigger's role, focus, state, look, ARIA and data attributes, as data a diff can show. */
function attributesOf(element: HTMLElement) {
  const shown: Record<string, string> = {}
  for (const { name, value } of element.attributes) {
    if (!/^(role|tabindex|disabled|class|aria-.+|data-.+)$/.test(name)) {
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
    'one of a group of controls under a Field legend',
    { 'aria-label': 'Primary model', value: 'small' },
    (control) => (
      <Field label="Models" group>
        {control}
      </Field>
    ),
  ],
  [
    'one of a group with a description and an error',
    { 'aria-label': 'Primary model', value: 'small' },
    (control) => (
      <Field label="Models" group description="One for each kind of turn." error="Pick one">
        {control}
      </Field>
    ),
  ],
  [
    'one of a disabled group',
    { 'aria-label': 'Primary model', value: null },
    (control) => (
      <Field label="Models" group disabled>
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

  it("matches the Combobox's closed trigger when it holds several values", () => {
    const real = renderTrigger(
      <Combobox<string>
        items={items}
        trigger={trigger}
        aria-label="Sizes"
        multiple
        value={['small', 'large']}
      />,
      (c) => c,
    )
    expect(real.name).toBe('Sizes Small, Large')
    const standIn = renderTrigger(
      <LazyComboboxStandIn<string>
        items={items}
        trigger={trigger}
        aria-label="Sizes"
        multiple
        value={['small', 'large']}
        waiting={false}
        failed={false}
      />,
      (c) => c,
      real.name,
    )
    expect(standIn.attributes).toEqual(real.attributes)
  })

  it('gives two pickers in a Field group ids of their own', () => {
    render(
      <Field label="Models" group description="One for each kind of turn.">
        <LazyComboboxStandIn<string>
          items={items}
          trigger={trigger}
          aria-label="Primary model"
          value="small"
          waiting={false}
          failed={false}
        />
        <LazyComboboxStandIn<string>
          items={items}
          trigger={trigger}
          aria-label="Fallback model"
          value="large"
          waiting={false}
          failed={false}
        />
      </Field>,
    )
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
    for (const name of [/^Primary model/, /^Fallback model/]) {
      expect(screen.getByRole('combobox', { name })).toBeInTheDocument()
    }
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

type Owner = { owner: string }

/** A list whose owner filter, a searchable one as a long list of people's, holds a value. */
function OwnerFilter() {
  const view = useListView<Owner>({
    storageKey: 'parity',
    columns: [{ key: 'name', label: 'Name', alwaysVisible: true }],
    filterFields: [
      {
        key: 'owner',
        label: 'Owner',
        kind: 'people',
        searchable: true,
        options: ['alice', 'bob'].map((o) => ({ value: o, label: o })),
        value: (row) => row.owner,
      },
    ],
    defaultFilters: [{ field: 'owner', op: 'is', values: ['alice', 'bob'] }],
  })
  return <ListPage view={view}>{null}</ListPage>
}

const callSites: [name: string, draw: () => ReactNode, button: string | RegExp][] = [
  [
    "a breadcrumb trail's switcher",
    () => (
      <Breadcrumbs
        crumbs={[
          { label: 'Cycles', href: '/cycles' },
          {
            label: 'Cycle 12',
            switcher: {
              items: [
                { label: 'Cycle 12', value: '12' },
                { label: 'Cycle 11', value: '11' },
              ],
              value: '12',
              onValueChange: () => {},
              label: 'Switch cycle',
              placeholder: 'Find a cycle',
            },
          },
        ]}
        heading
      />
    ),
    'Switch cycle Cycle 12',
  ],
  ["a list filter chip's searchable value", () => <OwnerFilter />, /^Value: /],
  [
    "a create dialog's property pill",
    () => (
      <CreateModalSelect
        label="Target"
        value="b"
        items={[
          { label: 'Alpha', value: 'a' },
          { label: 'Beta', value: 'b' },
        ]}
        onValueChange={() => {}}
      />
    ),
    /Target/,
  ],
]

describe('a LazyCombobox where ui draws one', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
  })

  it.each(callSites)(
    'looks and reads the same in %s before its list has loaded as after',
    async (_, draw, button) => {
      const ready = comboboxDownload('held')
      ready.arrive()
      await ready.loader.load()
      const drawOn = (download: typeof ready) => (
        <LazyComboboxLoader value={download.loader}>{draw()}</LazyComboboxLoader>
      )
      const read = () => {
        const element = screen.getByRole('combobox', { name: button })
        let name = ''
        screen.getByRole('combobox', {
          name: (accessible) => {
            name = accessible
            return element === screen.queryByRole('combobox', { name: accessible })
          },
        })
        return { name, text: element.textContent, attributes: attributesOf(element) }
      }

      render(drawOn(ready))
      const loaded = read()
      cleanup()
      render(drawOn(comboboxDownload('held')))
      const before = read()
      cleanup()

      expect(before).toEqual(loaded)
    },
  )
})
