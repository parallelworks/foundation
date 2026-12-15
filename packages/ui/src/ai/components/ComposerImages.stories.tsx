import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { makeImageAttachments, StoryChat } from '../stories/harness'
import { ComposerImages } from './ComposerImages'
import { ImageUploadProgress } from './ImageUploadProgress'
import MessageAttachments from './MessageAttachments'

const files = makeImageAttachments().slice(0, 2)
const previewUrl = files[0]?.previewUrl ?? ''
const pictures = files.map((file) => ({ ...file, previewUrl }))

function Example({
  images,
  label,
  removeLabel,
  uploadingLabel,
  testId,
  disabled,
  onRemove,
  percentages,
  progressLabel,
  message,
}: {
  images: typeof pictures
  label: string
  removeLabel: string
  uploadingLabel: string
  testId: string
  disabled: boolean
  onRemove: boolean
  percentages: Record<string, number>
  progressLabel: string
  message: boolean
}) {
  const [removed, setRemoved] = useState<string[]>([])
  const shown = images.filter(({ id }) => !removed.includes(id))
  const uploads = new Map(Object.entries(percentages).filter(([id]) => !removed.includes(id)))
  return (
    <StoryChat>
      <ImageUploadProgress
        percentages={uploads}
        label={(id) => `${progressLabel} ${images.find((image) => image.id === id)?.filename}`}
      >
        {message ? (
          <MessageAttachments attachments={shown} />
        ) : (
          <ComposerImages
            images={shown.map(({ id, filename, previewUrl }) => ({
              id,
              name: filename,
              src: previewUrl,
            }))}
            label={label}
            removeLabel={(name) => `${removeLabel} ${name}`}
            uploadingLabel={uploadingLabel}
            testId={testId}
            disabled={disabled}
            onRemove={onRemove ? (id) => setRemoved([...removed, id]) : undefined}
          />
        )}
      </ImageUploadProgress>
    </StoryChat>
  )
}

const meta = {
  title: 'Chat/Composer images',
  component: Example,
  parameters: { layout: 'centered' },
  args: {
    images: pictures,
    label: 'Images to send',
    removeLabel: 'Remove',
    uploadingLabel: 'Uploading…',
    progressLabel: 'Uploading',
    testId: 'previews',
    disabled: false,
    onRemove: true,
    percentages: { 'img-preview': 25, 'img-3': 75 },
    message: false,
  },
  argTypes: {
    images: { control: 'object' },
    percentages: { control: 'object' },
    onRemove: { control: 'boolean' },
  },
} satisfies Meta<typeof Example>
export default meta
type Story = StoryObj<typeof meta>

export const Draft: Story = { args: { percentages: {} } }
export const Uploading: Story = {}
export const Sending: Story = { args: { onRemove: false } }
export const InMessage: Story = { args: { message: true } }
export const WaitingForResponse: Story = {
  args: { percentages: { 'img-preview': 100, 'img-3': 0 }, disabled: true },
}
