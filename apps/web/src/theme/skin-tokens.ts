import { mixColor, readableColor, skinPalette, SKIN_COLORS, SKINS, type Skin } from '@pitter/protocol'
import { navigation, tints } from './skin-derivation.js'

type Theme = 'dark' | 'light'

export function skinTokens(skin: Skin, theme: Theme): Record<`--${string}`, string> {
  const c = SKIN_COLORS[skin][theme]
  const p = skinPalette(skin, theme)
  const ink = (ratio: number) => mixColor(c.canvas, c.strong, ratio)
  const over = (ratio: number) => mixColor(c.deep, c.strong, ratio)
  const dark = theme === 'dark'
  const surfaces = {
    '--bg': c.canvas,
    '--deep': c.deep,
    '--deep-raised': over(dark ? 0.055 : 0.04),
    '--deep-active': over(dark ? 0.15 : 0.05),
    '--panel': c.raised === c.deep && !dark ? mixColor(c.canvas, c.control, 0.5) : c.raised,
    '--surface': c.card,
    '--hover': ink(0.075),
    '--active': c.control,
    '--menu': dark ? ink(0.06) : c.card,
    '--taggray': ink(dark ? 0.14 : 0.062),
    '--pick': ink(dark ? 0.14 : 0.08),
    ...tints(c, p, dark),
  }
  const grounds = Object.values(surfaces)
  // Everything that a field or an outline button sits on: panes, rows and notices.
  const controlGrounds = (
    ['--bg', '--panel', '--menu', '--surface', '--hover', '--active', '--redbg', '--amberbg'] as const
  ).map((name) => surfaces[name])
  const warning = p.caution
  const warningGrounds = grounds.map((ground) => mixColor(ground, warning, 0.1))
  const text = (color: string) => readableColor(color, grounds)
  return {
    ...surfaces,
    '--deep-line': over(dark ? 0.08 : 0.105),
    '--line': c.lineSubtle,
    '--line2': ink(0.155),
    '--line3': ink(0.19),
    '--line4': ink(0.27),
    '--ui-line': readableColor(ink(0.38), controlGrounds, 3),
    '--text': text(c.strong),
    '--text2': text(c.body),
    '--text3': text(ink(0.835)),
    '--text4': text(ink(0.765)),
    '--muted': text(c.muted),
    '--muted2': text(mixColor(c.canvas, c.muted, 0.86)),
    '--muted3': text(mixColor(c.canvas, c.muted, 0.77)),
    '--skin-accent': text(c.accentText),
    '--skin-accent-fill': c.accentFill,
    '--skin-accent-on': c.accentOn,
    '--green': text(p.green),
    '--blue': text(p.blue),
    '--purple': text(p.purple),
    '--hash': text(p.yellow),
    '--redtext': text(p.red),
    '--ref': text(p.ref),
    '--engc': text(p.engine),
    '--pane-warning': warning,
    '--pane-warning-text': readableColor(dark ? warning : mixColor(warning, '#0a0a0a', 0.3), warningGrounds),
    '--pane-warning-dot': readableColor(warning, warningGrounds, 3),
    '--need': readableColor(p.warning, grounds, 3),
    '--idle-dot': readableColor(ink(0.38), grounds, 3),
    // A filled button that cannot be pressed turns neutral. Fading the accent would make its label unreadable.
    '--btn-disabled-bg': c.control,
    '--btn-disabled-fg': readableColor(ink(0.4), [c.control]),
    '--badge-fill': p.danger,
    '--badge-on': readableColor(p.ansi.white[1], [p.danger]),
    ...navigation(c, p),
  }
}

/** skins.css의 내용. 고치면 `pnpm --filter @pitter/web build:skins`로 다시 만든다. */
export function skinsCss(): string {
  const block = (selector: string, skin: Skin, theme: Theme, keep: (name: string) => boolean) =>
    `${selector} {\n${Object.entries(skinTokens(skin, theme))
      .filter(([name]) => keep(name))
      .map(([name, value]) => `  ${name}: ${value};\n`)
      .join('')}}\n`
  const isNavigation = (name: string) => name.startsWith('--brand-')
  const accent = (name: string) => name.startsWith('--skin-accent')
  // .kr에도 거는 색은 뿌리와 같은 자리마다 건다. 뒤에 오는 스킨이 기본 스킨을 덮는다.
  const both = (root: string, skin: Skin, keep: (name: string) => boolean) =>
    block(`${root},\n${root} .kr`, skin, 'dark', keep) +
    block(`${root}.light,\n${root}.light .kr,\n${root} .kr.light`, skin, 'light', keep)
  const root = ':where(:root)'
  return (
    '/* scripts/build-skins.ts가 만든다. 직접 고치지 않는다. 값은 packages/protocol/src/skins.ts에 있다. */\n' +
    both(root, SKINS[0], (name) => !isNavigation(name)) +
    SKINS.map((skin, i) => {
      // Zero specificity, so the skins that follow still win in the light theme.
      if (i === 0)
        return block(root, skin, 'dark', isNavigation) + block(':where(:root.light)', skin, 'light', isNavigation)
      const at = `:where(:root[data-skin='${skin}'])`
      return block(at, skin, 'dark', isNavigation) + both(at, skin, accent)
    }).join('')
  )
}
