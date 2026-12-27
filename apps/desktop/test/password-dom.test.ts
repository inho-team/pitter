// @vitest-environment jsdom
import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { fillForm } from '../src/passwords/fill.js'
import { createScanner, fieldsOf, rootOf } from '../src/passwords/forms.js'
import { PASSWORD_FILL, PASSWORD_SAYS, PASSWORD_WATCH, type Says } from '../src/passwords/messages.js'
import { watchPasswords } from '../src/passwords/page.js'

const login = { username: 'reader', password: 'test-value' }
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

function fields(shadow = false) {
  const form = document.createElement('form')
  form.action = 'https://example.test/session'
  document.body.append(form)
  const host = document.createElement('div')
  form.append(host)
  const root = shadow ? host.attachShadow({ mode: 'open' }) : host
  root.innerHTML =
    '<label>User<input name="account" autocomplete="username"></label><input id="secret" type="password" autocomplete="current-password"><input disabled type="password"><button>Log in</button>'
  const user = root.querySelector('input')!
  const pass = root.querySelector<HTMLInputElement>('#secret')!
  // jsdom does not lay out inputs or perform hit testing.
  user.getBoundingClientRect = () => new DOMRect(10, 10, 100, 30)
  pass.getBoundingClientRect = () => new DOMRect(10, 60, 100, 30)
  const surface = shadow ? host.shadowRoot! : document
  surface.elementFromPoint = (_, y) => (y < 50 ? user : pass)
  const scanner = createScanner((i) => i.value)
  return { scanner, user, pass, form, host, surface }
}

test('shadow fields retain their outer form identity when the password is revealed', () => {
  const { scanner, pass, user, host, form } = fields(true)
  expect(scanner.findShadows(document)).toEqual([host.shadowRoot])
  expect(scanner.findShadows(pass)).toEqual([])
  expect(rootOf(pass)).toBe(form)
  const found = scanner.formOf(user)!
  expect(fieldsOf(found).map((f) => f.input)).toEqual([user, pass])
  expect(scanner.summary(found)).toEqual({
    form: found.key,
    kind: 'login',
    user: 'account',
    pass: 'secret',
    action: form.action,
  })
  pass.type = 'text'
  form.setAttribute('action', 'javascript:void(0)')
  const next = scanner.formOf(pass)!
  expect(next.key).toBe(found.key)
  expect(next.parsed.password?.input).toBe(pass)
  expect(scanner.summary(next).action).toBeNull()
  host.remove()
  expect(scanner.scan()).toEqual([])
})

test('fill notifies the page in order and rechecks the password after username handlers run', () => {
  const { scanner, pass, user, form } = fields()
  const events: string[] = []
  for (const name of ['input', 'change'])
    form.addEventListener(name, (e) => events.push(name + ':' + (e.target as HTMLInputElement).value))
  const wrote = vi.fn()
  user.addEventListener('change', () => (pass.readOnly = true), { once: true })
  const found = scanner.formOf(user)!
  expect(fillForm(found, user, login, wrote)).toBe(false)
  expect(pass.value).toBe('')
  expect(wrote).toHaveBeenCalledTimes(1)
  pass.readOnly = false
  expect(fillForm(found, pass, login, wrote)).toBe(true)
  expect(events).toEqual(['input:reader', 'change:reader', 'input:test-value', 'change:test-value'])
  expect(wrote).toHaveBeenLastCalledWith(pass, login.password)
})

test('a covered or translucent shadow field and a locked different username prevent password writes', () => {
  const { scanner, pass, user, host, surface } = fields(true)
  scanner.findShadows(document)
  const found = scanner.formOf(pass)!
  const write = () => fillForm(found, pass, login, vi.fn())
  host.style.opacity = '0.05'
  expect(write()).toBe(false)
  host.style.opacity = '1'
  const hit = surface.elementFromPoint
  surface.elementFromPoint = () => host
  expect(write()).toBe(false)
  surface.elementFromPoint = hit
  user.value = 'other'
  user.readOnly = true
  expect(write()).toBe(false)
  expect(pass.value).toBe('')
  user.value = ' READER '
  expect(write()).toBe(true)
  expect(pass.value).toBe(login.password)
})

