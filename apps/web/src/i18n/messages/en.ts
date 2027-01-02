import { agent } from './agent.en.js'
import { browser } from './browser.en.js'
import { calendar } from './calendar.en.js'
import { collaboration } from './collaboration.en.js'
import { common } from './common.en.js'
import { connections } from './connections.en.js'
import { daemonLink } from './daemon-link.en.js'
import { files } from './files.en.js'
import { git } from './git.en.js'
import { knowledge } from './knowledge.en.js'
import { media } from './media.en.js'
import { remote } from './remote.en.js'
import { settingsAgents } from './settings-agents.en.js'
import { settingsEditor } from './settings-editor.en.js'
import { settingsGeneral } from './settings-general.en.js'
import { settingsInput } from './settings-input.en.js'
import { settingsProjects } from './settings-projects.en.js'
import { settingsServices } from './settings-services.en.js'
import { studio } from './studio.en.js'
import { terminal } from './terminal.en.js'
import { trading } from './trading.en.js'
import { workflow } from './workflow.en.js'
import { workspace } from './workspace.en.js'

export const parts = [
  agent,
  browser,
  calendar,
  collaboration,
  common,
  connections,
  daemonLink,
  files,
  git,
  knowledge,
  media,
  remote,
  settingsAgents,
  settingsEditor,
  settingsGeneral,
  settingsInput,
  settingsProjects,
  settingsServices,
  terminal,
  trading,
  workflow,
  workspace,
] as const
export const en = {
  ...agent,
  ...browser,
  ...calendar,
  ...collaboration,
  ...common,
  ...connections,
  ...daemonLink,
  ...files,
  ...git,
  ...knowledge,
  ...media,
  ...remote,
  ...settingsAgents,
  ...settingsEditor,
  ...settingsGeneral,
  ...settingsInput,
  ...settingsProjects,
  ...settingsServices,
  ...studio,
  ...terminal,
  ...trading,
  ...workflow,
  ...workspace,
} as const

export type MessageKey = keyof typeof en
