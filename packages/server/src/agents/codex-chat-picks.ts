import type { AgentModel, AgentSummary } from '@pitter/protocol'
import { savedLaunch } from '../hosts/local-launch.js'
import { sharedSettings } from '../storage/assistant-rules.js'
import type { Store } from '../storage/store.js'

type Choice = Pick<AgentSummary, 'model' | 'effort'>
const key = 'localCodexChatPicks'

export function codexChatPicks(store: Store, models: () => Promise<AgentModel[]>) {
  return {
    save({ model, effort }: Choice) {
      if ((model || effort) && sharedSettings(store).rememberCodexChatPicks) store.setSetting(key, { model, effort })
    },
    async defaults(catalog?: AgentModel[]): Promise<Choice> {
      const launch = savedLaunch(store).agents.find((a) => a.id === 'codex')
      if (launch?.model || launch?.effort)
        return { model: launch.model ?? undefined, effort: launch.effort ?? undefined }
      const saved = store.getSetting<Choice | null>(key, null)
      if (!saved) return {}
      const model = (catalog ?? (await models())).find((m) => (saved.model ? m.id === saved.model : m.isDefault))
      if (!model) return {}
      return { model: model.id, effort: model.efforts.find((e) => e.value === saved.effort)?.value }
    },
  }
}
