import { GitHubPullRequestUrl, KOREAN_TEXT, ticketStatusChoices, type Ticket, type TicketPatch } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useLayoutEffect, useMemo, useState } from 'react'
import { Linking, View } from 'react-native'
import { Problem, UnlockCard } from '../../src/ui/knowledge-parts'
import { useWork, type Act } from '../../src/ui/use-work'
import { RequestFailed } from '../../src/connection/api'
import { tickets as ticketsApi } from '../../src/connection/planning'
import { useConnection } from '../../src/connection/provider'
import { lang, t } from '../../src/i18n'
import { drafts } from '../../src/state/device-drafts'
import {
  EMPTY_FORM,
  formOf,
  formProblem,
  inputOf,
  patchOf,
  ticketView,
  type TicketForm,
  type TicketView,
} from '../../src/state/tickets'
import { PromptStarter } from '../../src/ui/prompt-starter'
import { Check, Choice, Field } from '../../src/ui/field'
import { Button, Card, Note, Screen, SectionTitle, Waiting, sessionHref } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

const NEW = 'new'

// Switching servers remounts this screen and discards the local form.
function useTicketServer(form: TicketForm | undefined, busy: boolean) {
  const holdServer = !!form || busy
  useLayoutEffect(() => (holdServer ? drafts.holdForm() : undefined), [holdServer])
}

function problemOf(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason === 'unreachable') return t('ticket.offline')
  // RequestFailed already translated the detail. Only show fixed messages from the active language.
  const detail = e.detail
  const known = detail && KOREAN_TEXT.some(([en, ko]) => !en.includes('{') && detail === (lang === 'ko' ? ko : en))
  return known ? t('ticket.failed', { detail }) : t('ticket.tryAgain')
}

function useTicketEditor(id: string) {
  const { lists, session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? ticketsApi(fetch, c) : undefined), [c])
  const view = id === NEW ? undefined : ticketView(lists, id)
  const [form, setForm] = useState<TicketForm | undefined>(id === NEW ? EMPTY_FORM : undefined)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const off = phase.kind !== 'connected' || busy || !api

  useTicketServer(form, busy)

  const run = async (work: () => Promise<unknown>, then?: () => void) => {
    if (off) return
    setBusy(true)
    setProblem('')
    try {
      await work()
      then?.()
    } catch (e) {
      setProblem(problemOf(e))
    } finally {
      setBusy(false)
    }
  }
  const patch = (p: TicketPatch) => view && api && void run(() => api.patch(view.ticket.id, p))
  return { lists, view, api, form, setForm, busy, problem, off, run, patch }
}

