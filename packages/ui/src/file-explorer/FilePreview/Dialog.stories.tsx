import type { Meta, StoryObj } from '@storybook/react-vite'
import { type ComponentProps, useState } from 'react'
import { expect, screen, waitFor } from 'storybook/test'
import { Button } from '../../components/Button'
import { FilePreviewDialog } from './Dialog'

const SOURCE = Array.from({ length: 120 }, (_, i) =>
  i % 6 === 0 ? `// Step ${i / 6 + 1}` : `run(${i + 1})`,
).join('\n')

const GUIDE = [
  '# Guide',
  ...Array.from(
    { length: 12 },
    (_, i) => `## Step ${i + 1}\n\n${'Read the notes before you start. '.repeat(12)}`,
  ),
].join('\n\n')

function located(text: string) {
  return async () => ({
    url: URL.createObjectURL(new Blob([text], { type: 'text/plain' })),
    size: new Blob([text]).size,
  })
}

type Props = ComponentProps<typeof FilePreviewDialog>

function Opened(props: Omit<Props, 'onClose' | 'onDownload'>) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open {props.name}</Button>
      {open && (
        <FilePreviewDialog {...props} onDownload={() => {}} onClose={() => setOpen(false)} />
      )}
    </>
  )
}

const meta: Meta<typeof Opened> = {
  title: 'UI/FilePreviewDialog',
  component: Opened,
  parameters: {
    docs: {
      description: {
        component:
          "The file explorer's preview for one file a host names, such as one a message links to.",
      },
    },
  },
  argTypes: {
    lines: { control: 'object' },
    heading: { control: 'text' },
    transferLimitBytes: { control: 'number' },
    limits: { control: 'object' },
    contentType: { control: 'text' },
    locate: { control: false },
    errorMessage: { control: false },
    markdownComponents: { control: false },
  },
}
export default meta

type Story = StoryObj<typeof Opened>

export const SourceAtLines: Story = {
  args: {
    name: 'steps.js',
    path: 'src/steps.js',
    locate: located(SOURCE),
    lines: { start: 61, end: 66 },
  },
}

export const MarkdownAtHeading: Story = {
  args: { name: 'guide.md', path: 'docs/guide.md', locate: located(GUIDE), heading: 'step-8' },
}

export const Table: Story = {
  args: {
    name: 'budget.csv',
    path: 'budget.csv',
    locate: located('Item,Quantity,Amount\nLaptop,2,"$9,000.00"\nDisplay,1,"$1,500.00"\n'),
  },
}

export const DownloadOnly: Story = {
  args: { name: 'budget.xlsx', path: 'budget.xlsx', locate: located('spreadsheet') },
  play: async () => {
    await expect(
      await screen.findByRole('button', { name: 'Download instead' }),
    ).toBeInTheDocument()
  },
}

export const TooLargeToTransfer: Story = {
  args: {
    name: 'budget.xlsx',
    path: 'budget.xlsx',
    locate: located('spreadsheet'),
    transferLimitBytes: 4,
  },
  play: async () => {
    await waitFor(() => expect(screen.getByRole('button', { name: /4 B/ })).toBeDisabled())
  },
}

export const Refused: Story = {
  args: {
    name: 'notes.txt',
    path: 'notes.txt',
    locate: async () => {
      throw new Error('refused')
    },
    errorMessage: () => "This file isn't shared with you.",
  },
  play: async () => {
    await expect(await screen.findByText("This file isn't shared with you.")).toBeInTheDocument()
  },
}
