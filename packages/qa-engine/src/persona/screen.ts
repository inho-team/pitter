import * as z from 'zod'

/** One node of Playwright's accessibility snapshot. Only these fields are read, so addresses and markup stay behind. */
export type AriaNode = {
  role: string
  name?: string | undefined
  text?: string | undefined
  placeholder?: string | undefined
  ref?: string | undefined
  cursor?: string | undefined
  checked?: boolean | 'mixed' | undefined
  pressed?: boolean | 'mixed' | undefined
  disabled?: boolean | undefined
  expanded?: boolean | undefined
  selected?: boolean | undefined
  required?: boolean | undefined
  invalid?: boolean | string | undefined
  active?: boolean | undefined
  children?: (AriaNode | string)[] | undefined
}
const flag = z.boolean().optional()
const mixed = z.union([z.boolean(), z.literal('mixed')]).optional()
const AriaNode: z.ZodType<AriaNode> = z.object({
  role: z.string(),
  name: z.string().optional(),
  text: z.string().optional(),
  placeholder: z.string().optional(),
  ref: z.string().optional(),
  cursor: z.string().optional(),
  checked: mixed,
  pressed: mixed,
  disabled: flag,
  expanded: flag,
  selected: flag,
  required: flag,
  invalid: z.union([z.boolean(), z.string()]).optional(),
  active: flag,
  get children() {
    return z.array(z.union([z.string(), AriaNode])).optional()
  },
})
export const AriaTree = z.array(AriaNode)

/** What the harness found out about an element: whether something lies over it. Elements out of view are missing. */
export type InView = ReadonlyMap<string, 'free' | 'covered'>
/** An element the persona can choose by its number. */
export type Choice = {
  ref: string
  role: string
  label: string
  /** The label is the accessible name, so a script can find the element by it. */
  named: boolean
}
export type Listing = { text: string; choices: ReadonlyMap<number, Choice> }

const FIELDS = new Set(['textbox', 'searchbox', 'spinbutton', 'combobox'])
const CONTROLS = new Set([
  ...FIELDS,
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'listbox',
  'option',
  'tab',
  'treeitem',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
])
const MAX_TEXT = 300
const MAX_LISTING = 14_000
const PLAIN_ROLES: Record<string, string> = { generic: 'item', img: 'image' }

const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim()
const isControl = (node: AriaNode) => CONTROLS.has(node.role) || node.cursor === 'pointer'
const inside = (node: AriaNode): string =>
  squeeze(
    [node.text ?? '', ...(node.children ?? []).map((c) => (typeof c === 'string' ? c : c.name || inside(c)))].join(' '),
  )
const labelOf = (node: AriaNode) =>
  squeeze(node.name || (FIELDS.has(node.role) ? (node.placeholder ?? '') : inside(node)))
const holdsText = ({ text, children = [] }: AriaNode) => !!text || children.some((child) => typeof child === 'string')
const isShown = (node: AriaNode) => isControl(node) || !!node.name || holdsText(node)

/** Elements whose position must be known before the screen can be described. */
export const refsOf = (nodes: readonly AriaNode[]): string[] =>
  nodes.flatMap((node) => [
    ...(node.ref && isShown(node) ? [node.ref] : []),
    ...refsOf((node.children ?? []).filter((child) => typeof child !== 'string')),
  ])

function states(node: AriaNode, covered: boolean): string {
  const on = (['checked', 'pressed', 'disabled', 'expanded', 'selected', 'required'] as const)
    .filter((name) => node[name])
    .map((name) => (node[name] === 'mixed' ? `partly ${name}` : name))
  if (node.invalid) on.push('marked as wrong')
  if (node.active) on.push('focused')
  if (covered) on.push('behind something else')
  return on.length ? ` (${on.join(', ')})` : ''
}

type Hidden = {
  /** Values of password fields. */
  secrets: ReadonlySet<string>
  /** Address of the checked app. */
  origin: string
}

/** The words of the page, in one line that cannot leave its quotes or imitate the marks around the screen. */
const quoted = (text: string, origin: string) =>
  JSON.stringify(
    squeeze(text)
      .replaceAll(origin, '(address)')
      .replace(/[<>]{3,}/g, '…')
      .slice(0, MAX_TEXT),
  )

/** Describes what is in view, from top to bottom. `numbered` is off for people who cannot point at things. */
export function describeScreen(
  nodes: readonly AriaNode[],
  { inView, hidden, numbered }: { inView: InView; hidden: Hidden; numbered: boolean },
): Listing {
  const lines: string[] = []
  const choices = new Map<number, Choice>()
  const say = (text: string) => quoted(text, hidden.origin)

  function field(node: AriaNode) {
    const value = squeeze(node.text ?? '')
    const hint = node.placeholder && node.name && !value ? ` hint ${say(node.placeholder)}` : ''
    if (!value) return `${hint} empty`
    return ` containing ${hidden.secrets.has(node.text ?? '') ? 'hidden characters' : say(value)}`
  }
  function line(node: AriaNode, covered: boolean) {
    const role = PLAIN_ROLES[node.role] ?? node.role
    const label = labelOf(node)
    let number = ''
    if (numbered && isControl(node) && node.ref) {
      choices.set(choices.size + 1, { ref: node.ref, role: node.role, label, named: !!node.name })
      number = `[${choices.size}] `
    }
    const name = label ? ` ${say(label)}` : isControl(node) ? ' without a label' : ''
    return `${number}${role}${name}${FIELDS.has(node.role) ? field(node) : ''}${states(node, covered)}`
  }
  function isSeen(node: AriaNode, parentSeen: boolean) {
    // Playwright gives no ref to a control that is invisible, such as one that appears on hover.
    const placed = isControl(node) || (node.ref && isShown(node))
    return placed ? inView.has(node.ref ?? '') : parentSeen
  }
  /** Adds the node itself. Returns its words, which its children need not repeat. */
  function add(node: AriaNode) {
    lines.push(line(node, inView.get(node.ref ?? '') === 'covered'))
    return isControl(node) ? inside(node) + labelOf(node) : squeeze(node.name ?? '')
  }
  function visit(node: AriaNode, said: string, parentSeen: boolean, inControl = false) {
    const seen = isSeen(node, parentSeen)
    const own = isControl(node)
    const covers = seen && (own || (node.name && !inControl)) ? add(node) : said
    if (FIELDS.has(node.role)) return
    for (const child of [node.text ?? '', ...(node.children ?? [])]) {
      if (typeof child !== 'string') visit(child, covers, seen, inControl || own)
      else if (seen && squeeze(child) && !covers.includes(squeeze(child))) lines.push(`text ${say(child)}`)
    }
  }
  for (const node of nodes) visit(node, '', true)
  return { text: fit(lines), choices }
}

function fit(lines: readonly string[]): string {
  let used = 0
  const kept = lines.filter((line) => (used += line.length + 1) <= MAX_LISTING)
  return kept.length === lines.length ? lines.join('\n') : [...kept, '(more items not listed)'].join('\n')
}
