import { View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import type { Talk } from '../state/live'
import { beforeAsk } from '../state/talk'
import { findSession, findWorktree, type SessionRef } from '../state/views'
import { Button, openChanges } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'
import { Run } from './turn'

/** What led to the question: the last words, the steps taken and the files changed. Sits below the answer buttons, so loading never moves them. */
export function AskContext({ session, id, talk }: { session: SessionRef; id: string; talk: Talk }) {
  const { lists } = useConnection()
  const before = beforeAsk(talk.items, id)
  const at = findSession(lists, session)
  const repo = at && findWorktree(lists, at.hostId, at.worktreeId)?.repo
  // A folder without Git has no changes to show.
  const changes = !!repo && !repo.folderOnly && repo.kind !== 'krill'
  if (!before?.said && !before?.steps.length && !changes) return null
  return (
    <View style={{ gap: SIZES['space.2'], marginTop: SIZES['space.4'] }}>
      <Text kind="section" color="body" accessibilityRole="header">
        {t('ask.before')}
      </Text>
      {!!before?.said && <Text numberOfLines={6}>{before.said}</Text>}
      {!!before?.steps.length && <Run items={before.steps} live={false} />}
      {changes && <Button label={t('changes.open')} onPress={() => openChanges(at.hostId, at.worktreeId)} />}
    </View>
  )
}
