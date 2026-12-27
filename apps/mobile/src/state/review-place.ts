// Hidden bot folders are valid only for the review selected on this connection.
export function reviewPlaces(lists: import('./lists').Lists, review: import('./live').Live['reviewTarget']) {
  if (!review?.place) return lists
  const { hostId, worktreeId } = review.place
  const repos = lists.trees[hostId]?.repos ?? []
  if (repos.some((r) => r.worktrees.some((w) => w.id === worktreeId))) return lists
  const name = 'name' in review ? review.name : review.id
  const folder = {
    id: worktreeId,
    name,
    worktrees: [{ id: worktreeId, displayName: name, branch: '', isMain: true, terminals: [] }],
  }
  return { ...lists, trees: { ...lists.trees, [hostId]: { repos: [...repos, folder] } } }
}
