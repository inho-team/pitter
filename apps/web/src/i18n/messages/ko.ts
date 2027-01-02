import { agent } from './agent.ko.js'
import { browser } from './browser.ko.js'
import { calendar } from './calendar.ko.js'
import { collaboration } from './collaboration.ko.js'
import { common } from './common.ko.js'
import { connections } from './connections.ko.js'
import { daemonLink } from './daemon-link.ko.js'
import { files } from './files.ko.js'
import { git } from './git.ko.js'
import { knowledge } from './knowledge.ko.js'
import { media } from './media.ko.js'
import { remote } from './remote.ko.js'
import { settingsAgents } from './settings-agents.ko.js'
import { settingsEditor } from './settings-editor.ko.js'
import { settingsGeneral } from './settings-general.ko.js'
import { settingsInput } from './settings-input.ko.js'
import { settingsProjects } from './settings-projects.ko.js'
import { settingsServices } from './settings-services.ko.js'
import { studio } from './studio.ko.js'
import { terminal } from './terminal.ko.js'
import { trading } from './trading.ko.js'
import { workflow } from './workflow.ko.js'
import { workspace } from './workspace.ko.js'
import type { MessageKey } from './en.js'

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
export const ko: Record<MessageKey, string> = {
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
}
