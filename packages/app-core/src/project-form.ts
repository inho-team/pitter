import { channelAccessModes, ChannelAccess, ENGINES, type ProjectCatalog, type ProjectDefaults } from '@pitter/protocol'

type Option = { id: string; name: string }
export type ProjectChoice = 'teamId' | 'leadId' | 'worktreeId' | 'engine' | 'language' | 'access'
export const projectTextFields = ['model', 'effort', 'instructions', 'limit'] as const
export function projectChoices(
  catalog: ProjectCatalog,
  id: string,
  draft: ProjectDefaults,
  labels: (key: 'ask' | 'accept-edits' | 'auto' | 'en' | 'ko') => string,
): { field: ProjectChoice; options: Option[] }[] {
  const team = catalog.teams.find((item) => item.id === draft.teamId)
  const modes = draft.engine ? channelAccessModes[draft.engine] : ChannelAccess.options
  return [
    { field: 'teamId', options: catalog.teams },
    { field: 'leadId', options: catalog.bots.filter((bot) => !team || team.memberIds.includes(bot.id)) },
    { field: 'worktreeId', options: catalog.projects.find((p) => p.id === id)?.folders ?? [] },
    {
      field: 'engine',
      options: ENGINES.map((id) => ({
        id,
        name: { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }[id],
      })),
    },
    { field: 'language', options: (['en', 'ko'] as const).map((id) => ({ id, name: labels(id) })) },
    { field: 'access', options: modes.map((id) => ({ id, name: labels(id) })) },
  ]
}

export function editProjectDefault(draft: ProjectDefaults, key: keyof ProjectDefaults, value: string) {
  const next = { ...draft }
  if (key === 'teamId' && draft.teamId !== value) delete next.leadId
  if (key === 'engine' && draft.engine !== value) {
    delete next.model
    delete next.effort
    delete next.access
  }
  if (!value) delete next[key]
  else Object.assign(next, { [key]: key === 'limit' ? Number(value) : value })
  return next
}
