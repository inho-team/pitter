const categories = ['header', 'secret', 'token', 'path', 'email', 'card', 'id', 'phone', 'host', 'mention'] as const
export type Category = (typeof categories)[number]
export type Counts = Partial<Record<Category, number>>

function luhn(text: string) {
  const digits = text.replace(/\D/g, '')
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i])
    if (i % 2) n *= 2
    sum += n > 9 ? n - 9 : n
  }
  return sum % 10 === 0
}

function maskAddresses(text: string, host: () => string) {
  return text
    .replace(/(?<![\da-f:])[\da-f:]{2,45}(?:\.\d{1,3}){0,3}(?:%[\w.-]+)?(?![\da-f:])/gi, (candidate) => {
      if (candidate.indexOf(':') === candidate.lastIndexOf(':')) return candidate
      const ip = candidate.split('%', 1)[0]
      try {
        new URL('http://[' + ip + ']/')
        return host()
      } catch {
        return candidate
      }
    })
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (ip.split('.').every((n) => Number(n) <= 255) ? host() : ip))
}

export function redact(text: string, counts: Counts = {}) {
  const mark = (kind: Category) => {
    counts[kind] = (counts[kind] ?? 0) + 1
    return kind === 'mention' ? '@\u200b' : '<redacted:' + kind + '>'
  }
  const sanitized = text
    .replace(/-----BEGIN [^\r\n-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n-]*PRIVATE KEY-----|$)/gi, () =>
      mark('secret'),
    )
    .replace(/\b(?:authorization|(?:set-)?cookie)["']?[ \t]*[:=].*/gi, () => mark('header'))
    .replace(
      /\b(?:[\w-]+[_-])?(?:key|token|secret|password|(?:device|user)[ _-]?code|(?:access|refresh)token)["']?[ \t]*[:=][ \t]*(?:"[^"\n]*"|'[^'\n]*'|[^\r\n]*)/gi,
      () => mark('secret'),
    )
    .replace(/\b[a-z]+:\/\/[^\s/]+@[^\s/]+/gi, () => mark('secret'))
    .replace(/\b(?:host|device)(?:[ _-]?name)?["']?[ \t]*[:=][ \t]*[^\r\n]+/gi, () => mark('host'))
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, () => mark('token'))
    .replace(/\b(?:xox[baprs]-|[sr]k_(?:live|test)_)[\w-]+|AIza[\w-]{35}/g, () => mark('token'))
    .replace(/(?:gh[pousr]_|github_pat_|\bsk-)[\w-]+|AKIA[A-Z0-9]+|\bBearer[ \t]+[^\s]+/gi, () => mark('token'))
    .replace(/(?:\/(?:Users|home)\/|[a-z]:[\\/]Users[\\/])[^\r\n"'<>]+/gi, () => mark('path'))
    .replace(/[\w.%+-]{1,128}@[\w.-]+\.[a-z]{2,}/gi, () => mark('email'))
    .replace(/\b[A-Za-z0-9]{32,}\b/g, () => mark('token'))
  const value = maskAddresses(sanitized, () => mark('host'))
    .replace(/\b\d{6}[- ]?\d{7}\b/g, () => mark('id'))
    .replace(/\b\d(?:[ -]?\d){12,18}\b/g, (n) => (luhn(n) ? mark('card') : n))
    .replace(
      /(?:\+82[- .]?|\b0)1[016789][- .]?\d{3,4}[- .]?\d{4}\b|(?:\+\d{1,3}[- .]?)?\(?\b\d{2,3}\)?[- .]\d{3,4}[- .]\d{4}\b/g,
      () => mark('phone'),
    )
    .replace(/\b(?:[\w-]{1,63}\.)+(?:local|ts\.net|internal|lan|home\.arpa)\b|\blocalhost\b/gi, () => mark('host'))
    .replace(/@(?=[\w-])/g, () => mark('mention'))
  return { value, counts }
}