/** One ticket. Change its status and assigned Bot, edit it, delete it, or hand it to a Bot. If id is new, it creates one. */
export default function TicketScreen() {
  const { id, roomId } = useLocalSearchParams<{ id: string; roomId?: string }>()
  const { lists, view, api, form, setForm, busy, problem, off: unavailable, run, patch } = useTicketEditor(id)
  const { handoff, off, editingBlocked } = useHandoff(busy, unavailable)
  const [removing, setRemoving] = useState(false)
  const alert = !!problem && (
    <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {problem}
    </Text>
  )

  if (form) {
    const bad = formProblem(form)
    const change = view ? patchOf(view.ticket, form) : undefined
    const save = () => {
      if (bad || !api) return
      if (!view) return void run(() => api.create({ ...inputOf(form), ...roomOrigin(roomId) }), router.back)
      if (!change) return setForm(undefined)
      void run(
        () => api.patch(view.ticket.id, change),
        () => setForm(undefined),
      )
    }
    const set = (k: keyof TicketForm) => (text: string) => setForm({ ...form, [k]: text })
    return (
      <Screen back linked title={t(view ? 'ticket.edit' : 'ticket.new')} subtitle={view?.key}>
        <View style={{ gap: SIZES['space.4'] }}>
          <Field
            label={t('ticket.title')}
            value={form.title}
            autoFocus={!view}
            editable={!busy}
            onChangeText={set('title')}
          />
          <TicketBody creating={id === NEW} busy={busy} value={form.body} change={set('body')} />
          <Field
            label={t('ticket.tag')}
            value={form.tag}
            autoCapitalize="none"
            editable={!busy}
            onChangeText={set('tag')}
          />
          <Field
            label={t('ticket.link')}
            hint={t('ticket.linkHint')}
            value={form.link}
            autoCapitalize="none"
            editable={!busy}
            onChangeText={set('link')}
          />
          {bad && (bad.why === 'long' || form.title.length > 0) && (
            <Text kind="support" color="need">
              {t(`ticket.bad.${bad.why}`, { field: t(`ticket.${bad.field}`) })}
            </Text>
          )}
          {alert}
          <Button kind="primary" label={t('ticket.save')} busy={busy} disabled={off || !!bad} onPress={save} />
          <Button
            label={t('changes.cancel')}
            disabled={busy}
            onPress={() => (view ? setForm(undefined) : router.back())}
          />
        </View>
      </Screen>
    )
  }

  if (!view)
    return (
      <Screen back linked title={t('tab.tickets')}>
        {lists.tickets ? <Note>{t('ticket.gone')}</Note> : <Waiting />}
      </Screen>
    )

  const { ticket } = view
  const members = lists.teams?.members ?? []
  return (
    <Screen back linked title={view.key} subtitle={t(`tickets.${ticket.status}`)}>
      <View style={{ gap: SIZES['space.2'] }}>
        <Text kind="row-title" color="strong" selectable accessibilityRole="header">
          {ticket.title}
        </Text>
        {!!(ticket.tag || ticket.link) && (
          <Text kind="location" color="muted" selectable>
            {[ticket.tag, ticket.link].filter(Boolean).join(' · ')}
          </Text>
        )}
        <Text selectable color={ticket.body.trim() ? 'body' : 'muted'}>
          {ticket.body.trim() || t('ticket.noBody')}
        </Text>
        <PullRequest link={ticket.link} />
        <Comments ticket={ticket} />
        <TicketAnswers ticket={ticket} api={api} disabled={off} run={run} />
        <Dispatch ticket={ticket} />
        <Problem>{handoff.problem}</Problem>
        <UnlockCard act={handoff} />
        {alert}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'], marginTop: SIZES['space.4'] }}>
        <Handoff view={view} api={api} off={off} handoff={handoff} />
        <Button label={t('ticket.edit')} disabled={editingBlocked} onPress={() => setForm(formOf(ticket))} />
        <Button label={t('ticket.remove')} disabled={off} onPress={() => setRemoving(true)} />
      </View>
      {removing && (
        <Card style={{ marginTop: SIZES['space.3'], padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
          <Text kind="row-title" color="strong" accessibilityRole="header">
            {t('ticket.removeTitle', { key: view.key })}
          </Text>
          <Text kind="support" color="need">
            {t('ticket.removeBody')}
          </Text>
          <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
            <View style={{ flex: 1 }}>
              <Button label={t('changes.cancel')} onPress={() => setRemoving(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                kind="danger"
                label={t('ticket.remove')}
                busy={busy}
                disabled={off}
                onPress={() => api && void run(() => api.remove(ticket.id), router.back)}
              />
            </View>
          </View>
        </Card>
      )}

      <SectionTitle>{t('ticket.status')}</SectionTitle>
      <Card accessibilityRole="radiogroup">
        {ticketStatusChoices(ticket).map((s, i) => (
          <Choice
            key={s}
            first={i === 0}
            label={t(`tickets.${s}`)}
            on={ticket.status === s}
            disabled={off}
            onPress={() => ticket.status !== s && patch({ status: s })}
          />
        ))}
      </Card>

      <SectionTitle>{t('ticket.assignee')}</SectionTitle>
      <Card accessibilityRole="radiogroup">
        <Choice
          first
          label={t('tickets.unassigned')}
          on={!view.assignee}
          disabled={off}
          onPress={() => ticket.assigneeId !== null && patch({ assigneeId: null })}
        />
        {members.map((m) => (
          <Choice
            key={m.id}
            label={m.name}
            {...(m.role ? { help: m.role } : {})}
            on={ticket.assigneeId === m.id}
            disabled={off}
            onPress={() => ticket.assigneeId !== m.id && patch({ assigneeId: m.id })}
          />
        ))}
      </Card>
    </Screen>
  )
}

function Dispatch({ ticket }: { ticket: Ticket }) {
  if (!ticket.dispatch || ticket.thread || ticket.session) return null
  return <Note>{t(`ticket.dispatch.${ticket.dispatch}`)}</Note>
}

function useHandoff(busy: boolean, unavailable: boolean) {
  const handoff = useWork(() => t('ticket.checkStart'))
  const pending = handoff.busy || handoff.locked
  useTicketServer(undefined, pending)
  return { handoff, off: unavailable || pending, editingBlocked: busy || pending }
}

function Handoff({
  view,
  api,
  off,
  handoff,
}: {
  view: TicketView
  api: ReturnType<typeof ticketsApi> | undefined
  off: boolean
  handoff: Act
}) {
  const { lists } = useConnection()
  const { ticket } = view
  const thread = (target: NonNullable<Ticket['thread']>) =>
    router.push({ pathname: '/room/[id]', params: { id: target.roomId, thread: target.threadId } })
  const activeRun = lists.workflows?.runs.find(
    (r) => r.ticketId === ticket.id && (r.status === 'running' || r.status === 'waiting'),
  )
  const hand = () => {
    if (off || !api || !ticket.assigneeId) return
    handoff.admin(async (token) => {
      const snapshot = await api.start(ticket.id, token)
      const updated = snapshot.tickets.find((item) => item.id === ticket.id)
      if (updated?.thread) thread(updated.thread)
      else if (updated?.session) router.push(sessionHref(updated.session))
      else if (!updated?.dispatch && !updated?.runId) throw new RequestFailed('refused')
    })
  }
  const starting = ticket.dispatch === 'waiting' || ticket.dispatch === 'starting'
  return ticket.thread ? (
    <Button label={t('room.thread')} onPress={() => thread(ticket.thread!)} />
  ) : ticket.session ? (
    <Button label={t('room.session')} onPress={() => router.push(sessionHref(ticket.session!))} />
  ) : activeRun ? (
    <Button
      label={t('flow.open')}
      onPress={() => router.push({ pathname: '/run/[id]', params: { id: activeRun.id } })}
    />
  ) : view.assignee && ticket.status !== 'done' && !starting ? (
    <Button kind="primary" label={t('ticket.hand', { name: view.assignee })} disabled={off} onPress={hand} />
  ) : null
}

function PullRequest({ link }: { link: string }) {
  const action = useWork(() => t('ticket.prError'))
  if (!GitHubPullRequestUrl.safeParse(link).success) return null
  return (
    <>
      <Button
        label={t('ticket.openPr', { number: link.slice(link.lastIndexOf('/') + 1) })}
        busy={action.busy}
        onPress={() =>
          action.run(async () => {
            await Linking.openURL(link)
          })
        }
      />
      <Problem>{action.problem}</Problem>
    </>
  )
}

function TicketBody({
  creating,
  busy,
  value,
  change,
}: {
  creating: boolean
  busy: boolean
  value: string
  change(text: string): void
}) {
  return (
    <>
      {creating && <PromptStarter text={value} onChange={change} busy={busy} max={8000} />}
      <Field
        label={t('ticket.body')}
        {...(creating ? { placeholder: t('new.placeholder') } : {})}
        value={value}
        multiline
        editable={!busy}
        onChangeText={change}
      />
    </>
  )
}

function TicketAnswers({
  ticket,
  api,
  disabled,
  run,
}: {
  ticket: Ticket
  api: ReturnType<typeof ticketsApi> | undefined
  disabled: boolean
  run: ReturnType<typeof useTicketEditor>['run']
}) {
  const question = ticket.question
  if (!question || !api) return null
  return (
    <Answers
      key={question.eventId + ':' + question.decisions[0]!.prompt}
      question={question}
      disabled={disabled}
      send={(body, clear) => void run(() => api.answer(ticket.id, body, question.eventId), clear)}
    />
  )
}

function Answers({
  question,
  disabled,
  send,
}: {
  question: NonNullable<Ticket['question']>
  disabled: boolean
  send: (body: string, clear?: () => void) => void
}) {
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const d = question.decisions[0]!
  const Option = d.multi ? Check : Choice
  function answer(labels: string[]) {
    send(d.prompt + ' → ' + labels.join(', '), () => {
      setSelected([])
      setText('')
    })
  }
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="row-title">{t('tickets.needs_you')}</Text>
      <Text selectable>{d.prompt}</Text>
      {d.options.map(({ label, detail }, i) => (
        <Option
          key={label}
          first={i === 0}
          label={label + (i === d.recommended ? ' · ' + t('ticket.recommended') : '') + (detail ? ' — ' + detail : '')}
          on={selected.includes(label)}
          disabled={disabled}
          onPress={() => {
            if (!d.multi) answer([label])
            else setSelected(selected.includes(label) ? selected.filter((x) => x !== label) : [...selected, label])
          }}
        />
      ))}
      <Field label={t('ticket.freeAnswer')} value={text} editable={!disabled} onChangeText={setText} />
      <Button
        label={t('ticket.sendAnswer')}
        disabled={disabled || (!text.trim() && !selected.length)}
        onPress={() => answer(text.trim() ? [text.trim()] : selected)}
      />
    </View>
  )
}
function Comments({ ticket }: { ticket: Ticket }) {
  const seen = new Set([ticket.link])
  return (
    <>
      {!!ticket.comments?.length && (
        <Text kind="row-title" accessibilityRole="header">
          {t('ticket.comments')}
        </Text>
      )}
      {ticket.comments?.map((c) => {
        const first = !seen.has(c.body)
        seen.add(c.body)
        return (
          <View key={c.id}>
            <Text selectable>
              {c.authorName && c.authorName + ' · '}
              {c.body}
            </Text>
            {first && <PullRequest link={c.body} />}
          </View>
        )
      })}
    </>
  )
}

function roomOrigin(roomId?: string) {
  return roomId ? { roomId, source: 'channel' as const } : {}
}
