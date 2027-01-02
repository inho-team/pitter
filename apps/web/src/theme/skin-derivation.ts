import { mixColor, readableColor, type SkinColors, type SkinPalette } from '@pitter/protocol'

/** Composite the tint before measuring contrast. These tokens are opaque even on nested surfaces. */
export function tints(c: SkinColors, p: SkinPalette, dark: boolean) {
  const tint = (swatch: string, alpha: number) => mixColor(c.canvas, swatch, alpha)
  const tag = (swatch: string) => tint(swatch, dark ? 0.23 : 0.12)
  return {
    '--redbg': tint(p.warning, dark ? 0.23 : 0.14),
    '--redrow': tint(p.warning, dark ? 0.15 : 0.09),
    '--tagblue': tag(p.blue),
    '--taggreen': tag(p.green),
    '--tagamber': tag(p.yellow),
    '--tagpurple': tag(p.purple),
    '--amberbg': tint(p.yellow, dark ? 0.18 : 0.12),
    '--amberrow': tint(p.yellow, dark ? 0.13 : 0.06),
  }
}

export function navigation(c: SkinColors, p: SkinPalette) {
  const { brandBar: bar, brandSide: side, brandInk: ink, brandOn: on } = c
  const hover = mixColor(side, ink, 0.09)
  const active = mixColor(side, ink, 0.14)
  const sideGrounds = [side, hover, active]
  const field = mixColor(bar, on, 0.12)
  return {
    '--brand-hover': hover,
    '--brand-active': active,
    '--brand-need': readableColor(p.warning, sideGrounds, 3),
    '--brand-work': readableColor(p.ansi.blue[1], sideGrounds, 3),
    '--brand-done': readableColor(p.ansi.green[1], sideGrounds, 3),
    '--brand-bar': bar,
    '--brand-side': side,
    '--brand-line': mixColor(bar, on, 0.12),
    '--brand-selected': c.brandSelected,
    '--brand-on': readableColor(on, [bar, c.brandSelected, field, mixColor(bar, on, 0.1)]),
    '--brand-placeholder': readableColor(mixColor(bar, on, 0.85), [field]),
    '--brand-ink': readableColor(ink, [...sideGrounds, bar]),
    '--brand-muted': readableColor(c.brandMuted, [...sideGrounds, bar]),
  }
}
