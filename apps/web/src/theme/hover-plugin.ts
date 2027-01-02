import type { CSSOptions, Plugin } from 'vite'

type Accepted = NonNullable<Exclude<NonNullable<CSSOptions['postcss']>, string>['plugins']>[number]
type PostcssPlugin = Extract<Accepted, { postcssPlugin: string }>

/** These rules show or hide a control. A tap has to reveal it, so they stay as written. */
const REVEALS = /^(opacity|visibility|display|pointer-events|mask-image)$/

/** Removes every `:not(...)`, whose `:hover` styles the state without a pointer. */
function withoutNot(selector: string): string {
  const at = selector.indexOf(':not(')
  if (at < 0) return selector
  let end = at + 5
  for (let depth = 1; depth && end < selector.length; end++)
    depth += selector[end] === '(' ? 1 : selector[end] === ')' ? -1 : 0
  return selector.slice(0, at) + withoutNot(selector.slice(end))
}
const hovers = (selector: string) => withoutNot(selector).includes(':hover')

/** `a:is(:hover, :focus-visible)` also applies without a pointer, as `a:is(:focus-visible)`. */
function withoutHover(selector: string): string | undefined {
  const rest = selector.replace(/:is\(([^()]*)\)/g, (all, list: string) => {
    const kept = list.split(',').filter((x) => !x.includes(':hover'))
    return kept.length ? `:is(${kept.join(',').trim()})` : all
  })
  return hovers(rest) ? undefined : rest
}

/**
 * A touch screen keeps `:hover` on the last element that was tapped. Apply hover styles only with a pointer that can
 * hover, and show them on touch only while the finger is down.
 */
export const hoverGate: PostcssPlugin = {
  postcssPlugin: 'pitter-hover-gate',
  Once(root, { AtRule }) {
    root.walkRules(/:hover/, (rule) => {
      for (let up = rule.parent; up && up.type !== 'root'; up = up.parent as typeof up)
        if (up.type === 'atrule' && 'params' in up && String(up.params).includes('hover')) return
      const gated = rule.selectors.filter(hovers)
      if (!gated.length || rule.some((node) => node.type === 'decl' && REVEALS.test(node.prop))) return
      const always = rule.selectors.flatMap((x) => (hovers(x) ? (withoutHover(x) ?? []) : x))
      const media = (params: string, selectors: string[]) => {
        const at = new AtRule({ name: 'media', params, source: rule.source })
        at.append(rule.clone({ selectors }))
        return at
      }
      const pressed = gated.map((x) => x.replaceAll(':hover', ':active'))
      rule.after(media('(hover: none)', pressed))
      rule.after(media('(hover: hover)', gated))
      if (always.length) rule.selectors = always
      else rule.remove()
    })
  },
}

export const hoverPlugin = (): Plugin => ({
  name: 'pitter-hover-gate',
  config: () => ({ css: { postcss: { plugins: [hoverGate] } } }),
})
