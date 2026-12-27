import type { AgentItem } from '@pitter/protocol'
import { usePitter, type PitterStore } from '../api/store.js'
import type { ComponentProps } from 'react'
import { ApprovalCard } from './ApprovalCard.js'
import { QuestionCard } from './QuestionCard.js'

/** Approval and question cards pinned above the composer. */
export function PendingPrompts({
  store,
  scope,
  items,
  onAnswer,
  onApprove,
  ...state
}: {
  store: PitterStore
  /** Keeps the same item ID and input state in another conversation from mixing. */
  scope: (string | undefined)[]
  items: AgentItem[]
  mobile: boolean
  disabled: boolean
  onAnswer: ComponentProps<typeof QuestionCard>['onAnswer']
  onApprove: ComponentProps<typeof ApprovalCard>['onApprove']
}) {
  const pending = usePitter(store, (s) => s.pendingDecisions)
  if (!items.length) return null
  return (
    <div className="approval-dock">
      {items.map((item) => {
        const key = JSON.stringify([...scope, item.id, item.revision])
        return item.kind === 'question' ? (
          <QuestionCard key={key} docked item={item} ask={item.ask!} onAnswer={onAnswer} {...state} />
        ) : (
          <ApprovalCard
            key={key}
            item={item}
            approval={item.approval!}
            onApprove={onApprove}
            {...state}
            disabled={state.disabled || !!pending?.has(key)}
          />
        )
      })}
    </div>
  )
}
