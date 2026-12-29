// @vitest-environment jsdom
import { createGlide, springStep } from './glide'

const reduced = vi.hoisted(() => ({ on: false }))
vi.mock('../../reducedMotion', () => ({ prefersReducedMotion: () => reduced.on }))

let frames: FrameRequestCallback[] = []
let now = 0

/** Runs the frames asked for so far, `ms` after the last. */
function frame(ms = 16) {
  now += ms
  for (const run of frames.splice(0)) {
    run(now)
  }
}

function setup() {
  const floor = document.createElement('div')
  const rows = floor.appendChild(document.createElement('div'))
  const onRest = vi.fn()
  return { floor, rows, onRest, glide: createGlide(() => rows, onRest) }
}

beforeEach(() => {
  frames = []
  now = 0
  reduced.on = false
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run))
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = []
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('springStep', () => {
  it('lands in one long frame where many short ones do', () => {
    let at = { offset: 200, velocity: 0 }
    for (let i = 0; i < 10; i++) {
      at = springStep(at.offset, at.velocity, 16)
    }
    const once = springStep(200, 0, 160)
    expect(at.offset).toBeCloseTo(once.offset, 6)
    expect(at.velocity).toBeCloseTo(once.velocity, 6)
  })
})

describe('createGlide', () => {
  it('starts the rows where they were and brings them to rest without passing it', () => {
    const { floor, rows, onRest, glide } = setup()
    glide.by(120)
    expect(rows.style.transform).toBe('translateY(120px)')
    expect(floor.style.overflowY).toBe('clip')

    let last = glide.offset()
    for (let i = 0; i < 60 && frames.length > 0; i++) {
      frame()
      expect(glide.offset()).toBeLessThanOrEqual(last)
      expect(glide.offset()).toBeGreaterThanOrEqual(0)
      last = glide.offset()
    }
    expect(rows.style.transform).toBe('')
    expect(floor.style.overflowY).toBe('')
    expect(onRest).toHaveBeenCalledTimes(1)
  })

  it('carries on at its speed when the rows move again on the way', () => {
    const { glide } = setup()
    glide.by(100)
    frame(60)
    const before = glide.offset()
    frame(1)
    const speed = before - glide.offset()
    const joined = glide.offset()
    glide.by(40)
    expect(glide.offset()).toBeCloseTo(joined + 40)
    frame(1)
    expect(joined + 40 - glide.offset()).toBeGreaterThanOrEqual(speed)
  })

  it('falls no further behind than asked, and never jerks rows already further', () => {
    const { glide } = setup()
    for (let i = 0; i < 10; i++) {
      glide.by(60, 96)
    }
    expect(glide.offset()).toBe(96)
    glide.stop()
    glide.by(290)
    glide.by(24, 96)
    expect(glide.offset()).toBe(290)
  })

  it('puts the rows in their place while the page is hidden, as no frame would bring them there', () => {
    const { rows, glide } = setup()
    glide.by(60)
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    glide.by(60)
    expect(rows.style.transform).toBe('')
    expect(frames).toEqual([])
  })

  it('leaves the rows in their place for a reader who asks for less motion', () => {
    reduced.on = true
    const { rows, glide } = setup()
    glide.by(120)
    expect(rows.style.transform).toBe('')
    expect(frames).toEqual([])
  })

  it('puts the rows in their place at once when stopped', () => {
    const { rows, glide } = setup()
    glide.by(120)
    glide.stop()
    expect(rows.style.transform).toBe('')
    expect(frames).toEqual([])
  })
})
