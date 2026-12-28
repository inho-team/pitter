import { useFloorPreview } from '../src/ui/floor-preview'
import type { WorkCard, VideoJob } from '@pitter/protocol'
import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState, useMemo } from 'react'
import { View } from 'react-native'
import { useConnection, useRooms } from '../src/connection/provider'
import { t } from '../src/i18n'
import { floorRows, floorState, retainFloor, watchFloor, type FloorRow } from '../src/state/work-floor'
import { Button, Card, Note, Waiting, Screen, openSession, openTerminal, clock } from '../src/ui/parts'
import { Text, useColors } from '../src/ui/theme'

const labels = {
  working: 'status.work',
  attention: 'status.need',
  done: 'status.done',
  unknown: 'offline.title',
  all: 'filter.all',
} as const
const filters = ['all', 'working', 'attention'] as const

export default function Floor() {
  const { live, lists, phase, seenAt, session } = useConnection()
  const { data } = useRooms()
  const [cards, setCards] = useState<WorkCard[]>()
  const [now, setNow] = useState(Date.now)
  const [filter, select] = useState<(typeof filters)[number]>('all')
  const online = phase.kind === 'connected'
  const origin = session.kind === 'paired' ? session.credentials.origin : undefined
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now())
      const timer = setInterval(() => setNow(Date.now()), 3000)
      const stop = online && origin ? watchFloor(live, setCards) : undefined
      if (online || !origin) setCards(undefined)
      return () => {
        clearInterval(timer)
        stop?.()
      }
    }, [live, online, origin]),
  )
  const stale = !online && seenAt !== undefined && now - seenAt >= 600000
  const current = useMemo(
    () => ({ origin, online, items: cards && !stale ? floorRows(lists, data, cards, now) : [] }),
    [origin, online, cards, stale, lists, data, now],
  )
  const [snapshot, setSnapshot] = useState({ current, rows: current.items })
  if (snapshot.current !== current) {
    setSnapshot({
      current,
      rows: retainFloor(current.items, snapshot.current.origin === origin ? snapshot.rows : [], online),
    })
  }
  const rows = snapshot.rows
  const matches = (f: typeof filter) => rows.filter((r) => f === 'all' || floorState(r) === f)
  const visible = matches(filter)
  const preview = useFloorPreview(visible)
  return (
    <Screen back linked title={t('floor.title')}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {filters.map((f) => (
          <Button
            key={f}
            kind={filter === f ? 'primary' : 'secondary'}
            label={t(labels[f]) + ' ' + matches(f).length}
            selected={filter === f}
            onPress={() => select(f)}
          />
        ))}
      </View>
      {!online && !rows.length && <Note>{t('offline.title')}</Note>}
      {online && !cards ? (
        <Waiting />
      ) : online && !visible.length ? (
        <Note>{t(rows.length ? 'floor.none' : 'floor.empty')}</Note>
      ) : (
        visible.map((row) => <Work preview={preview(row)} key={row.key} row={row} online={online} />)
      )}
    </Screen>
  )
}

function Video({ job }: { job: VideoJob }) {
  const [expanded, toggle] = useState(false)
  const p = job.progress
  return (
    <>
      <Text>
        {t(job.kind === 'render' ? 'floor.video' : 'floor.split')} ·{' '}
        {t(job.status === 'queued' ? 'floor.queued' : 'status.work')}
      </Text>
      {p && p.total > 0 && (
        <Text>
          {Math.floor((p.frame * 100) / p.total)}% · {t('floor.frames', { frame: p.frame, total: p.total })}
        </Text>
      )}
      <Button label={t(expanded ? 'floor.hide' : 'floor.details')} onPress={() => toggle(!expanded)} />
      {expanded && (
        <Text>
          {job.episode.replaceAll('\\', '/').split('/').slice(-2).join('/')} · {clock(job.startedAt ?? job.createdAt)}
        </Text>
      )}
    </>
  )
}

function Work({ row, online, preview }: { row: FloorRow; online: boolean; preview: React.ReactNode }) {
  const colors = useColors()
  const { chat, terminal, space, video } = row
  const state = floorState(row)
  const need = state === 'attention'
  const offline = !online || row.state === 'unknown'
  function open() {
    if (space) router.push({ pathname: '/browser/[id]', params: { id: space } })
    else if (chat && terminal) openTerminal(chat.hostId, terminal)
    else if (chat) openSession(chat)
  }
  return (
    <Card
      style={{
        marginTop: 12,
        padding: 16,
        gap: 8,
        opacity: online && offline ? 0.65 : 1,
        ...(need ? { borderColor: colors.need, borderWidth: 2 } : {}),
      }}
    >
      <Text kind="support" color={need ? 'need' : 'muted'}>
        {t(labels[state])}
        {online && offline && state !== 'unknown' ? ' · ' + t('offline.title') : ''}
        {row.duration ? ' · ' + row.duration : ''}
      </Text>
      {chat && (
        <Text kind="row-title" color="strong">
          {row.title || t('floor.session')}
        </Text>
      )}
      {!!row.detail && <Text>{row.detail}</Text>}
      {preview}
      {video && <Video key={video.id} job={video} />}
      {row.failed && <Text color="muted">{t('floor.failed')}</Text>}
      {chat && (
        <Button
          disabled={offline}
          kind={need ? 'primary' : 'secondary'}
          label={t(terminal ? 'floor.terminal' : need ? 'ask.title' : space ? 'browser.title' : 'floor.chat')}
          onPress={open}
        />
      )}
    </Card>
  )
}
