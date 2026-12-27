import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { Timeline } from '../src/studio/Timeline.js'

function setup() {
  const scenes = ['map', 'card', 'photo', 'title'].map((kind, start) => ({ kind, start, end: start + 1 }))
  const project = {
    episode: 'episode.json',
    revision: 'a',
    seq: 1,
    draft: false,
    canUndo: false,
    fps: 30,
    totalSecs: 4,
    scenes,
    lines: scenes.slice(0, 3).map(({ start, end }) => ({ start, end, id: String(start), narration: 'line' })),
    pending: [],
    history: [],
    cursors: ['Ada', 'Sam'].map((actor) => ({ actor, at: 1.2, updatedAt: Date.now() })),
  }
  const props = { project, at: 0, seek: vi.fn(), move: vi.fn(), busy: false }
  const view = render(<Timeline {...props} />)
  return { ...props, ...view }
}

test('keyboard moves use final indexes, keep the closing title fixed and preserve seek', () => {
  const { move, seek, rerender, project } = setup()
  const first = screen.getByText('1 · map')
  const last = screen.getByText('3 · photo')
  const title = screen.getByText('4 · title')
  const right = { key: 'ArrowRight', altKey: true }
  fireEvent.keyDown(first, right)
  fireEvent.keyDown(last, right)
  fireEvent.keyDown(title, { key: 'ArrowLeft', altKey: true })
  fireEvent.click(title)
  expect(seek).toHaveBeenCalledWith(3)
  expect(move.mock.calls).toEqual([[0, 1]])
  rerender(<Timeline project={project} at={0} seek={seek} move={move} busy />)
  fireEvent.keyDown(first, right)
  expect(move).toHaveBeenCalledTimes(1)
})

test('coincident agent positions have separate named controls that seek', () => {
  const { seek } = setup()
  for (const actor of ['Ada', 'Sam']) fireEvent.click(screen.getByRole('button', { name: new RegExp(actor) }))
  expect(seek.mock.calls).toEqual([[1.2], [1.2]])
})

test('touch drag scrolls at the edge, previews the last movable slot and suppresses the generated click', () => {
  const { move, seek } = setup()
  const first = screen.getByText('1 · map')
  const track = first.parentElement!
  const scroll = track.closest<HTMLElement>('.st-scroll')!
  first.setPointerCapture = vi.fn()
  track.getBoundingClientRect = () => new DOMRect(0, 0, 400, 40)
  scroll.getBoundingClientRect = () => new DOMRect(0, 0, 350, 160)
  const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0 }
  fireEvent.pointerDown(first, { ...pointer, clientX: 50 })
  fireEvent.pointerMove(first, { ...pointer, clientX: 340 })
  expect(scroll.scrollLeft).toBeGreaterThan(0)
  expect(track.querySelector<HTMLElement>('.st-drop')?.style.left).toBe('75%')
  fireEvent.pointerUp(first, { ...pointer, clientX: 340 })
  fireEvent.click(first, { detail: 1 })
  expect(seek).not.toHaveBeenCalled()
  expect(move.mock.calls).toEqual([[0, 2]])
  expect(track.querySelector('.st-drop')).toBeNull()
})

test('a proposal arriving during a drag cancels it and locks ordering while retaining navigation', () => {
  const { move, seek, project, rerender } = setup()
  const first = screen.getByText('1 · map')
  first.setPointerCapture = vi.fn()
  const pointer = { pointerId: 1, isPrimary: true, button: 0 }
  fireEvent.pointerDown(first, { ...pointer, clientX: 50 })
  const pending = [
    { id: 'p', actor: 'Kim', edit: { target: 'scene', index: 0, field: 'heading', value: 'updated' } as const },
  ]
  rerender(<Timeline project={{ ...project, pending }} at={0} seek={seek} move={move} busy={false} />)
  fireEvent.pointerUp(first, { ...pointer, clientX: 280 })
  fireEvent.keyDown(first, { key: 'ArrowRight', altKey: true })
  fireEvent.click(screen.getByText('2 · card'))
  expect(move).not.toHaveBeenCalled()
  expect(seek).toHaveBeenCalledWith(1)
})
