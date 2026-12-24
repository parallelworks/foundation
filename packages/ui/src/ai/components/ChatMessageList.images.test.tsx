// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeReplyStore, makeStaticAdapter, StoryChat } from '../stories/harness'
import type { AttachmentRef, ChatMessage } from '../types'
import ChatMessageList from './ChatMessageList'

const adapter = makeStaticAdapter({ attachments: true })
const previewing = makeStaticAdapter({ attachments: true, previewAttachments: true })

function image(id: string): AttachmentRef {
  return {
    id,
    filename: `${id}.png`,
    contentType: 'image/png',
    size: 100,
    uploadedAt: '2026-01-01T00:00:00Z',
    previewUrl: `data:image/png;base64,${id}`,
  }
}

const sent = (id: string, ...images: string[]): ChatMessage => ({
  id,
  role: 'user',
  content: `Look at ${id}`,
  attachments: images.map(image),
})

const read = (id: string, ...images: string[]): ChatMessage => ({
  id,
  role: 'assistant',
  parts: [
    { kind: 'text', text: `Read ${id}` },
    { kind: 'image', images: images.map(image) },
  ],
})

type ListProps = Partial<Parameters<typeof ChatMessageList>[0]>

function list(messages: ChatMessage[], props: ListProps = {}, host = adapter) {
  return (
    <StoryChat adapter={host}>
      <ChatMessageList messages={messages} allMessages={messages} {...props} />
    </StoryChat>
  )
}

const thumbnail = (name: string) => screen.getByRole('link', { name: `${name}.png` })

async function open(name: string) {
  fireEvent.click(thumbnail(name))
  return screen.findByRole('dialog', { name: `${name}.png` })
}

const press = (key: string) => fireEvent.keyDown(screen.getByRole('dialog'), { key })

function expectShown(name: string, position: string) {
  const dialog = screen.getByRole('dialog', { name: `${name}.png` })
  expect(within(dialog).getByText(position)).toBeInTheDocument()
}

it('steps through the images of every message and call, in the order they show', async () => {
  render(list([sent('m1', 'a'), read('m2', 'b'), sent('m3', 'c', 'd')]))
  await open('a')
  expectShown('a', '1 of 4')
  press('ArrowRight')
  expectShown('b', '2 of 4')
  press('ArrowRight')
  expectShown('c', '3 of 4')
  press('ArrowLeft')
  press('ArrowLeft')
  expectShown('a', '1 of 4')
  press('ArrowLeft')
  expectShown('d', '4 of 4')
})

it('returns focus to the thumbnail it opened from, wherever it stepped to', async () => {
  render(list([sent('m1', 'a'), read('m2', 'b')]))
  await open('a')
  press('ArrowRight')
  press('Escape')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(thumbnail('a')).toHaveFocus()
})

it('reaches images in messages the list has not drawn', async () => {
  const turns = Array.from({ length: 150 }, (_, i) => sent(`t${i}`, ...(i === 0 ? ['first'] : [])))
  render(list([...turns, sent('last', 'z')]))
  expect(screen.queryByRole('link', { name: 'first.png' })).toBeNull()
  await open('z')
  press('ArrowLeft')
  expectShown('first', '1 of 2')
})

it('keeps the image it shows as earlier history arrives and messages follow', async () => {
  const { rerender } = render(list([sent('m2', 'b'), read('m3', 'c')]))
  await open('b')
  rerender(list([sent('m1', 'a'), sent('m2', 'b'), read('m3', 'c'), sent('m4', 'd')]))
  expectShown('b', '2 of 4')
})

it('keeps its zoom as earlier history arrives', async () => {
  const { rerender } = render(list([sent('m2', 'b')]))
  await open('b')
  press('+')
  expect(screen.getByText('125%')).toBeInTheDocument()
  rerender(list([sent('m1', 'a'), sent('m2', 'b')]))
  expect(screen.getByText('125%')).toBeInTheDocument()
})

it('includes the reply being written and the queue, and follows an image into its message', async () => {
  const streamingStore = makeReplyStore()
  streamingStore.set(read('live', 'b'))
  const queuedMessages = [sent('q1', 'c')]
  const { rerender } = render(list([sent('m1', 'a')], { streamingStore, queuedMessages }))
  await open('a')
  press('ArrowRight')
  expectShown('b', '2 of 3')
  act(() => streamingStore.set(read('live', 'b', 'b2')))
  expectShown('b', '2 of 4')
  rerender(list([sent('m1', 'a'), read('m2', 'b', 'b2')], { queuedMessages }))
  expectShown('b', '2 of 4')
})

it('tells two showings of one image apart', async () => {
  render(list([sent('m1', 'a'), read('m2', 'b'), read('m3', 'a')]))
  fireEvent.click(screen.getAllByRole('link', { name: 'a.png' })[1] as HTMLElement)
  await screen.findByRole('dialog')
  expectShown('a', '3 of 3')
})

it('closes when its image leaves the conversation, and stays closed if it returns', async () => {
  const both = [sent('m1', 'a'), sent('m2', 'b')]
  const { rerender } = render(list(both))
  await open('b')
  rerender(list(both.slice(0, 1)))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  rerender(list(both))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('leaves out the images a host opens itself', async () => {
  render(list([sent('m1', 'a'), read('m2', 'b'), read('m3', 'c')], {}, previewing))
  await open('b')
  expectShown('b', '1 of 2')
  press('ArrowRight')
  expectShown('c', '2 of 2')
})
