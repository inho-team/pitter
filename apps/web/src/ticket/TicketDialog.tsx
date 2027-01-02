import { ActionButton } from '../theme/ActionButton.js'
import { ArchiveLink } from '../worktree/ArchiveReview.js'
import { PromptStarter } from '../agent/PromptStarter.js'
import type { PitterStore } from '../api/store.js'
import { TicketComments } from '../ticket/TicketComments.js'
import { TicketLinks } from '../ticket/TicketLinks.js'
import { layers } from '../theme/layers.js'
import {
  ticketStatusChoices,
  ticketKey,
  type BrowserSpaceView,
  type Member,
  type Ticket,
  type TicketStatus,
} from '@pitter/protocol'
import { useState } from 'react'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { DeleteConfirm } from '../theme/DeleteConfirm.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { TextArea, TextInput } from '../theme/field.js'
import { Select, Suggest } from '../theme/pick.js'
import { KNOWN_TAGS } from './tags.js'
import { TicketChanges } from './TicketChanges.js'
import { TicketRuns } from './TicketRuns.js'
import { TicketSpaces } from './TicketSpaces.js'

export type TicketDraft = {
  title: string
  body: string
  tag: string
  assigneeId: string | null
  status: TicketStatus
  link: string
}

type Props = {
  store?: PitterStore
  seed?: import('./room-tickets.js').Seed | undefined
  onMessage?: (link: string) => void
  ticket?: Ticket
  /** 새 티켓의 처음 상태(칸반 열의 + Add card). */
  status?: TicketStatus
  members: Member[]
  onSave(d: TicketDraft): Promise<void>
  onDelete(): Promise<void>
  /** 담당 팀원에게 시킨다(저장한 뒤 부른다). */
  onStart(): void
  onClose(): void
  /** 연 티켓이 다른 화면에서 지워졌다(입력은 남기고 저장만 막는다). */
  gone?: boolean
  /** 에이전트의 브라우저 공간. 이 티켓의 것만 보인다. */
  spaces?: BrowserSpaceView[]
  onSpace?(id: string): void
}

export const draftOf = (k: Ticket | undefined, status: TicketStatus = 'todo'): TicketDraft => ({
  title: k?.title ?? '',
  body: k?.body ?? '',
  tag: k?.tag ?? '',
  assigneeId: k?.assigneeId ?? null,
  status: k?.status ?? status,
  link: k?.link ?? '',
})

/** Keep only the fields the user touched. Other fields follow live workflow updates. */
export function useTicketDraft(ticket: Ticket | undefined, status?: TicketStatus, seed?: Props['seed']) {
  const [initial] = useState(() => draftOf(ticket, status))
  const [fields, setFields] = useState<Partial<TicketDraft>>(() =>
    seed
      ? { title: seed.title ?? initial.title, body: seed.body ?? initial.body, link: seed.link ?? initial.link }
      : {},
  )
  const current = ticket ? draftOf(ticket) : initial
  const d = { ...current, ...fields }
  const clean = { ...d, title: d.title.trim(), tag: d.tag.trim(), link: d.link.trim() }
  const changed = (Object.keys(fields) as (keyof TicketDraft)[]).some((key) => clean[key] !== current[key])
  const update = (patch: Partial<TicketDraft>) => setFields((prev) => ({ ...prev, ...patch }))
  return { d, clean, update, changed }
}
function TicketAction({
  ticket,
  assignee,
  disabled,
  open,
  start,
}: {
  ticket: Ticket | undefined
  assignee: Member | undefined
  disabled: boolean | undefined
  open(): void
  start(): void
}) {
  const { t } = useI18n()
  if (!ticket) return null
  if (ticket.session || ticket.thread)
    return (
      <ActionButton disabled={disabled} onClick={open}>
        {t('dag.open')}
      </ActionButton>
    )
  return assignee ? (
    <ActionButton disabled={disabled} onClick={start}>
      {t('ticket.startWith', { name: assignee.name })}
    </ActionButton>
  ) : null
}

