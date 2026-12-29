import type { Meta, StoryObj } from '@storybook/react-vite'
import { makeStaticAdapter, StoryChat } from '../stories/harness'
import ShareDialog, { ShareDialogStandIn } from './ShareDialog'

const meta: Meta = {
  title: 'Chat/Share dialog',
  component: ShareDialog,
  parameters: { layout: 'centered' },
}

export default meta

export const Open: StoryObj = {
  render: () => (
    <StoryChat adapter={makeStaticAdapter({ sharing: true })} conversationId="conv-1">
      <ShareDialog conversationId="conv-1" isOpen onClose={() => console.info('[close]')} />
    </StoryChat>
  ),
}

/** Opened before its code has downloaded. */
export const Loading: StoryObj = {
  render: () => (
    <StoryChat adapter={makeStaticAdapter({ sharing: true })} conversationId="conv-1">
      <ShareDialogStandIn isOpen onClose={() => console.info('[close]')} />
    </StoryChat>
  ),
}

/** Its code failed to download: it says so, with Retry in place of Save. */
export const DownloadFailed: StoryObj = {
  render: () => (
    <StoryChat adapter={makeStaticAdapter({ sharing: true })} conversationId="conv-1">
      <ShareDialogStandIn
        isOpen
        onClose={() => console.info('[close]')}
        onRetry={() => console.info('[retry]')}
      />
    </StoryChat>
  ),
}
