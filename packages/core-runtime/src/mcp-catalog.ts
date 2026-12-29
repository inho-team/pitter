export const mcpCategories = ['coding', 'chat', 'monitoring', 'docs', 'more'] as const
export type McpCategory = (typeof mcpCategories)[number]
type Region = { name: string; place: string; value: string }
export type CatalogEntry = {
  id: string
  name: string
  category: McpCategory
  url: string
  signIn: 'browser' | 'none'
  token?: boolean
  variable?: { default: string; choices: Region[] } | { default: string; placeholder: string }
}

function regions(...options: [string, string, string][]) {
  const choices = options.map(([name, place, value]) => ({ name, place, value }))
  return { default: choices[0]!.value, choices }
}

export const mcpCatalog: readonly CatalogEntry[] = [
  {
    id: 'github',
    name: 'GitHub',
    category: 'coding',
    url: 'https://api.githubcopilot.com/mcp/',
    signIn: 'none',
    token: true,
  },
  { id: 'vercel', name: 'Vercel', category: 'coding', url: 'https://mcp.vercel.com', signIn: 'browser' },
  { id: 'sentry', name: 'Sentry', category: 'monitoring', url: 'https://mcp.sentry.dev/mcp', signIn: 'browser' },
  {
    id: 'datadog',
    name: 'Datadog',
    category: 'monitoring',
    url: 'https://mcp.{site}/v1/mcp',
    signIn: 'browser',
    variable: regions(
      ['US1', 'US East', 'datadoghq.com'],
      ['US3', 'US West', 'us3.datadoghq.com'],
      ['US5', 'US Central', 'us5.datadoghq.com'],
      ['EU', 'Europe', 'datadoghq.eu'],
      ['AP1', 'Japan', 'ap1.datadoghq.com'],
      ['AP2', 'Australia', 'ap2.datadoghq.com'],
      ['UK1', 'United Kingdom', 'uk1.datadoghq.com'],
    ),
  },
  { id: 'posthog', name: 'PostHog', category: 'monitoring', url: 'https://mcp.posthog.com/mcp', signIn: 'browser' },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    category: 'coding',
    url: 'https://mcp.cloudflare.com/mcp',
    signIn: 'browser',
  },
  { id: 'supabase', name: 'Supabase', category: 'coding', url: 'https://mcp.supabase.com/mcp', signIn: 'browser' },
  { id: 'neon', name: 'Neon', category: 'coding', url: 'https://mcp.neon.tech/mcp', signIn: 'browser' },
  { id: 'netlify', name: 'Netlify', category: 'coding', url: 'https://mcp.netlify.com/mcp', signIn: 'browser' },
  {
    id: 'gitlab',
    name: 'GitLab',
    category: 'coding',
    url: 'https://{host}/api/v4/mcp',
    signIn: 'browser',
    variable: { default: 'gitlab.com', placeholder: 'gitlab.example.com' },
  },
  { id: 'context7', name: 'Context7', category: 'coding', url: 'https://mcp.context7.com/mcp', signIn: 'none' },
  { id: 'linear', name: 'Linear', category: 'docs', url: 'https://mcp.linear.app/mcp', signIn: 'browser' },
  { id: 'atlassian', name: 'Atlassian', category: 'docs', url: 'https://mcp.atlassian.com/v2/mcp', signIn: 'browser' },
  { id: 'notion', name: 'Notion', category: 'docs', url: 'https://mcp.notion.com/mcp', signIn: 'browser' },
  { id: 'stripe', name: 'Stripe', category: 'more', url: 'https://mcp.stripe.com', signIn: 'browser' },
  { id: 'clickup', name: 'ClickUp', category: 'docs', url: 'https://mcp.clickup.com/mcp', signIn: 'browser' },
  { id: 'airtable', name: 'Airtable', category: 'docs', url: 'https://mcp.airtable.com/mcp', signIn: 'browser' },
  { id: 'todoist', name: 'Todoist', category: 'docs', url: 'https://ai.todoist.net/mcp', signIn: 'browser' },
  { id: 'zapier', name: 'Zapier', category: 'docs', url: 'https://mcp.zapier.com/api/v1/connect', signIn: 'browser' },
  { id: 'granola', name: 'Granola', category: 'more', url: 'https://mcp.granola.ai/mcp', signIn: 'browser' },
  {
    id: 'intercom',
    name: 'Intercom',
    category: 'more',
    url: 'https://mcp.{site}/mcp',
    signIn: 'browser',
    variable: regions(['US', 'United States', 'intercom.com'], ['EU', 'Europe', 'eu.intercom.com']),
  },
]

export function mcpCatalogUrl({ url, variable }: CatalogEntry, site = ''): string | null {
  if (!variable) return site ? null : url
  const value = site || variable.default
  if ('choices' in variable) {
    if (!variable.choices.some((choice) => choice.value === value)) return null
    return url.replace('{site}', value)
  }
  if (!value.trim() || /[\\\s]/.test(value) || (/^[^/]+:\/\//.test(value) && !/^https?:\/\//i.test(value))) return null
  try {
    const address = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value)
    if (address.username || address.password || address.port === '0' || !address.hostname) return null
    return url.replace('{host}', address.host)
  } catch {
    return null
  }
}
