import { ASSISTANT_ID, ENGINES } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { teams as teamsApi } from '../../src/connection/api'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import {
  assistantPatch,
  BOT_LIMITS,
  botFormOf,
  botInput,
  botPatch,
  botProblem,
  EMPTY_BOT,
  pickEngine,
  type BotForm,
} from '../../src/state/bots'
import { assistantBot, findSession, sessionRow, workRows } from '../../src/state/views'
import { BotLine } from '../../src/ui/bot-line'
import { BOT_SWATCHES, Group, RemoveCard, saveProblem } from '../../src/ui/bot-forms'
import { agentName } from '../../src/ui/names'
import { Check, Choice, Field, Swatches } from '../../src/ui/field'
import { Button, Card, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'

const NEW = 'new'

function useBotEditor() {
  const { id, remove } = useLocalSearchParams<{ id: string; remove?: string }>()
  const { lists, session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? teamsApi(fetch, c) : undefined), [c])
  const all = lists.teams
  const { bot: assistant } = id === ASSISTANT_ID ? assistantBot(lists) : {}
  const member = id === NEW ? undefined : (assistant ?? all?.members.find((m) => m.id === id))
  // Send only the edited fields, so changes made on the computer after opening are not overwritten.
  const [edited, setEdited] = useState<BotForm>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState(remove === '1' && id !== ASSISTANT_ID)
  const now = useNow()

  const head = {
    back: true,
    linked: true,
    title: t(id === NEW ? 'bot.new' : id === ASSISTANT_ID ? 'bot.editAssistant' : 'bot.edit'),
  }
  return {
    id,
    lists,
    phase,
    api,
    all,
    assistant,
    member,
    edited,
    setEdited,
    busy,
    setBusy,
    problem,
    setProblem,
    removing,
    setRemoving,
    now,
    head,
  }
}

type Editor = ReturnType<typeof useBotEditor>
type Teams = NonNullable<Editor['all']>

/** Edits one Bot (id) or creates one (new). The assistant cannot be deleted, but it can start a new conversation instead. */
export default function Bot() {
  const editor = useBotEditor()
  const { id, all, member, head } = editor
  if (!all)
    return (
      <Screen {...head}>
        <Waiting />
      </Screen>
    )
  if (id !== NEW && !member)
    return (
      <Screen {...head}>
        <Note>{t('bot.gone')}</Note>
      </Screen>
    )

  return botForm(editor, all)
}

