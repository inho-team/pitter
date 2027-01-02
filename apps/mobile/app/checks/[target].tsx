import { useLocalSearchParams } from 'expo-router'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { Screen } from '../../src/ui/parts'
import { Review } from '../../src/ui/review'
import { Text } from '../../src/ui/theme'

export default function Checks() {
  const { target, pr } = useLocalSearchParams<{ target: string; pr?: string }>()
  const { lists } = useConnection()
  const review = lists.reviews?.find((r) => r.target === target)
  const state = lists.reviews ? 'review.missing' : 'review.loading'
  return (
    <Screen back linked title={t('review.refresh')}>
      {review ? (
        <Review
          key={JSON.stringify([review.status.pr?.head, review.checks])}
          host={review.hostId}
          id={review.worktreeId}
          initial={{ status: review.status, checks: review.checks.filter((c) => !c.stale) }}
        />
      ) : (
        <Text>{pr ? t(`${state}Pr`, { n: pr }) : t(state)}</Text>
      )}
    </Screen>
  )
}
