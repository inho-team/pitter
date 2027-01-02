import { TICKET_STATUSES } from '@pitter/protocol'
import { terminalForegroundText } from '@pitter/app-core/terminal-foreground'
import { worktrees } from '../../../src/connection/api'
import { Choice } from '../../../src/ui/field'
import { MuteButton } from '../../../src/ui/mute-button'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { findWorktree, sessionRow, spacesView, type BotRow } from '../../../src/state/views'
import { BotLine } from '../../../src/ui/bot-line'
import { whyFailed } from '../../../src/ui/composer'
import {
  Button,
  Card,
  Note,
  openChanges,
  openFiles,
  openTerminal,
  Row,
  Screen,
  SectionTitle,
} from '../../../src/ui/parts'
import { Text } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { useNow } from '../../../src/ui/use-now'

export default function Worktree() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists, live, phase, reload, session } = useConnection()
  const [opening, setOpening] = useState(false)
  const [problem, setProblem] = useState('')
  const now = useNow()
  const found = findWorktree(lists, host, id)
  if (!found)
    return (
      <Screen back linked title="">
        <Note>{t('detail.worktreeGone')}</Note>
      </Screen>
    )
  const space = spacesView(lists).find((s) => s.host.id === host)
  const w = space?.repos.flatMap((r) => r.worktrees).find((x) => x.id === id)
  // The computer and branch are in the header.
  const rows: BotRow[] = (w?.sessions ?? []).map((s) => {
    const { host: _host, branch: _branch, ...row } = sessionRow(lists, s)
    return row
  })
  const move = async (status: (typeof TICKET_STATUSES)[number] | null) => {
    if (session.kind !== 'paired') return
    setOpening(true)
    setProblem('')
    try {
      await worktrees(fetch, session.credentials, host).move({ worktree: id, status })
      reload(host)
    } catch {
      setProblem(t('board.failed'))
    } finally {
      setOpening(false)
    }
  }
  const terminals = found.worktree.terminals
  const open = async () => {
    setOpening(true)
    setProblem('')
    try {
      openTerminal(host, await live.openTerminal(host, id))
    } catch (e) {
      setProblem(whyFailed(e, t('term.openUnknown'), (detail) => t('term.openFailed', { detail })))
    }
    reload(host)
    setOpening(false)
  }
  return (
    <Screen
      back
      linked
      action={<MuteButton scope="worktree" hostId={host} id={id} />}
      title={found.worktree.displayName || found.worktree.branch}
      subtitle={[space?.host.name, found.repo.name, found.worktree.branch].filter(Boolean).join(' · ')}
    >
      <SectionTitle>{t('detail.sessions')}</SectionTitle>
      {rows.length === 0 && (
        <Text kind="support" color="muted">
          {t('spaces.none')}
        </Text>
      )}
      {rows.map((r) => (
        <BotLine key={r.key} row={r} now={now} />
      ))}
      <View style={{ marginTop: SIZES['space.3'] }}>
        <Button
          label={t('bots.assign')}
          onPress={() => router.push({ pathname: '/new', params: { host, worktree: id } })}
        />
      </View>
      {found.repo.kind !== 'krill' && (
        <>
          <SectionTitle>{t('ticket.status')}</SectionTitle>
          <Card accessibilityRole="radiogroup">
            {[null, ...TICKET_STATUSES].map((status) => (
              <Choice
                key={status ?? 'none'}
                first={!status}
                label={status ? t(`tickets.${status}`) : t('board.none')}
                on={(found.worktree.board?.status ?? null) === status}
                disabled={opening || phase.kind !== 'connected' || space?.host.state !== 'connected'}
                onPress={() => void move(status)}
              />
            ))}
          </Card>
        </>
      )}
      <SectionTitle>{t('detail.terminals')}</SectionTitle>
      <View style={{ gap: SIZES['space.3'] }}>
        {terminals.length > 0 && (
          <Card>
            {terminals.map((x, i) => {
              const foreground = terminalForegroundText(x)
              return (
                <Row
                  key={x.id}
                  first={i === 0}
                  label={[x.title, foreground, x.ended && t('detail.ended')].filter(Boolean).join(', ')}
                  onPress={() => openTerminal(host, x.id)}
                >
                  <View style={{ flex: 1 }}>
                    <Text color="strong">{x.title}</Text>
                    {foreground && (
                      <Text kind="caption" color="muted" numberOfLines={1} ellipsizeMode="middle">
                        {foreground}
                      </Text>
                    )}
                  </View>
                  {x.ended && (
                    <Text kind="caption" color="muted">
                      {t('detail.ended')}
                    </Text>
                  )}
                </Row>
              )
            })}
          </Card>
        )}
        {problem !== '' && (
          <Text kind="support" color="need" accessibilityLiveRegion="polite">
            {problem}
          </Text>
        )}
        <Button
          label={t('term.new')}
          busy={opening}
          disabled={phase.kind !== 'connected'}
          onPress={() => void open()}
        />
      </View>
      <SectionTitle>{t('detail.files')}</SectionTitle>
      <View style={{ gap: SIZES['space.3'] }}>
        <Button label={t('files.open')} onPress={() => openFiles(host, id)} />
        <Button label={t('changes.open')} onPress={() => openChanges(host, id)} />
      </View>
      {!found.worktree.isMain && found.repo.kind !== 'krill' && (
        <View style={{ marginTop: SIZES['space.6'] }}>
          <Button
            label={t('wt.remove')}
            onPress={() => router.push({ pathname: '/remove-worktree', params: { host, id } })}
          />
        </View>
      )}
    </Screen>
  )
}