test('autofocus is reported once, scripted input is ignored and detached fields cannot receive a login', async () => {
  vi.useFakeTimers()
  const { user, pass, form } = fields()
  user.focus()
  const messages: Says[] = []
  const ipc = Object.assign(new EventEmitter(), {
    send: (channel: string, m: Says) => {
      expect(channel).toBe(PASSWORD_SAYS)
      messages.push(m)
    },
  })
  const listeners = vi.spyOn(document, 'addEventListener')
  watchPasswords({ on: vi.fn().mockImplementation(ipc.on.bind(ipc)), send: ipc.send })
  ipc.emit(PASSWORD_WATCH, {}, { forms: true })
  ipc.emit(PASSWORD_WATCH, {}, { forms: true })
  const focus = messages[0]
  if (focus?.say !== 'focus') throw new Error('missing focus')
  expect(messages).toHaveLength(1)
  expect(focus.focus.box).toEqual({ x: 10, y: 10, width: 100, height: 30 })
  user.value = 'script'
  user.dispatchEvent(new Event('input', { bubbles: true }))
  await vi.advanceTimersByTimeAsync(500)
  expect(messages.map((m) => m.say)).toEqual(['focus', 'forms'])
  // jsdom marks dispatched events untrusted. Feed the captured browser handlers trusted input separately.
  const deliver = (name: string, at: Element, extra = {}) => {
    const handler = listeners.mock.calls.find(([type]) => type === name)![1]
    if (typeof handler !== 'function') throw Error('missing handler')
    Reflect.apply(handler, document, [{ isTrusted: true, composedPath: () => [at, form, document, window], ...extra }])
  }
  deliver('focusin', pass)
  window.dispatchEvent(new Event('scroll'))
  expect(messages.at(-1)).toMatchObject({ say: 'focus', focus: { box: { y: 60 } } })
  deliver('focusout', pass)
  expect(messages.at(-1)).toEqual({ say: 'blur', left: true })
  window.dispatchEvent(new Event('resize'))
  expect(messages.at(-1)).toEqual({ say: 'blur', left: false })
  user.value = 'reader'
  deliver('input', user)
  pass.value = 'typed'
  deliver('input', pass)
  pass.value = 'script'
  deliver('keydown', pass, { key: 'Enter', isComposing: true })
  await vi.advanceTimersByTimeAsync(299)
  expect(messages.some((m) => m.say === 'typed' || m.say === 'submitted')).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(messages.at(-1)).toMatchObject({ say: 'typed', typed: { username: 'reader', password: 'typed' } })
  deliver('keydown', pass, { key: 'Enter' })
  deliver('click', form.querySelector('button')!)
  deliver('submit', form)
  const submissions = messages.filter((m) => m.say === 'submitted')
  expect(submissions).toHaveLength(1)
  const first = submissions[0]
  if (first?.say !== 'submitted') throw new Error('missing submission')
  expect(first.typed.password).toBe('typed')
  await vi.advanceTimersByTimeAsync(1000)
  deliver('click', form.querySelector('button')!)
  expect(messages.filter((m) => m.say === 'submitted')).toHaveLength(2)
  listeners.mockRestore()
  pass.value = ''
  const fill = { id: 'one', field: focus.focus.field, ...login }
  ipc.emit(PASSWORD_FILL, {}, fill)
  expect(messages.at(-1)).toEqual({ say: 'filled', id: 'one', ok: true })
  expect(pass.value).toBe(login.password)
  form.remove()
  await vi.advanceTimersByTimeAsync(500)
  expect(messages).toContainEqual({ say: 'gone', form: first.typed.form })
  expect(messages.at(-1)).toEqual({ say: 'forms', forms: [] })
  ipc.emit(PASSWORD_FILL, {}, { ...fill, id: 'two' })
  expect(messages.at(-1)).toEqual({ say: 'filled', id: 'two', ok: false })
})
