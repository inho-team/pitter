import type { IpcRenderer } from 'electron'
import { createScanner, createTokens, inputOf, rootOf, type Found } from './forms.js'
import { fillForm } from './fill.js'
import { isFiller } from './fields.js'
import { PASSWORD_SAYS, PASSWORD_FILL, PASSWORD_WATCH, type Fill, type Watch, type Says } from './messages.js'

export function watchPasswords(ipc: Pick<IpcRenderer, 'on' | 'send'>) {
  if (window.top !== window) return
  const values = new WeakMap<HTMLInputElement, string>()
  const read = (input: HTMLInputElement) => values.get(input) ?? ''
  const record = (input: HTMLInputElement, value: string) => values.set(input, value)
  const scanner = createScanner(read)
  const token = createTokens<HTMLInputElement>()
  const send = (m: Says) => ipc.send(PASSWORD_SAYS, m)
  let activeFocus: HTMLInputElement | undefined
  let watching = false,
    notify = false
  let edited: ReturnType<typeof setTimeout> | undefined, scanTimer: ReturnType<typeof setTimeout> | undefined
  let last: { key: string; at: number } | undefined
  let previous = ''
  function inspect() {
    scanTimer = undefined
    observe()
    const forms = scanner.scan().slice(0, 50).map(scanner.summary)
    if (last && !forms.some((f) => f.form === last?.key)) {
      send({ say: 'gone', form: last.key })
      last = undefined
    }
    const serialized = JSON.stringify(forms)
    if (notify && serialized !== previous) {
      send({ say: 'forms', forms })
      previous = serialized
    }
  }
  function queued() {
    scanTimer ??= setTimeout(inspect, 100)
  }
  function snapshot(form: Found | undefined, submitted: boolean) {
    if (!form) return
    const { username, password, newPassword, confirm } = form.parsed
    const get = (field: typeof username) => (field && read(field.input)) || null
    const typed = {
      ...scanner.summary(form),
      username: get(username),
      password: get(password),
      newPassword: get(newPassword),
    }
    if (confirm && get(confirm) !== typed.newPassword) return
    if (form.parsed.kind === 'username' ? !typed.username : !(typed.newPassword || typed.password)) return
    if (isFiller(typed.newPassword || typed.password || '')) return
    if (submitted) {
      clearTimeout(edited)
      if (last?.key === form.key && Date.now() - last.at < 800) return
      last = { key: form.key, at: Date.now() }
      queued()
    }
    send({ say: submitted ? 'submitted' : 'typed', typed })
  }
  function focus(input?: HTMLInputElement) {
    if (!input) return
    const parsed = scanner.formOf(input)?.parsed
    if (!parsed || !(parsed.username?.input === input || parsed.password?.input === input)) return
    activeFocus = input
    const { x, y, width, height } = input.getBoundingClientRect()
    send({ say: 'focus', focus: { field: token(input), viewport: innerWidth, box: { x, y, width, height } } })
  }
  const on = (type: string) => (event: Event) => {
    if (!event.isTrusted) return
    const input = inputOf(event)
    if (type === 'focusin') return focus(input)
    if (type === 'focusout') {
      activeFocus = undefined
      return send({ say: 'blur', left: true })
    }
    if (type === 'input') {
      if (!input) return
      record(input, input.value)
      clearTimeout(edited)
      edited = setTimeout(() => snapshot(scanner.formOf(input), false), 300)
      return
    }
    if (
      type === 'keydown' &&
      (('key' in event && event.key !== 'Enter') || ('isComposing' in event && event.isComposing))
    )
      return
    const at = event.composedPath().find((item): item is Element => item instanceof Element)
    if (!at) return
    if (type === 'click' && !at.closest('button,input[type=submit],input[type=image],[role=button]')) return
    const root = rootOf(at)
    snapshot(
      scanner.scan().find((f) => f.root === root),
      true,
    )
  }
  const observed = new WeakSet<Node>()
  const observer = new MutationObserver(queued)
  function observe() {
    for (const root of [document, ...scanner.findShadows(document)])
      if (!observed.has(root)) {
        observed.add(root)
        observer.observe(root, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['hidden', 'style', 'class', 'type', 'disabled'],
        })
        if (root !== document) root.addEventListener('submit', on('submit'), true)
      }
  }
  ipc.on(PASSWORD_WATCH, (_, opts: Watch) => {
    notify = opts.forms
    if (watching) {
      queued()
      return
    }
    watching = true
    for (const name of ['focusin', 'focusout', 'input', 'keydown', 'click', 'submit'])
      document.addEventListener(name, on(name), true)
    const moved = () => send({ say: 'blur', left: false })
    window.addEventListener('resize', moved)
    window.addEventListener('scroll', () => (activeFocus ? focus(activeFocus) : moved()), true)
    observe()
    let active = document.activeElement
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    if (active instanceof HTMLInputElement) focus(active)
    queued()
  })
  ipc.on(PASSWORD_FILL, (_, fill: Fill) => {
    let ok = false
    try {
      if (watching)
        for (const f of scanner.scan()) {
          const input = [f.parsed.username, f.parsed.password].find((d) => d && token(d.input) === fill.field)?.input
          if (input) {
            ok = fillForm(f, input, fill, record)
            break
          }
        }
    } finally {
      send({ say: 'filled', id: fill.id, ok })
    }
  })
}
