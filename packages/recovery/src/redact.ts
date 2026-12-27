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

export function redact(text: string, counts: Counts = {}) {
  const mark = (kind: Category) => {
    counts[kind] = (counts[kind] ?? 0) + 1
    return kind === 'mention' ? '@\u200b' : '<redacted:' + kind + '>'
  }
  const value = text
    .replace(/-----BEGIN [^\r\n-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n-]*PRIVATE KEY-----|$)/gi, () =>
      mark('secret'),
    )
    .replace(/\b(?:authorization|(?:set-)?cookie)["']?[ \t]*[:=].*/gi, () => mark('header'))
    .replace(
      /\b(?:[\w-]+[_-])?(?:key|token|secret|password)["']?[ \t]*[:=][ \t]*(?:"[^"\n]*"|'[^'\n]*'|[^\r\n]*)/gi,
      () => mark('secret'),
    )
    .replace(/\b[a-z]+:\/\/[^\s/]+@[^\s/]+/gi, () => mark('secret'))
    .replace(/(?:gh[pousr]_|github_pat_|\bsk-)[\w-]+|AKIA[A-Z0-9]+|\bBearer[ \t]+[^\s]+/gi, () => mark('token'))
    .replace(/(?:\/(?:Users|home)\/|[a-z]:[\\/]Users[\\/])[^\r\n"'<>]+/gi, () => mark('path'))
    .replace(/[\w.%+-]{1,128}@[\w.-]+\.[a-z]{2,}/gi, () => mark('email'))
    .replace(/\b\d{6}[- ]?\d{7}\b/g, () => mark('id'))
    .replace(/\b\d(?:[ -]?\d){12,18}\b/g, (n) => (luhn(n) ? mark('card') : n))
    .replace(
      /(?:\+82[- .]?|\b0)1[016789][- .]?\d{3,4}[- .]?\d{4}\b|(?:\+\d{1,3}[- .]?)?\(?\b\d{2,3}\)?[- .]\d{3,4}[- .]\d{4}\b/g,
      () => mark('phone'),
    )
    .replace(/\b(?:host|device)(?:[ _-]?name)?["']?[ \t]*[:=][ \t]*[^\r\n]+/gi, () => mark('host'))
    .replace(
      /\b(?:[\w-]+\.)+(?:local|ts\.net)\b|\blocalhost\b|\b(?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|169\.254)(?:\.\d{1,3}){2,3}\b|(?:\b(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):[\da-f:]+|::1\b)/gi,
      () => mark('host'),
    )
    .replace(/@(?=[\w-])/g, () => mark('mention'))
  return { value, counts }
}
