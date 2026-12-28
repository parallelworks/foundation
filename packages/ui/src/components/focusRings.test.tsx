// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { AccessDrawer } from '../access'
import { ALL_PRINCIPALS, GRANTS, RESOURCE, ROLES } from '../test/access'
import { Disclosure } from './Disclosure'
import { Section } from './Section'
import { TabPanel, Tabs } from './Tabs'

// Tailwind's outline-none sets the outline style variable to none, which focus-visible:outline-2
// then reads, so a class list with both draws no focus ring at all.
function drawsFocusRing(el: Element) {
  const classes = el.className.split(/\s+/)
  return (
    classes.includes('focus-visible:outline-2') &&
    classes.includes('focus-visible:outline-(--theme-focus)') &&
    !classes.includes('outline-none')
  )
}

describe('focus rings', () => {
  it('outlines a focused tab and its panel in the focus color', () => {
    render(
      <Tabs
        label="Resource"
        items={[
          { value: 'overview', label: 'Overview' },
          { value: 'settings', label: 'Settings' },
        ]}
        defaultValue="overview"
      >
        <TabPanel value="overview">Overview panel</TabPanel>
        <TabPanel value="settings">Settings panel</TabPanel>
      </Tabs>,
    )
    expect(drawsFocusRing(screen.getByRole('tab', { name: 'Overview' }))).toBe(true)
    expect(drawsFocusRing(screen.getByRole('tabpanel'))).toBe(true)
  })

  it('outlines a focused disclosure summary in the focus color', () => {
    render(<Disclosure summary="Arguments">the args</Disclosure>)
    expect(drawsFocusRing(screen.getByRole('button', { name: 'Arguments' }))).toBe(true)
  })

  it('outlines a focused section title in the focus color', () => {
    render(<Section title="Network">content</Section>)
    expect(drawsFocusRing(screen.getByRole('button', { name: 'Network' }))).toBe(true)
  })

  it('outlines a focused access drawer section in the focus color', () => {
    render(
      <AccessDrawer
        open
        onClose={() => {}}
        resourceName={RESOURCE}
        roles={ROLES}
        principals={ALL_PRINCIPALS}
        grants={GRANTS}
      />,
    )
    expect(drawsFocusRing(screen.getByRole('button', { name: /^analytics-admins/ }))).toBe(true)
  })

  it('outlines a focused row of a one-role access drawer in the focus color', () => {
    render(
      <AccessDrawer
        open
        onClose={() => {}}
        resourceName={RESOURCE}
        roles={ROLES}
        principals={ALL_PRINCIPALS}
        grants={GRANTS}
        singleRole
      />,
    )
    const rows = [...document.querySelectorAll('[id][tabindex="-1"]')].filter((el) =>
      el.className.includes('focus-visible:-outline-offset-2'),
    )
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(drawsFocusRing(row)).toBe(true)
  })
})
