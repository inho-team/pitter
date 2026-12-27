import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { useConnection } from '../connection/provider'
import { reviewPlaces } from '../state/review-place'
import { initialWho, type NewParams, type Who } from '../state/delegate'
import { homeOf, type SpaceRef } from '../state/views'
export function useNewTarget() {
  const given = useLocalSearchParams<NewParams & { review?: string }>()
  const { lists: current, live, phase } = useConnection()
  const [review] = useState(() =>
    !given.source && given.review && given.review === live.reviewTarget?.id ? live.reviewTarget : undefined,
  )
  const lists = reviewPlaces(current, review)
  const [who, setWho] = useState<Who | undefined>(() =>
    review ? { kind: 'agent', agent: review.agent } : initialWho(given),
  )
  const [where, setWhere] = useState<SpaceRef | undefined>(
    () =>
      review?.place ??
      (given.host && given.worktree
        ? { hostId: given.host, worktreeId: given.worktree }
        : given.member && !given.source
          ? homeOf(lists, given.member)
          : undefined),
  )
  return { given, review, lists, live, phase, who, setWho, where, setWhere }
}
