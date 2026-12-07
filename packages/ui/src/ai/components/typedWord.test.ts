import { replaceTyped } from './typedWord'

describe('replaceTyped', () => {
  it('replaces what was typed with the word and a space', () => {
    expect(replaceTyped('look :ey', 5, 8, '👀')).toEqual({
      text: 'look 👀 ',
      caret: 'look 👀 '.length,
    })
  })

  it('keeps what follows the caret, and adds no second space', () => {
    expect(replaceTyped('look :ey later', 5, 8, '👀')).toEqual({
      text: 'look 👀 later',
      caret: 'look 👀'.length,
    })
  })
})
