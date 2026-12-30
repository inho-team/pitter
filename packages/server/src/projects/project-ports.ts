import { localFiles } from './local-files.js'
import { localGit } from './local-git.js'
import type { LocalProjects } from './local-projects.js'
import { localReviews } from './local-reviews.js'

export function projectPorts(
  projects: Pick<LocalProjects, 'root'> & Partial<Pick<LocalProjects, 'formatter' | 'account'>>,
) {
  const repository = (id: string) => projects.root(id, true)
  return {
    files: localFiles((id) => projects.root(id), projects.formatter?.bind(projects)),
    git: localGit(repository),
    reviews: localReviews(repository, undefined, projects.account?.bind(projects)),
  }
}

export type ProjectPorts = ReturnType<typeof projectPorts>