/** 티켓 대화상자(시안에 없어 만든 것): 제목·설명·태그·담당·상태·링크, Start with 팀원, 두 번 눌러 삭제. */
export function TicketDialog({
  store,
  ticket,
  seed,
  onMessage,
  status,
  members,
  onSave,
  onDelete,
  onStart,
  onClose,
  gone,
  spaces,
  onSpace,
}: Props) {
  const { t } = useI18n()
  const { d, clean, update, changed } = useTicketDraft(ticket, status, seed)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const creating = !ticket && !gone
  const assignee = members.find((m) => m.id === d.assigneeId)
  const cannotSave = busy || !clean.title || gone
  const run = (p: () => Promise<void>, after: () => void) => {
    setBusy(true)
    p().then(after, () => setBusy(false))
  }
  /** 고친 글이 있으면 저장한 뒤 이동한다. 저장할 수 없으면 그대로 둔다. */
  const afterSave = (navigate: () => void) => {
    if (cannotSave) return
    const go = () => {
      navigate()
      onClose()
    }
    if (!changed) return go()
    run(() => onSave(clean), go)
  }
  const save = () => {
    if (!cannotSave) run(() => onSave(clean), onClose)
  }
  return (
    <DialogFrame
      title={ticket ? ticketKey(ticket) : gone ? t('ticket.goneTitle') : t('ticket.new')}
      maxWidth={560}
      zIndex={layers.dialog}
      onClose={onClose}
      {...(gone ? { alert: t('ticket.gone') } : {})}
      footer={
        confirm && ticket ? (
          <DeleteConfirm
            question={t('ticket.deleteConfirm', { key: ticketKey(ticket) })}
            busy={busy}
            onCancel={() => setConfirm(false)}
            onDelete={() => run(onDelete, onClose)}
          />
        ) : (
          <>
            {ticket && (
              <ActionButton variant="danger" onClick={() => setConfirm(true)}>
                {t('ticket.delete')}
              </ActionButton>
            )}
            <span style={{ flex: 1 }} />
            <TicketAction
              ticket={ticket}
              assignee={assignee}
              disabled={cannotSave}
              open={() => afterSave(onStart)}
              start={() =>
                run(
                  () => onSave(clean),
                  () => {
                    onStart()
                    onClose()
                  },
                )
              }
            />
            <ActionButton onClick={onClose}>{t('member.cancel')}</ActionButton>
            <ActionButton disabled={cannotSave} onClick={save} variant="primary">
              {ticket || gone ? t('member.save') : t('ticket.create')}
            </ActionButton>
          </>
        )
      }
    >
      <div className="ui-form">
        <TicketLinks ticket={ticket} />
        <PickupStatus ticket={ticket} />
        <TextInput
          autoFocus
          label={t('ticket.title')}
          maxLength={200}
          value={d.title}
          onKeyDown={(event) => {
            if (
              !creating ||
              event.key !== 'Enter' ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229 ||
              event.altKey ||
              event.metaKey ||
              event.shiftKey ||
              event.defaultPrevented
            )
              return
            event.preventDefault()
            if (!event.repeat) save()
          }}
          onChange={(title) => update({ title })}
        />
        <TextArea
          placeholder={creating ? t('starter.placeholder') : undefined}
          label={t('ticket.body')}
          maxLength={8000}
          rows={6}
          value={d.body}
          onChange={(body) => update({ body })}
        />
        {creating && (
          <PromptStarter store={store} text={d.body} busy={busy} max={8000} onChange={(body) => update({ body })} />
        )}
        <div className="ui-pair">
          <Select<TicketStatus>
            label={t('ticket.statusLabel')}
            value={d.status}
            onChange={(status) => update({ status })}
            options={ticketStatusChoices(ticket).map((s) => ({
              value: s,
              label: t(`ticket.status.${s}`),
            }))}
          />
          <Select
            label={t('ticket.assignee')}
            value={d.assigneeId ?? ''}
            onChange={(id) => update({ assigneeId: id || null })}
            options={[
              { value: '', label: t('ticket.unassigned') },
              ...members.map((m) => ({
                value: m.id,
                label: m.name,
                sub: m.role,
                icon: <Avatar m={m} size={20} font={10} />,
              })),
            ]}
          />
          <Suggest
            label={t('ticket.tag')}
            maxLength={24}
            value={d.tag}
            options={KNOWN_TAGS}
            onChange={(tag) => update({ tag })}
          />
          <TextInput
            label={t('ticket.link')}
            maxLength={200}
            placeholder="PR #52"
            value={d.link}
            onChange={(link) => update({ link })}
          />
        </div>
        {ticket && store && (
          <>
            <ArchiveLink ticket={ticket} afterSave={afterSave} />
            <TicketChanges store={store} ticket={ticket} afterSave={afterSave} />
            <TicketRuns store={store} ticketId={ticket.id} afterSave={afterSave} />
          </>
        )}
        <TicketComments store={store} ticket={ticket} onMessage={onMessage} />
        {ticket && (
          <TicketSpaces ticket={ticket} spaces={spaces ?? []} onOpen={(id) => afterSave(() => onSpace?.(id))} />
        )}
      </div>
    </DialogFrame>
  )
}

function PickupStatus({ ticket }: { ticket: Ticket | undefined }) {
  const { t } = useI18n()
  if (!ticket?.dispatch) return null
  return <div role="status">{t(`ticket.dispatch.${ticket.dispatch}`)}</div>
}
