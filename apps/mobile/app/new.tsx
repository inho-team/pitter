import { useNewTarget } from '../src/ui/use-new-target'
import { callTargets, exceptAssistant } from '@pitter/protocol'
import { router } from 'expo-router'
import { useEffect, useLayoutEffect, useState } from 'react'
import { View } from 'react-native'
import { t } from '../src/i18n'
import {
  agentsAt,
  assistantHost,
  openChat,
  places,
  planOf,
  startSettings,
  type Plan,
  type StartOptions,
  type StartPicks,
} from '../src/state/delegate'
import { useNewDraft } from '../src/ui/handoff'
import { drafts } from '../src/state/device-drafts'
import { gate } from '../src/state/press'
import { modelNow } from '../src/state/talk'
import { homeOf, type SessionRef } from '../src/state/views'
import { agentName, assistantName } from '../src/ui/names'
import { useMessageFiles } from '../src/ui/text-paste'
import { UploadFailed } from '../src/ui/attach'
import { talkDraft, whyFailed } from '../src/ui/composer'
import { Choice, Field } from '../src/ui/field'
import { Button, Card, openSession, Screen } from '../src/ui/parts'
import { useSuggest } from '../src/ui/suggest'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { PromptStarter } from '../src/ui/prompt-starter'
import { Picker } from '../src/ui/task-picker'

function useDestination() {
  const { given, review, lists, live, phase, who, setWho, where, setWhere } = useNewTarget()
  const [fresh, setFresh] = useState(false)
  const offline = phase.kind !== 'connected'
  const members = given.source ? [] : exceptAssistant(lists.teams?.members ?? [])
  const member = who?.kind === 'member' ? members.find((m) => m.id === who.id) : undefined
  const open = openChat(lists, member)
  const all = places(lists).filter((p) => !given.source || (p.hostId === given.host && p.worktreeId === given.worktree))
  const place = all.find((p) => p.hostId === where?.hostId && p.worktreeId === where.worktreeId)
  return {
    handoff: !!given.source,
    review,
    lists,
    live,
    offline,
    members,
    member,
    open,
    all,
    place,
    who,
    setWho,
    where,
    setWhere,
    fresh,
    setFresh,
  }
}

type Destination = ReturnType<typeof useDestination>

function useStartOptions(
  { live, offline, member, review }: Destination,
  target: Extract<Plan, { kind: 'create' }> | undefined,
) {
  const key = target ? `${target.hostId}/${target.worktreeId}/${target.agent}` : ''
  // The lists and choices belong to that computer, worktree and agent. Drop them when it changes.
  const [loaded, setLoaded] = useState<{ key: string; options?: StartOptions }>()
  const [picked, setPicked] = useState<{ key: string } & StartPicks>()
  const [confirming, setConfirming] = useState(false)
  const options = loaded?.key === key ? loaded.options : undefined
  const picks: StartPicks = picked?.key === key ? picked : {}
  const pick = (more: StartPicks) => setPicked({ ...picks, ...more, key })
  const { hostId, worktreeId, agent } = target ?? {}
  useEffect(() => {
    if (!hostId || !worktreeId || !agent || offline) return
    let current = true
    const at = `${hostId}/${worktreeId}/${agent}`
    live.startOptions({ hostId, worktreeId, agent }).then(
      (o) => current && setLoaded({ key: at, options: o }),
      // If it cannot be read, choose nothing and start with the defaults.
      () => current && setLoaded({ key: at }),
    )
    return () => {
      current = false
    }
  }, [live, hostId, worktreeId, agent, offline])
  const settings = startSettings(
    options,
    picks,
    member?.model ?? (review && review.agent === agent ? ('status' in review ? review.id : review.model) : undefined),
  )
  if (review && !settings.permissionMode) settings.permissionMode = 'ask'
  const model = options && modelNow(options.models, settings.model)
  const efforts = model?.efforts ?? []
  const effort = settings.effort ?? model?.defaultEffort
  return {
    target,
    key,
    loaded,
    options,
    picks,
    setPicked,
    pick,
    settings,
    model,
    efforts,
    effort,
    confirming,
    setConfirming,
  }
}

