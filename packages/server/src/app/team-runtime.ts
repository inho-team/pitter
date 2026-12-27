import { LiveFiles, liveOptions } from '../live/live-files.js'
import { TemplateFiles } from '../live/template-files.js'
import { PromptProfiles } from '../teams/prompt-profiles.js'
import { TeamsService } from '../teams/teams.js'
import type { Store } from '../storage/store.js'
import type { HostsService } from '../hosts/hosts-service.js'

export function createTeamRuntime(store: Store, hosts: HostsService, opts: Parameters<typeof liveOptions>[0]) {
  const teams = new TeamsService(store, undefined, new PromptProfiles(opts.dataDir), opts.botsDir)
  const templates = new TemplateFiles(opts.dataDir)
  hosts.templateFiles = templates
  const live = new LiveFiles({
    ...liveOptions(opts),
    changed: (change) => {
      if (change.kind === 'profile') teams.profiles.invalidate()
      if (change.kind === 'template') templates.invalidate()
      teams.emit('live.changed', change)
    },
  })
  teams.live = live
  return { teams, live }
}
