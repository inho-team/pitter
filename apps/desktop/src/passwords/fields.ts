import type { FormKind } from './messages.js'
export type Field = {
  type: string
  secret: boolean
  name: string
  id: string
  autocomplete: string
  placeholder: string
  aria: string
  label: string
  value: string
  visible: boolean
}
export type Parsed<F extends Field> = {
  kind: FormKind
  username: F | null
  password: F | null
  newPassword: F | null
  confirm: F | null
}
export const roleOf = (s: string) =>
  s
    .toLowerCase()
    .split(/\s+/)
    .find((t) => /^(?:cc-.+|username|email|tel|one-time-code|current-password|new-password)$/.test(t)) ?? ''
export const isCredentialType = (type: string, secret: boolean) =>
  secret || ['password', 'text', 'email', 'tel', 'number', 'url'].includes(type)
export const isFiller = (s: string) => /^[*•●·▪]+$/.test(s)
const description = (f: Field) => [f.id, f.name, f.placeholder, f.aria, f.label].join(' ')
function allowed(f: Field) {
  return (
    f.visible &&
    isCredentialType(f.type, f.secret) &&
    !/^(?:cc-|one-time-code)/.test(roleOf(f.autocomplete)) &&
    !/(?:search|captcha|otp|2fa|verification.?code|security.?code|cvv|cvc|credit.?card|\bpin\b|auth.?code|검색|인증번호|인증 코드|주민등록|카드번호)/i.test(
      description(f),
    )
  )
}
const secret = (f: Field) => f.type === 'password' || f.secret
export function parseForm<F extends Field>(fields: readonly F[], text: string): Parsed<F> | undefined {
  const usable = fields.filter(allowed)
  const passwords = usable.filter(secret)
  if (passwords.length > 3) return
  const candidates = usable.slice(0, passwords.length ? usable.indexOf(passwords[0]!) : usable.length)
  const username =
    candidates.find((f) => roleOf(f.autocomplete) === 'username') ??
    candidates.find((f) => /user|e.?mail|login|아이디|이메일/i.test(description(f))) ??
    candidates.at(-1) ??
    null
  const result: Parsed<F> = { kind: 'username', username, password: null, newPassword: null, confirm: null }
  if (!passwords.length) {
    if (!username || /newsletter|subscribe|contact|구독|뉴스레터|문의/i.test(text)) return
    if (
      roleOf(username.autocomplete) !== 'username' &&
      !(candidates.length === 1 && /sign.?in|log.?in|continue|next|로그인|계속|다음/i.test(text))
    )
      return
    return result
  }
  const current = passwords.find((f) => roleOf(f.autocomplete) === 'current-password')
  const marked = passwords.filter((f) => roleOf(f.autocomplete) === 'new-password')
  const [one, two] = passwords
  const signup = isSignup(passwords, text, current, marked)
  if (signup) return { ...result, kind: 'signup', newPassword: one!, confirm: two ?? null }
  const password = current ?? passwords.find((f) => !marked.includes(f))!
  const remaining = passwords.filter((f) => f !== password)
  if (!remaining.length) return { ...result, kind: 'login', password }
  return { ...result, kind: 'change', password, newPassword: remaining[0]!, confirm: remaining[1] ?? null }
}

function isSignup<F extends Field>(passwords: F[], text: string, current: F | undefined, marked: F[]) {
  const [one, two] = passwords
  return (
    !current &&
    (marked.length === passwords.length ||
      (passwords.length === 2 &&
        ((!!one?.value && one.value === two?.value) ||
          /confirm|repeat|again|확인/i.test(description(two!)) ||
          /sign.?up|register|회원가입/i.test(text))))
  )
}
