import type { Room, ChannelRef, Member, Team } from '@pitter/protocol'
import { router, useNavigation, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Keyboard, View } from 'react-native'
import { RequestFailed } from '../src/connection/api'
import { useConnection, useRooms } from '../src/connection/provider'
import { t } from '../src/i18n'
import { places } from '../src/state/delegate'
import { roomInput } from '../src/state/rooms'
import { gate } from '../src/state/press'
import { PlacePicker } from '../src/ui/place-picker'
import { Check, Field, Picker } from '../src/ui/field'
import { Button, Card, Screen, SectionTitle, Note, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

const toggle = (id: string) => (ids: string[]) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])

export default function NewRoom() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  const snapshot = useRooms()
  const { lists } = useConnection()
  const existing = snapshot.data.rooms.find((r) => r.id === id)
  if (id && (!existing || !lists.teams))
    return (
      <Screen sheet linked title={t('room.settings')}>
        {!existing && snapshot.phase !== 'loading' ? <Note>{t('room.gone')}</Note> : <Waiting />}
      </Screen>
    )
  return <RoomEditor key={id} existing={existing} />
}

function useRoster(existing: Room | undefined, teams: Team[], members: Member[]) {
  const [name, setName] = useState(existing?.name ?? '')
  const [teamIds, setTeams] = useState<string[]>(existing?.teamIds ?? [])
  const [botIds, setBots] = useState<string[]>(() =>
    existing
      ? (existing.botIds ?? existing.participants.map((p) => p.memberId))
      : members.length === 1
        ? [members[0]!.id]
        : [],
  )
  const [chosen, setLead] = useState(existing?.leadId)
  const [refs, setRefs] = useState(() => new Map(existing?.participants.map((p) => [p.memberId, p.ref])))
  const room = roomInput(name, teamIds, botIds, teams, members)
  for (const p of room.participants) if (refs.has(p.memberId)) p.ref = refs.get(p.memberId) ?? null
  if (chosen && room.participants.some((p) => p.memberId === chosen)) room.leadId = chosen
  const pick = (id: string, ref: ChannelRef | undefined) => setRefs((old) => new Map(old).set(id, ref ?? null))
  return { name, setName, teamIds, setTeams, botIds, setBots, room, setLead, pick }
}

function RoomEditor({ existing }: { existing: Room | undefined }) {
  const { lists, rooms, phase } = useConnection()
  const snapshot = useRooms()
  const navigation = useNavigation()
  const { teams = [], members = [] } = lists.teams ?? {}
  const { name, setName, teamIds, setTeams, botIds, setBots, room, setLead, pick } = useRoster(existing, teams, members)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const all = places(lists)

  const lead = members.find((m) => m.id === room.leadId)
  const count = room.participants.length
  const selected = new Set(room.participants.map((p) => p.memberId))
  const trimmed = room.name
  const error = /[#@\r\n]/.test(trimmed)
    ? t('room.invalidName')
    : snapshot.data.rooms.some((r) => r.id !== existing?.id && r.name === trimmed)
      ? t('room.duplicate')
      : count > 32 || teamIds.length > 32
        ? t('room.tooMany')
        : ''
  const ready = phase.kind === 'connected' && snapshot.phase === 'ready' && trimmed && lead && !error

  async function save() {
    if (!ready || busy || !gate.tap()) return
    Keyboard.dismiss()
    setBusy(true)
    setProblem('')
    try {
      await rooms.act({ kind: 'room', ...(existing ? { id: existing.id } : {}), room })
      if (!navigation.isFocused()) return
      if (existing) return router.back()
      const created = rooms.state.data.rooms.find((r) => r.name === trimmed)
      if (created) router.replace({ pathname: '/room/[id]', params: { id: created.id } })
      else setProblem(t('room.createUnknown'))
    } catch (e) {
      setProblem(
        e instanceof RequestFailed && e.reason === 'refused' && e.detail
          ? e.detail
          : t(existing ? 'room.saveUnknown' : 'room.createUnknown'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      sheet
      linked
      title={t(existing ? 'room.settings' : 'room.create')}
      action={<Button kind="primary" label={t('room.save')} busy={busy} disabled={!ready} onPress={save} />}
    >
      <View style={{ gap: SIZES['space.3'] }}>
        <Field
          label={t('room.name')}
          value={name}
          maxLength={64}
          autoCapitalize="none"
          editable={!busy}
          onChangeText={(value) => {
            setName(value)
            setProblem('')
          }}
        />
        <Text kind="support" color="muted">
          {lead
            ? [t('room.lead', { name: lead.name }), t('room.members', { n: count })].join(' · ')
            : t('room.pickMembers')}
        </Text>
        {!!(error || problem) && (
          <Text color="need" accessibilityRole="alert">
            {error || problem}
          </Text>
        )}
        {teams.length > 0 && (
          <>
            <SectionTitle>{t('team.teams')}</SectionTitle>
            <Card>
              {teams.map((team, i) => {
                const space = team.defaultSpace
                const place = all.find((p) => p.hostId === space?.hostId && p.worktreeId === space.worktreeId)
                const names = members.filter((m) => team.memberIds.includes(m.id)).map((m) => m.name)
                const host = lists.hosts?.find((h) => h.id === space?.hostId)
                const location =
                  space &&
                  [place?.name ?? space.worktreeId, place?.repo, host?.name ?? space.hostId].filter(Boolean).join(' · ')
                return (
                  <Check
                    key={team.id}
                    first={i === 0}
                    label={team.name}
                    help={[names.join(', '), location].filter(Boolean).join('\n')}
                    on={teamIds.includes(team.id)}
                    disabled={busy || !names.length}
                    onPress={() => {
                      setTeams(toggle(team.id))
                      setProblem('')
                    }}
                  />
                )
              })}
            </Card>
          </>
        )}
        {members.length > 0 ? (
          <>
            <SectionTitle>{t('room.bots')}</SectionTitle>
            <Card>
              {members.map((bot, i) => (
                <Check
                  key={bot.id}
                  first={i === 0}
                  label={bot.name}
                  help={bot.role}
                  on={selected.has(bot.id)}
                  disabled={busy || (selected.has(bot.id) && !botIds.includes(bot.id))}
                  onPress={() => {
                    setBots(toggle(bot.id))
                    setProblem('')
                  }}
                />
              ))}
            </Card>
          </>
        ) : (
          <Text color="muted">{t('bots.emptyHelp')}</Text>
        )}
        {count > 0 && (
          <>
            <Picker
              label={t('room.leadBot')}
              value={room.leadId}
              options={members.filter((m) => selected.has(m.id)).map((m) => ({ id: m.id, label: m.name }))}
              disabled={busy}
              onPick={setLead}
            />
            <SectionTitle>{t('room.where')}</SectionTitle>
            {room.participants.map(({ memberId, ref }) => {
              const label = members.find((m) => m.id === memberId)!.name
              const place = all.find((p) => p.hostId === ref?.hostId && p.worktreeId === ref.worktreeId)
              return (
                <View key={memberId}>
                  <Text kind="support">{label}</Text>
                  <PlacePicker
                    label={label}
                    all={all}
                    place={place}
                    {...(ref && !place ? { unavailable: ref.hostId + ' · ' + ref.worktreeId } : {})}
                    none={t('dm.noPlace')}
                    disabled={busy}
                    onPick={(value) => pick(memberId, value)}
                  />
                </View>
              )
            })}
          </>
        )}
      </View>
    </Screen>
  )
}
