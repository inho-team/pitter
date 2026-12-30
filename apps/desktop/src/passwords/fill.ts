import { isShown, rootOf, type Found } from './forms.js'
function clear(input: HTMLInputElement, form: Found) {
  if (!isShown(input) || input.readOnly || rootOf(input) !== form.root) return false
  const box = input.getBoundingClientRect()
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false
  let el: Element = input
  for (;;) {
    const surface = el.getRootNode()
    if (!(surface instanceof ShadowRoot || surface instanceof Document)) return false
    if (
      el === input
        ? surface.elementFromPoint(x, y) !== el
        : surface.elementsFromPoint?.(x, y)?.[0] && surface.elementsFromPoint(x, y)[0] !== el
    )
      return false
    if (surface instanceof Document) return true
    el = surface.host
  }
}
export function fillForm(
  form: Found,
  at: HTMLInputElement,
  credential: { username: string; password: string },
  wrote: (i: HTMLInputElement, s: string) => void,
) {
  const { username, password } = form.parsed
  const user = username?.input,
    pass = password?.input
  if (at !== user && at !== pass) return false
  const write = (input: HTMLInputElement, value: string) => {
    if (!clear(input, form)) return false
    if (input.value !== value) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      wrote(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    return input.value === value
  }
  const matches = () => user?.value.trim().toLowerCase() === credential.username.trim().toLowerCase()
  if (pass && !clear(pass, form)) return false
  if (user && !matches() && !write(user, credential.username)) return false
  if (user && (!matches() || rootOf(user) !== form.root)) return false
  if (!pass) return !!user
  if (pass.type !== password!.type || !(password!.secret || pass.type === 'password')) return false
  return write(pass, credential.password)
}
