import { accounts, githubFor, type GitHubApi } from '../projects/github-account.js'
export { accountList, registered, MissingReference, type GitHubApi } from '../projects/github-account.js'
import * as z from 'zod'
import { JiraReference, ProjectAccount, type ProjectIntegrations } from '@pitter/protocol'
import { invalid } from './settings-error.js'

type Inventory = NonNullable<ProjectIntegrations['accounts']>
type Jira = NonNullable<ProjectIntegrations['jira']>
export type ProjectServices = {
  accounts(): Promise<Inventory>
  connect(host: string, account: ProjectAccount | null): Promise<GitHubApi>
  jira(): Promise<Jira>
}

async function jira(): Promise<Jira> {
  const { JIRA_BASE_URL: base, JIRA_EMAIL: email, JIRA_API_TOKEN: token } = process.env
  if (!base || !email || !token) return { connected: false, items: [] }
  const url = new URL('/rest/api/3/project/search', base)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.atlassian.net') || url.username || url.password || url.port)
    invalid()
  const items: Jira['items'] = []
  const signal = AbortSignal.timeout(15000)
  for (let page = 0; page < 100; page++) {
    url.searchParams.set('startAt', String(items.length))
    const r = await fetch(url, {
      signal,
      redirect: 'error',
      headers: { authorization: 'Basic ' + Buffer.from(email + ':' + token).toString('base64') },
    })
    if (!r.ok) invalid()
    const result = z
      .object({ isLast: z.boolean(), values: z.array(JiraReference.omit({ siteId: true }).strip()) })
      .parse(await r.json())
    items.push(...result.values.map((p) => ({ ...p, siteId: url.hostname })))
    if (result.isLast) return { connected: true, items }
    if (!result.values.length) invalid()
  }
  invalid()
}

export const projectServices: ProjectServices = { accounts, connect: githubFor, jira }
