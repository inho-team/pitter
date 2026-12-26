import type { RefObject } from 'react'
import type { Workflow } from '@pitter/protocol'
import type { Rooms } from './rooms.js'
import { useI18n } from '../i18n/index.js'

export function requestWorkflowEdit(
  draft: string,
  workflows: Workflow[],
  requestEdit?: (id: string, text: string) => void,
) {
  if (draft.trim().startsWith('/워크플로우')) {
    const command = draft.trim().slice('/워크플로우'.length).trim()
    const matches = workflows
      .filter((w) => command.startsWith(w.name + ' '))
      .sort((a, b) => b.name.length - a.name.length)
    const w = matches[0]
    if (!w || matches[1]?.name === w.name || !requestEdit)
      throw new Error('채팅에 /워크플로우 절차명 수정할 내용을 입력하세요. 이름이 겹치면 편집기에서 수정하세요.')
    requestEdit(w.id, command.slice(w.name.length).trim())
    return true
  }

  return false
}
export function DagStarter({ room: r, input }: { room: Rooms; input: RefObject<HTMLTextAreaElement | null> }) {
  const { t } = useI18n()
  return (
    <button
      className="room-link"
      type="button"
      onClick={() => {
        r.write('/dag ' + r.draft.replace(/^\/dag\s*/i, ''))
        input.current?.focus()
      }}
    >
      {t('dag.new')}
    </button>
  )
}
