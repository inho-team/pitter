import { GitHubPullRequestUrl, type CliEntry } from '@pitter/protocol'
import type { EngineOptions } from './engine/types.js'

/** Never copy the rest of an agent report into a shared ticket. */
export function reportedPullRequest(entries: CliEntry[], marker: string) {
  const index = entries.findLastIndex((e) => e.kind === 'message' && e.role === 'user')
  const ask = entries[index]
  if (ask?.kind !== 'message' || !ask.text.includes(marker)) return
  const turn = entries.slice(index + 1)
  const reply = turn.findLast((e) => e.kind === 'message' && e.role === 'assistant')
  if (reply?.kind !== 'message' || reply.shortened || turn.at(-1)?.kind === 'error') return
  return pullRequestLink(reply.text)
}

export function pullRequestLink(text: string) {
  const links = new Set<string>()
  for (const word of text.split(/[\s<>()[\]"`*]+/)) {
    const link = word.replace(/[.,!]$/, '')
    if (!link.startsWith('https://github.com/')) continue
    if (GitHubPullRequestUrl.safeParse(link).success) links.add(link)
  }
  if (links.size === 1) return [...links][0]
}

export function attachPullRequest(o: EngineOptions, id: string, run: string, link: string) {
  const ticket = o.tickets.find(id)
  if (!ticket || ticket.link === link || ticket.comments?.some((c) => c.body === link)) return
  if (!ticket.link) o.tickets.patch(id, { link }, run, true)
  else o.tickets.comment?.(id, link, 'Pitter')
}