// Review and handoff text and picked files live outside the saved draft store.
function useNewServer(preview: boolean, attachments: boolean, busy: boolean) {
  const holdServer = preview || attachments || busy
  useLayoutEffect(() => (holdServer ? drafts.holdForm() : undefined), [holdServer])
}

/** Hands off a new task. What, to whom, and where are chosen on one screen. */
export default function New() {
  const destination = useDestination()
  const { lists, live, offline, who, where, fresh } = destination
  const [busy, setBusy] = useState(false)
  const [text, setText, restore, handoff, changed] = useNewDraft(busy, destination.review)
  const [problem, setProblem] = useState<string>()

  const files = useMessageFiles(text, setText, busy)
  // Who starts it and where is settled even before any text is written.
  const shape = planOf(lists, { text: '-', who, where, fresh })
  const plan = files.picked.some((file) => file.paste) ? shape : planOf(lists, { text, who, where, fresh })
  const target = shape.kind === 'create' ? shape : undefined
  const choices = useStartOptions(destination, target)
  const { key, settings } = choices
  const { hostId, worktreeId, agent } = target ?? {}
  const attachments = !!files.picked.length
  useNewServer(!!restore, attachments, busy)
  const starter = { text, busy, onChange: setText, host: hostId, worktree: worktreeId, attachments }
  const skillAgent = agent === 'claude' || agent === 'codex' ? agent : undefined
  const suggest = useSuggest({
    text,
    onText: setText,
    people: callTargets(lists.teams ?? { teams: [], members: [] }),
    codex: agent === 'codex',
    disabled: offline || busy,
    load:
      hostId && worktreeId && skillAgent
        ? { from: key, read: () => live.skills({ hostId, worktreeId, agent: skillAgent }) }
        : undefined,
  })

  const why = cannotStart(plan, attachments, offline) || changed(plan)
  const go = (session: SessionRef) => {
    router.back()
    openSession(session)
  }
  const start = () => {
    if (busy || why || files.blocked || !gate.tap()) return
    if (changed(plan)) {
      setProblem(t('control.changed'))
      return
    }
    if (plan.kind === 'continue') {
      // If there is unsent text, keep it and append. The user presses send after reading the chat.
      const key = talkDraft(plan.session)
      drafts.set(key, [drafts.get(key), text.trim()].filter(Boolean).join('\n\n'))
      setText('')
      return go(plan.session)
    }
    if (plan.kind !== 'create' && plan.kind !== 'assistant') return
    setBusy(true)
    setProblem(undefined)
    const said = text.trim()
    // Hand over the files first. If that fails, do not start the chat.
    files
      .upload()
      .then((ids) =>
        plan.kind === 'assistant'
          ? live.startAssistant(plan.hostId, said, ids)
          : live.create({
              hostId: plan.hostId,
              worktreeId: plan.worktreeId,
              agent: plan.agent,
              text: said,
              ...(handoff ? { handoff, pinned: true } : {}),
              ...(plan.memberId ? { memberId: plan.memberId } : {}),
              ...settings,
              ...(ids.length ? { files: ids } : {}),
            }),
      )
      .then(
        (session) => {
          setText('')
          files.clear()
          go(session)
        },
        (e: unknown) =>
          setProblem(
            e instanceof UploadFailed
              ? e.message
              : whyFailed(e, t('new.unknown'), (detail) => t('new.failed', { detail })),
          ),
      )
      .finally(() => setBusy(false))
  }

  return (
    <Screen sheet linked title={t('new.title')}>
      <View style={{ gap: SIZES['space.4'] }}>
        <Field
          label={t('new.text')}
          placeholder={t('new.placeholder')}
          multiline
          autoFocus={!text}
          value={text}
          editable={!busy}
          {...files.input(suggest.input)}
        />
        {!restore && <PromptStarter {...starter} />}
        {restore}
        {suggest.list}
        <View style={{ gap: SIZES['space.2'] }}>
          {files.list}
          <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
            <Button
              label={t('attach.photos')}
              accessibilityLabel={t('new.addPhotos')}
              disabled={files.busy || busy}
              onPress={files.addPhotos}
            />
            <Button
              label={t('attach.files')}
              accessibilityLabel={t('new.addFiles')}
              disabled={files.busy || busy}
              onPress={files.addFiles}
            />
          </View>
        </View>
        {destinationPickers(destination)}
        {startPickers(choices)}
        {problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        <Button
          kind="primary"
          label={busy ? t('new.starting') : t(plan.kind === 'continue' ? 'new.continue' : 'new.start')}
          busy={busy}
          disabled={!!why || files.blocked}
          onPress={start}
        />
        {why && (
          <Text kind="support" color="muted">
            {why}
          </Text>
        )}
      </View>
    </Screen>
  )
}

function destinationPickers({
  handoff,
  lists,
  member,
  members,
  open,
  who,
  setWho,
  where,
  setWhere,
  fresh,
  setFresh,
  place,
  all,
}: Destination) {
  const whoText =
    member?.name ??
    (who?.kind === 'agent'
      ? t('new.noBot', { agent: agentName(who.agent) })
      : who?.kind === 'assistant'
        ? assistantName(lists)
        : t('new.pick'))
  return (
    <>
      <Picker label={t('new.who')} value={whoText} chosen={!!who}>
        {(close) => (
          <>
            {!handoff && assistantHost(lists) !== undefined && (
              <Choice
                label={assistantName(lists)}
                help={t('new.assistantHelp')}
                on={who?.kind === 'assistant'}
                onPress={() => {
                  setWho({ kind: 'assistant' })
                  close()
                }}
              />
            )}
            {members.map((m) => (
              <Choice
                key={m.id}
                label={m.name}
                help={[m.role, agentName(m.engine)].filter(Boolean).join(' · ')}
                on={member?.id === m.id}
                onPress={() => {
                  setWho({ kind: 'member', id: m.id })
                  setFresh(false)
                  if (!where) setWhere(homeOf(lists, m.id))
                  close()
                }}
              />
            ))}
            {agentsAt(lists, where?.hostId).map((agent) => (
              <Choice
                key={agent}
                label={t('new.noBot', { agent: agentName(agent) })}
                on={who?.kind === 'agent' && who.agent === agent}
                onPress={() => {
                  setWho({ kind: 'agent', agent })
                  close()
                }}
              />
            ))}
          </>
        )}
      </Picker>
      {member && open && (
        <View style={{ gap: SIZES['space.2'] }}>
          <Text kind="support" color="muted">
            {t('new.busy', { name: member.name })}
          </Text>
          <Card>
            <Choice label={t('new.continue')} on={!fresh} onPress={() => setFresh(false)} />
            <Choice label={t('new.fresh')} on={fresh} onPress={() => setFresh(true)} />
          </Card>
        </View>
      )}
      {who?.kind !== 'assistant' && !(open && !fresh) && (
        <Picker
          label={t('new.where')}
          value={place ? [place.host, place.repo, place.name].join(' · ') : t('new.pick')}
          chosen={!!place}
        >
          {(close) =>
            all.length ? (
              all.map((p) => (
                <Choice
                  key={`${p.hostId}/${p.worktreeId}`}
                  label={p.name}
                  help={`${p.host} · ${p.repo}`}
                  on={p === place}
                  onPress={() => {
                    setWhere({ hostId: p.hostId, worktreeId: p.worktreeId })
                    close()
                  }}
                />
              ))
            ) : (
              <Text color="muted" style={{ padding: SIZES['space.4'] }}>
                {t('new.noPlace')}
              </Text>
            )
          }
        </Picker>
      )}
    </>
  )
}

function startPickers({
  target,
  key,
  loaded,
  options,
  picks,
  setPicked,
  pick,
  settings,
  model,
  efforts,
  effort,
  confirming,
  setConfirming,
}: ReturnType<typeof useStartOptions>) {
  return (
    <>
      {target && loaded?.key === key && !options && (
        <Text kind="support" color="muted">
          {t('new.optionsFailed')}
        </Text>
      )}
      {options && options.models.length > 0 && (
        <Picker label={t('options.model')} value={model?.label ?? t('new.auto')} chosen={!!model}>
          {(close) =>
            options.models.map((m) => (
              <Choice
                key={m.id}
                label={m.label}
                {...(m.isDefault ? { help: t('options.default') } : {})}
                on={m.id === model?.id}
                onPress={() => {
                  // Each model offers different reasoning efforts, so clear this too.
                  setPicked({
                    key,
                    model: m.id,
                    ...(picks.permissionMode ? { permissionMode: picks.permissionMode } : {}),
                  })
                  close()
                }}
              />
            ))
          }
        </Picker>
      )}
      {efforts.length > 0 && (
        <Picker
          label={t('options.effort')}
          value={efforts.find((e) => e.value === effort)?.label ?? t('new.auto')}
          chosen={!!effort}
        >
          {(close) =>
            efforts.map((e) => (
              <Choice
                key={e.value}
                label={e.label}
                on={e.value === effort}
                onPress={() => {
                  pick({ ...(model ? { model: model.id } : {}), effort: e.value })
                  close()
                }}
              />
            ))
          }
        </Picker>
      )}
      {options && options.permissionModes.length > 0 && (
        <Picker
          label={t('options.permission')}
          value={settings.permissionMode ? t(`perm.${settings.permissionMode}`) : t('new.ownMode')}
          chosen
        >
          {(close) => (
            <>
              <Choice
                label={t('new.ownMode')}
                on={!settings.permissionMode}
                onPress={() => {
                  const { permissionMode: _mode, ...rest } = picks
                  setPicked({ ...rest, key })
                  setConfirming(false)
                  close()
                }}
              />
              {options.permissionModes.map((m) => (
                <Choice
                  key={m}
                  label={t(`perm.${m}`)}
                  help={t(`perm.${m}.body`)}
                  on={m === settings.permissionMode}
                  onPress={() => {
                    // It will edit and run without asking, so confirm once more.
                    if (m === 'full-access' && m !== settings.permissionMode) return setConfirming(true)
                    setConfirming(false)
                    pick({ permissionMode: m })
                    close()
                  }}
                />
              ))}
              {confirming && (
                <View style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
                  <Text kind="row-title" color="strong" accessibilityRole="header">
                    {t('new.fullAccess')}
                  </Text>
                  <Text kind="support" color="need">
                    {t('perm.confirmBody')}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
                    <View style={{ flex: 1 }}>
                      <Button label={t('perm.cancel')} onPress={() => setConfirming(false)} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button
                        kind="danger"
                        label={t('perm.allow')}
                        onPress={() => {
                          setConfirming(false)
                          pick({ permissionMode: 'full-access' })
                          close()
                        }}
                      />
                    </View>
                  </View>
                </View>
              )}
            </>
          )}
        </Picker>
      )}
    </>
  )
}

function cannotStart(plan: Plan, hasFiles: boolean, offline: boolean) {
  return hasFiles && plan.kind === 'continue'
    ? t('new.filesContinue')
    : plan.kind === 'missing'
      ? t(({ text: 'new.needText', who: 'new.needWho', where: 'new.needWhere' } as const)[plan.what])
      : plan.kind === 'noAgent'
        ? t('new.noAgent', { agent: agentName(plan.agent) })
        : offline
          ? t('talk.offline')
          : undefined
}
