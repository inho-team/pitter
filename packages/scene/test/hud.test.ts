// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import { Hud } from '../src/hud.js'
import { Network } from '../src/network.js'
import { Ride } from '../src/ride.js'
import { emptyPlace } from '../src/types.js'
import { World } from '../src/world.js'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
  document.head.replaceChildren()
  document.body.classList.remove('shot')
})

test('a roadless capture keeps attribution and hides navigation without a map', () => {
  const world = new World(emptyPlace())
  const hud = new Hud({ world, title: 'Winter', lang: 'en', credits: ['Map', 'Photo'], shot: true, onLeave: vi.fn() })
  const ride = new Ride(world, new Network(world.data), () => [])
  ride.home()
  hud.drawPlace(ride)
  hud.drawMap(ride)
  expect(document.body.classList.contains('shot')).toBe(true)
  expect(document.querySelector('#credit')?.textContent).toBe('Map · Photo')
  expect(document.querySelector('#place b')?.textContent).toBe('Winter')
  expect(document.querySelector('#map')?.hasAttribute('hidden')).toBe(true)
  expect(document.querySelector('#menu button')?.hasAttribute('hidden')).toBe(true)
})

test('map follows the rider and manual controls take over from automatic riding', () => {
  const data = emptyPlace()
  data.roads.push({
    name: 'Main Street',
    cls: 'primary',
    lanes: 2,
    w: 8,
    oneway: false,
    a: 1,
    b: 2,
    pts: [
      [-50, 0],
      [50, 0],
    ],
  })
  data.areas.push({
    kind: 'water',
    ring: [
      [1, 10],
      [2, 10],
      [2, 20],
    ],
  })
  data.buildings.push({
    type: 'office',
    h: 12,
    guessed: false,
    ring: [
      [4, 10],
      [8, 10],
      [8, 15],
    ],
    holes: [],
  })
  // Record the map projection without a native canvas implementation.
  const context = {
    lineTo: vi.fn(),
    beginPath: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
  }
  const canvas: { getContext(id: string): object | null } = HTMLCanvasElement.prototype
  vi.spyOn(canvas, 'getContext').mockReturnValue(context)
  const world = new World(data)
  const ride = new Ride(world, new Network(data), () => [])
  ride.home({ x: 10, z: 2, heading: 90 })
  const onLeave = vi.fn()
  const hud = new Hud({ world, title: 'Winter', lang: 'ko', credits: [], shot: false, onLeave })
  hud.bind(ride)
  hud.drawPlace(ride)
  expect(document.querySelector('#place b')?.textContent).toBe('Main Street')
  expect(context.lineTo).toHaveBeenCalledWith(-50, 0)
  expect(context.lineTo).toHaveBeenCalledWith(50, 0)
  hud.drawMap(ride)
  expect(context.rotate).toHaveBeenCalledWith(-Math.PI / 2)
  expect(context.drawImage).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), -510, -502, 1000, 1000)
  const [auto, drone] = document.querySelectorAll<HTMLButtonElement>('#menu button')
  const forward = document.querySelector<HTMLButtonElement>('[data-k="KeyW"]')!
  const key = (code: string, type = 'keydown') =>
    window.dispatchEvent(new KeyboardEvent(type, { code, cancelable: true }))
  auto.click()
  expect(ride.auto).toBe(true)
  expect(auto.getAttribute('aria-pressed')).toBe('true')
  expect(key('ArrowUp')).toBe(false)
  expect(ride.auto).toBe(false)
  expect(forward.classList.contains('on')).toBe(true)
  expect(hud.held.has('KeyW')).toBe(true)
  key('ArrowUp', 'keyup')
  expect(hud.held.size).toBe(0)
  key('KeyF')
  hud.drawPlace(ride)
  expect(drone.getAttribute('aria-pressed')).toBe('true')
  expect(document.querySelector('#place span')?.textContent).toContain('높이 38m')
  drone.click()
  expect(ride.drone).toBe(false)
  const pointer = (target: HTMLElement, type: string) =>
    target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, movementX: 20, movementY: 0 }))
  for (const target of [forward, hud.canvas]) target.setPointerCapture = vi.fn()
  pointer(hud.canvas, 'pointerdown')
  pointer(hud.canvas, 'pointermove')
  expect(ride.look).toBeCloseTo(-0.064)
  pointer(hud.canvas, 'pointercancel')
  pointer(hud.canvas, 'pointermove')
  expect(ride.look).toBeCloseTo(-0.064)
  pointer(forward, 'pointerdown')
  expect(hud.held.has('KeyW')).toBe(true)
  pointer(forward, 'pointerup')
  expect(hud.held.size).toBe(0)
  key('KeyA')
  window.dispatchEvent(new Event('blur'))
  expect(hud.held.size).toBe(0)
  key('KeyS')
  key('Escape')
  expect(hud.held.size).toBe(0)
  expect(onLeave).toHaveBeenCalledOnce()
})
