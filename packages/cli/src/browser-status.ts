import type { CliBrowserSpace } from '@pitter/protocol'
import { flat } from './args.js'
export const quote = (s: string) => JSON.stringify(flat(s))

const STATE = {
  agent: 'agent',
  waiting: "waiting for the user's answer",
  user: 'user in control',
  interrupted: 'interrupted',
}
/** The space and its pages on one line. Added each time a script ends. */
export function statusLine(s: CliBrowserSpace): string {
  const pages = s.pages.map(
    (p) =>
      `${p.page}${p.title || p.url ? ` ${quote(p.title || p.url)}` : ''}${p.opener ? ` (opened from ${p.opener})` : ''}${p.sleeping ? ' (asleep)' : ''}`,
  )
  return `[${s.id} ${quote(s.name)} ${STATE[s.state]}${pages.length ? `: ${pages.join(', ')}` : ''}]\n`
}
