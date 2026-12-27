import { WorkflowIcon } from '../theme/icons.js'
import { uiText } from '../i18n/server-text.js'
import type { RefObject } from 'react'
import type { Workflow } from '@pitter/protocol'
import type { Rooms } from './rooms.js'
import { useI18n } from '../i18n/index.js'

export function requestWorkflowEdit(
  draft: string,
  workflows: Workflow[],
  requestEdit?: (id: string, text: string) => void,
) {
  const prefix = /^\/(?:workflow|워크플로우?)(?=\s|$)/i.exec(draft.trim())
  if (prefix) {
    const command = draft.trim().slice(prefix[0].length).trim()
    const matches = workflows
      .filter((w) => command.startsWith(w.name + ' '))
      .sort((a, b) => b.name.length - a.name.length)
    const w = matches[0]
    if (!w || matches[1]?.name === w.name || !requestEdit) throw new Error(uiText('wf.editUsage'))
    requestEdit(w.id, command.slice(w.name.length).trim())
    return true
  }

  return false
}
export function DagStarter({ room: r, input }: { room: Rooms; input: RefObject<HTMLTextAreaElement | null> }) {
  const { t } = useI18n()
  return (
    <button
      className="room-dag-start"
      type="button"
      onClick={() => {
        r.write('/dag ' + r.draft.replace(/^\/dag\s*/i, ''))
        input.current?.focus()
      }}
    >
      <WorkflowIcon size={13} />
      {t('dag.new')}
    </button>
  )
}
