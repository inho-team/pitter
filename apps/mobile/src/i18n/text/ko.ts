import { agent } from './agent.ko'
import { browser } from './browser.ko'
import { calendar } from './calendar.ko'
import { collaboration } from './collaboration.ko'
import { common } from './common.ko'
import { connections } from './connections.ko'
import { files } from './files.ko'
import { git } from './git.ko'
import { knowledge } from './knowledge.ko'
import { media } from './media.ko'
import { profile } from './profile.ko'
import { remote } from './remote.ko'
import { terminal } from './terminal.ko'
import { workflow } from './workflow.ko'
import { workspace } from './workspace.ko'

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
export const ko = {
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
} as const

export type TextKey = keyof typeof ko
