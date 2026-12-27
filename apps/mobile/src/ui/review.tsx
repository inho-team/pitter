import type { ReviewCheck, PullRequest } from '@pitter/protocol'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../connection/provider'
import { failedCheck, reviewApi, type ReviewData } from '../connection/review'
import { t } from '../i18n'
import { agentsAt } from '../state/delegate'
import { Button, openSession } from './parts'
import { Field } from './field'
import { Text } from './theme'
import { SIZES } from './tokens'

type Props = { host: string; id: string; initial?: ReviewData }
function prompt(pr: PullRequest, check: ReviewCheck) {
  const data = JSON.stringify({
    pr: pr.number,
    head: pr.head,
    check: check.name,
    run: check.checkRunId,
    url: check.url,
  })
  return t('review.prompt') + '\n' + data
}

export function Review({ host, id, initial }: Props) {
  const { session, phase, lists, live } = useConnection()
  const [data, setData] = useState<ReviewData | undefined>(initial)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [message, setMessage] = useState('')
  const [check, setCheck] = useState<ReviewCheck>()
  const [draft, setDraft] = useState('')
  if (session.kind !== 'paired') return null
  const api = reviewApi(fetch, session.credentials, host, id)
  const disabled = phase.kind !== 'connected' || busy
  const run = async (action: () => Promise<void>, write = false) => {
    if (disabled || lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      await action()
    } catch {
      setMessage(t(write ? 'changes.unknown' : 'review.failed'))
      setData(undefined)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const refresh = async () => {
    setCheck(undefined)
    const next = await api.read()
    setData(next)
    setTitle(next.draft?.title ?? '')
    setBody(next.draft?.body ?? '')
  }
  const create = async () => {
    const s = data?.status
    if (!s?.repo || !s.base || !s.branch || !data?.draft) return
    const result = await api.create({
      worktree: id,
      repo: s.repo,
      branch: s.branch,
      base: s.base,
      title,
      body,
      draft: false,
      push: false,
    })
    setData(undefined)
    if (result.state === 'unknown') return setMessage(t('changes.unknown'))
    if (result.state === 'failed') return setMessage(result.message)
    setMessage(t('review.created'))
  }
  const pr = data?.status.pr
  const delegate = async (agent: string) => {
    if (!pr || !check) return
    const latest = await api.read()
    const current = latest.status.pr
    if (
      current?.url !== pr.url ||
      current.head !== pr.head ||
      !latest.checks?.some(
        (c) =>
          failedCheck(c) &&
          c.name === check.name &&
          c.checkRunId === check.checkRunId &&
          c.url === check.url &&
          c.completedAt === check.completedAt,
      )
    ) {
      setCheck(undefined)
      setData(latest)
      setMessage(t('review.changed'))
      return
    }
    const ref = await live.create({ hostId: host, worktreeId: id, agent, text: draft })
    setCheck(undefined)
    openSession(ref)
  }
  return (
    <View style={{ gap: SIZES['space.2'], marginTop: SIZES['space.3'] }}>
      <Button label={t('review.refresh')} busy={busy} disabled={disabled} onPress={() => void run(refresh)} />
      {message !== '' && <Text accessibilityLiveRegion="polite">{message}</Text>}
      {data?.draft && (
        <>
          <Text>
            {data.status.repo?.owner}/{data.status.repo?.repo} · {data.status.branch} → {data.status.base}
          </Text>
          <Field label={t('review.title')} value={title} onChangeText={setTitle} maxLength={250} editable={!busy} />
          <Field
            label={t('review.body')}
            value={body}
            onChangeText={setBody}
            multiline
            maxLength={60000}
            editable={!busy}
          />
          <Button
            label={t('review.create')}
            disabled={disabled || !title.trim()}
            onPress={() => void run(create, true)}
          />
        </>
      )}
      {data && !pr && !data.draft && <Text>{t('review.blocked')}</Text>}
      {pr && (
        <Text selectable>
          #{pr.number} {pr.title} · {t(`review.${pr.checks}`)}
        </Text>
      )}
      {pr &&
        data?.checks?.filter(failedCheck).map((c, i) => (
          <Button
            key={i}
            label={t('review.fix', { name: c.name })}
            disabled={disabled}
            onPress={() => {
              setCheck(c)
              setDraft(prompt(pr, c))
            }}
          />
        ))}
      {pr && check && (
        <>
          <Field label={t('review.task')} multiline value={draft} onChangeText={setDraft} editable={!busy} />
          {agentsAt(lists, host).map((agent) => (
            <Button
              key={agent}
              label={t('review.send', { agent })}
              disabled={disabled || !draft.trim()}
              onPress={() => void run(() => delegate(agent), true)}
            />
          ))}
        </>
      )}
    </View>
  )
}
