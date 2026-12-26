import { agent } from './agent.en'
import { browser } from './browser.en'
import { calendar } from './calendar.en'
import { collaboration } from './collaboration.en'
import { common } from './common.en'
import { connections } from './connections.en'
import { files } from './files.en'
import { git } from './git.en'
import { knowledge } from './knowledge.en'
import { media } from './media.en'
import { profile } from './profile.en'
import { remote } from './remote.en'
import { terminal } from './terminal.en'
import { workflow } from './workflow.en'
import { workspace } from './workspace.en'
import type { TextKey } from './ko'

export const parts = [
  agent,
  browser,
  calendar,
  collaboration,
  common,
  connections,
  files,
  git,
  knowledge,
  media,
  profile,
  remote,
  terminal,
  workflow,
  workspace,
] as const
export const en: Record<TextKey, string> = {
  ...agent,
  ...browser,
  ...calendar,
  ...collaboration,
  ...common,
  ...connections,
  ...files,
  ...git,
  ...knowledge,
  ...media,
  ...profile,
  ...remote,
  ...terminal,
  ...workflow,
  ...workspace,
}
