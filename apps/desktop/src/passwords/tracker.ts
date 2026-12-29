import type { Form, Typed } from './messages.js'
import { related } from './vault.js'
export type Worked = { origin: string; typed: Typed; username: string }
export class LoginTracker {
  private step?: { origin: string; name: string; expires: number }
  private pending: { login: Worked; phase: 'editing' | 'sent' | 'loading' | 'arrived' } | undefined
  private alarm: ReturnType<typeof setTimeout> | undefined
  constructor(private success: (w: Worked) => void) {}
  get waiting() {
    return this.pending?.phase === 'arrived'
  }
  reset() {
    clearTimeout(this.alarm)
    this.pending = undefined
    delete this.step
  }
  private remember(origin: string, typed: Typed, sent: boolean) {
    clearTimeout(this.alarm)
    const remembered = this.step
    this.pending = undefined
    if (typed.kind === 'username') {
      if (typed.username) this.step = { origin, name: typed.username, expires: Date.now() + 120000 }
      return
    }
    if (!(typed.newPassword || typed.password)) return
    const username =
      typed.username ??
      (remembered && remembered.expires > Date.now() && related(origin, remembered.origin) ? remembered.name : '')
    this.pending = { login: { origin, username, typed }, phase: sent ? 'sent' : 'editing' }
    this.alarm = setTimeout(() => this.reset(), sent ? 6000 : 30000)
  }
  submit(origin: string, typed: Typed) {
    this.remember(origin, typed, true)
  }
  type(origin: string, typed: Typed) {
    if (this.pending?.phase !== 'sent') this.remember(origin, typed, false)
  }
  leave(initiated: boolean) {
    if (!initiated) return this.reset()
    if (this.pending) {
      this.pending.phase = 'loading'
      clearTimeout(this.alarm)
      this.alarm = setTimeout(() => this.reset(), 30000)
    }
  }
  arrive(status: number) {
    if (status >= 400 || status < 200) this.reset()
  }
  ready() {
    if (this.pending?.phase !== 'loading') return
    this.pending.phase = 'arrived'
    clearTimeout(this.alarm)
    this.alarm = setTimeout(() => this.complete(), 2000)
  }
  see(forms: Form[]) {
    const last = this.pending?.login.typed
    if (
      this.waiting &&
      last &&
      forms.some(
        (f) =>
          f.kind === last.kind &&
          ((f.pass === last.pass && f.user === last.user) || (!!f.action && f.action === last.action)),
      )
    )
      this.reset()
  }
  gone(key: string) {
    if (this.pending?.phase === 'sent' && this.pending.login.typed.form === key) this.complete()
  }
  private complete() {
    const event = this.pending?.login
    this.reset()
    if (event) this.success(event)
  }
}