function visible(patch: ReturnType<typeof botPatch>) {
  if (!patch) return
  const { name, role, color, teamIds } = patch
  if (name === undefined && role === undefined && color === undefined && teamIds === undefined) return
  return {
    ...(name !== undefined ? { name } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(color ? { color } : {}),
    ...(teamIds ? { teamIds } : {}),
  }
}

function botForm(editor: Editor, all: Teams) {
  const { member, assistant, edited, phase, busy, api, setBusy, setProblem, removing, head, setRemoving, problem } =
    editor
  const current = member ? botFormOf(member, all.teams) : EMPTY_BOT
  // A chat approval may have changed the hidden settings while this form was open.
  const form =
    member && edited
      ? { ...current, name: edited.name, role: edited.role, color: edited.color, teamIds: edited.teamIds }
      : (edited ?? current)
  const bad = botProblem(form)
  const change = member && !assistant ? visible(botPatch(member, all.teams, form)) : undefined
  const off = phase.kind !== 'connected' || busy || !api

  const run = async (work: () => Promise<unknown>) => {
    if (off) return
    setBusy(true)
    setProblem('')
    try {
      await work()
      router.back()
    } catch (e) {
      setProblem(saveProblem(e))
      setBusy(false)
    }
  }
  const save = () => {
    if (bad || !api) return
    if (assistant) {
      const patch = visible(assistantPatch(assistant, form))
      return patch ? void run(() => api.patchAssistant(patch)) : router.back()
    }
    if (!member) return void run(() => api.createBot(botInput(form)))
    if (!change) return router.back()
    void run(() => api.patchBot(member.id, change))
  }

  // Below the long form, the delete confirmation would be pushed off screen, so show only this card instead of the form.
  if (member && removing)
    return (
      <Screen {...head} subtitle={member.name}>
        <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
          <RemoveCard
            title={assistant ? t('bot.renewTitle') : t('bot.removeTitle', { name: member.name })}
            body={t(assistant ? 'bot.renewBody' : 'bot.removeBody')}
            {...(assistant ? { confirm: t('bot.renew') } : {})}
            busy={busy}
            disabled={off}
            onCancel={() => setRemoving(false)}
            onRemove={() => api && void run(() => (assistant ? api.renewAssistant() : api.removeBot(member.id)))}
          />
          {!!problem && (
            <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
              {problem}
            </Text>
          )}
        </View>
      </Screen>
    )
  return (
    <Screen {...head} subtitle={member?.name}>
      <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
        {botFields(editor, all, form)}
        {botSessions(editor, all)}
        {botActions(editor, bad, off, save)}
      </View>
    </Screen>
  )
}

function botFields({ member, assistant, busy, setEdited }: Editor, all: Teams, form: BotForm) {
  const set = <K extends keyof BotForm>(k: K, v: BotForm[K]) => setEdited({ ...form, [k]: v })
  return (
    <>
      <Field
        label={t('bot.name')}
        value={form.name}
        autoFocus={!member}
        maxLength={BOT_LIMITS.name}
        editable={!busy}
        onChangeText={(v) => set('name', v)}
      />
      <Field
        label={t('bot.role')}
        placeholder={t('bot.rolePlaceholder')}
        value={form.role}
        maxLength={BOT_LIMITS.role}
        editable={!busy}
        onChangeText={(v) => set('role', v)}
      />
      <Group label={t('bot.color')}>
        <Swatches
          colors={BOT_SWATCHES}
          names={(_id, i) => t('bot.colorN', { n: i + 1 })}
          value={form.color}
          disabled={busy}
          onPick={(v) => set('color', v)}
        />
      </Group>
      {!member && (
        <Group label={t('bot.engine')}>
          <Card accessibilityRole="radiogroup">
            {ENGINES.map((e, i) => (
              <Choice
                key={e}
                first={i === 0}
                label={agentName(e)}
                on={form.engine === e}
                disabled={busy}
                onPress={() => setEdited(pickEngine(form, e, !!assistant))}
              />
            ))}
          </Card>
        </Group>
      )}
      {!assistant && all.teams.length > 0 && (
        <Group label={t('bot.teams')}>
          <Card>
            {all.teams.map((team, i) => (
              <Check
                key={team.id}
                first={i === 0}
                label={team.name}
                on={form.teamIds.includes(team.id)}
                disabled={busy}
                onPress={() =>
                  set(
                    'teamIds',
                    form.teamIds.includes(team.id)
                      ? form.teamIds.filter((x) => x !== team.id)
                      : [...form.teamIds, team.id],
                  )
                }
              />
            ))}
          </Card>
        </Group>
      )}
    </>
  )
}

function botSessions({ id, lists, member, assistant, now }: Editor, all: Teams) {
  const chat = all.members.find((m) => m.id === id)?.session
  const main = chat && findSession(lists, chat)
  const works = member ? workRows(lists, member.id) : []
  return (
    <>
      {main && !assistant && (
        <Group label={t('dm.main')}>
          <BotLine row={sessionRow(lists, main)} now={now} />
        </Group>
      )}
      {!!works.length && (
        <Group label={t('bot.works')}>
          {works.map((row) => (
            <BotLine key={row.key} row={row} now={now} />
          ))}
        </Group>
      )}
    </>
  )
}

function botActions(
  { edited, problem, busy, member, assistant, all, setRemoving }: Editor,
  bad: ReturnType<typeof botProblem>,
  off: boolean,
  save: () => void,
) {
  return (
    <>
      {bad && (bad.why !== 'empty' || !!edited) && (
        <Text kind="support" color="need">
          {t(`bot.bad.${bad.why}`, { field: t(`bot.${bad.field}`) })}
        </Text>
      )}
      {!!problem && (
        <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {problem}
        </Text>
      )}
      <Button kind="primary" label={t('bot.save')} busy={busy} disabled={off || !!bad} onPress={save} />
      {member && (!assistant || all?.assistant) && (
        <Button
          kind={assistant ? 'text' : 'text-danger'}
          label={t(assistant ? 'bot.renew' : 'bot.removeBot')}
          disabled={off}
          onPress={() => setRemoving(true)}
        />
      )}
    </>
  )
}
