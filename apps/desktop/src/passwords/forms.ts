import { parseForm, type Field, type Parsed } from './fields.js'
import type { Form } from './messages.js'
export type Root = HTMLFormElement | Document
export type DomField = Field & { input: HTMLInputElement }
export type Found = { root: Root; key: string; parsed: Parsed<DomField> }
export const parentOf = (node: Node): Node | null => (node instanceof ShadowRoot ? node.host : node.parentNode)
export function rootOf(e: Element): Root {
  if ((e instanceof HTMLInputElement || e instanceof HTMLButtonElement) && e.form) return e.form
  for (let node: Node | null = e; node; node = parentOf(node)) if (node instanceof HTMLFormElement) return node
  return document
}
export const inputOf = (e: Event) =>
  e.composedPath().find((item): item is HTMLInputElement => item instanceof HTMLInputElement)
export function isShown(e: Element) {
  if (!e.isConnected || e.matches(':disabled')) return false
  const r = e.getBoundingClientRect()
  if (r.width <= 1 || r.height <= 1) return false
  let opacity = 1
  for (let n: Node | null = e; n; n = parentOf(n)) {
    if (!(n instanceof Element)) continue
    const css = getComputedStyle(n)
    opacity *= Number(css.opacity || 1)
    if (n.hasAttribute('inert') || css.display === 'none' || /hidden|collapse/.test(css.visibility) || opacity < 0.1)
      return false
  }
  return true
}
export function createTokens<T extends object>() {
  const ids = new WeakMap<T, string>()
  return (item: T) => {
    let id = ids.get(item)
    if (!id) {
      id = crypto.randomUUID()
      ids.set(item, id)
    }
    return id
  }
}
export const fieldsOf = (f: Found) =>
  [f.parsed.username, f.parsed.password, f.parsed.newPassword, f.parsed.confirm].filter((d): d is DomField => !!d)
export function createScanner(valueOf: (i: HTMLInputElement) => string) {
  const secrets = new WeakSet<HTMLInputElement>()
  const key = createTokens<Root>()
  function findShadows(root: ParentNode): ShadowRoot[] {
    const list: ShadowRoot[] = []
    for (const node of root.querySelectorAll('*'))
      if (node.shadowRoot) list.push(node.shadowRoot, ...findShadows(node.shadowRoot))
    return list
  }
  function scan() {
    const forms = new Map<Root, DomField[]>()
    for (const tree of [document, ...findShadows(document)]) {
      for (const input of tree.querySelectorAll('input')) {
        if (input.type === 'password') secrets.add(input)
        if (!isShown(input)) continue
        const root = rootOf(input)
        const fields = forms.get(root) ?? []
        fields.push({
          input,
          type: input.type,
          secret: secrets.has(input),
          name: input.name,
          id: input.id,
          autocomplete: input.autocomplete,
          placeholder: input.placeholder,
          aria: input.getAttribute('aria-label') ?? '',
          label: Array.from(input.labels ?? [], (l) => l.textContent).join(' '),
          value: valueOf(input),
          visible: true,
        })
        forms.set(root, fields)
      }
    }
    const found: Found[] = []
    for (const [root, fields] of forms) {
      const parsed = parseForm(fields, (root instanceof Document ? root.body : root)?.textContent?.slice(0, 4096) ?? '')
      if (parsed) found.push({ parsed, root, key: key(root) })
    }
    return found
  }
  function summary(f: Found): Form {
    const name = (d: DomField | null) => d?.name || d?.id || null
    const action = f.root instanceof HTMLFormElement ? URL.parse(f.root.action) : null
    return {
      form: f.key,
      kind: f.parsed.kind,
      user: name(f.parsed.username),
      pass: name(f.parsed.password ?? f.parsed.newPassword),
      action: action && /^https?:$/.test(action.protocol) ? action.href : null,
    }
  }
  return {
    scan,
    summary,
    findShadows,
    formOf: (input: HTMLInputElement) => scan().find((f) => fieldsOf(f).some((d) => d.input === input)),
  }
}
export type Scanner = ReturnType<typeof createScanner>
