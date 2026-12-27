import type { CliTaskStart } from '@pitter/protocol'
import { explain } from '../hosts/engine-router.js'
import type { Switch } from '../shared/usage-gate.js'
import type { PromptProfiles } from '../teams/prompt-profiles.js'
import { externalText, firstText } from './task-text.js'

type Opening = Pick<CliTaskStart, 'requestId' | 'agent' | 'model' | 'title' | 'body'> & { again?: boolean }

export function taskOpening(
  profiles: PromptProfiles,
  id: string,
  sender: string,
  q: Opening,
  external?: boolean,
  pick?: Switch,
) {
  const profile = external ? undefined : profiles.resolve({ engine: q.agent, model: q.model })
  const text = external
    ? externalText(q.body)
    : explain(
        firstText({
          sender,
          id,
          title: q.title,
          body: q.body,
          again: !!q.again,
          profile: profile?.adapter ? profile : undefined,
        }),
        pick,
      )
  return { ...(profile ? { profileHash: profile.hash } : {}), round: { requestId: q.requestId, text, sent: false } }
}
