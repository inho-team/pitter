// Historical Orca (MIT) frame attribution is retained in packages/core-runtime/PORTS.md.
import type { Size } from './device-input.js'

export type DeviceFrameKind = 'phone' | 'tablet'
export type DeviceFrame = {
  kind: DeviceFrameKind
  screen: Size
  bezel: number
  outerRadius: number
  innerRadius: number
  button: number
}

export function deviceFrameKind(name: string, screen: Size): DeviceFrameKind {
  if (/ipad|tablet|pixel[ _-]c\b|galaxy[ _-]tab/i.test(name)) return 'tablet'
  if (/iphone|phone/i.test(name)) return 'phone'
  const short = Math.min(screen.width, screen.height)
  return short > 0 && Math.max(screen.width, screen.height) / short < 1.6 ? 'tablet' : 'phone'
}

export function fitDeviceFrame(box: Size, aspect: Size, kind: DeviceFrameKind): DeviceFrame {
  const width = Math.max(0, box.width),
    height = Math.max(0, box.height)
  const phone = kind === 'phone'
  const scale = Math.min(1, width / 280, height / 280)
  const button = phone ? 3 * scale : 0
  const bezel = (phone ? 10 : 13) * scale
  const ratio = aspect.width > 0 && aspect.height > 0 ? aspect.width / aspect.height : phone ? 9 / 19.5 : 0.75
  const availableWidth = width - 2 * (button + bezel)
  const availableHeight = height - 2 * bezel
  const screen =
    availableWidth < availableHeight * ratio
      ? { width: availableWidth, height: availableWidth / ratio }
      : { width: availableHeight * ratio, height: availableHeight }
  const innerRadius = Math.min(phone ? 42 : 18, Math.min(screen.width, screen.height) * (phone ? 0.11 : 0.04))
  return { kind, screen, bezel, button, innerRadius, outerRadius: innerRadius + bezel }
}
