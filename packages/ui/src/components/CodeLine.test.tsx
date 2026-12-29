// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { CodeLine } from './CodeLine'

describe('CodeLine', () => {
  it('draws each token in its color and style', () => {
    const { container } = render(
      <CodeLine
        text="const s = x"
        tokens={[
          { content: 'const', color: 'red', fontWeight: 'bold', textDecoration: 'underline' },
          { content: ' s = ' },
          { content: 'x', color: 'blue', fontStyle: 'italic', textDecoration: 'line-through' },
        ]}
        numbered={false}
        wrap={false}
      />,
    )
    const [keyword, plain, value] = [...container.querySelectorAll<HTMLElement>('span span span')]
    expect(keyword?.style).toMatchObject({
      color: 'red',
      fontWeight: 'bold',
      textDecoration: 'underline',
    })
    expect(keyword?.style.fontStyle).toBe('')
    expect(plain?.getAttribute('style')).toBeNull()
    expect(value?.style).toMatchObject({
      color: 'blue',
      fontStyle: 'italic',
      textDecoration: 'line-through',
    })
  })
})
