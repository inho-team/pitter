import type { PitterSettings } from '@pitter/protocol'
import { uiText } from '../../i18n/server-text.js'
import type { PitterClient } from './types.js'
import { type Transport } from './transport.js'

/**
 * Every server answers with the whole settings. Without them, each field would fall back to its default on screen and in
 * the saved look. Single fields are not checked here: older servers lack some, and mergeSettings drops unknown values.
 */
function whole(body: PitterSettings): PitterSettings {
  const { theme, notify, usage } = (body ?? {}) as Partial<Record<keyof PitterSettings, unknown>>
  if (typeof theme !== 'string' || ![notify, usage].every((group) => group && typeof group === 'object'))
    throw new Error(uiText('errors.failed'))
  return body
}

export function settings(ctx: Transport): Pick<PitterClient, 'settings'> {
  const hub = (id: string) => ctx.host(id) + '/project-hub'
  const project = (id: string, key: string) => hub(id) + '/' + encodeURIComponent(key)
  return {
    settings: {
      slots: (action) => ctx.call('/api/v1/ai-slots', action ? { method: 'POST', body: JSON.stringify(action) } : {}),
      terminalShell: (id) => ctx.call(ctx.host(id) + '/terminal-shell'),
      setTerminalShell: (id, choice) =>
        ctx.call(ctx.host(id) + '/terminal-shell', { method: 'PATCH', body: JSON.stringify(choice) }),
      host: (id) => ctx.call(`${ctx.host(id)}/preferences`),
      history: (id, query) =>
        ctx.call(`${ctx.host(id)}/usage/history`, { method: 'POST', body: JSON.stringify(query) }),
      tools: (id, page) => ctx.call(`${ctx.host(id)}/device-tools/${page}`),
      changeTool: (id, edit) =>
        ctx.call(`${ctx.host(id)}/device-tools`, { method: 'PATCH', body: JSON.stringify(edit) }),
      quick: (id) => ctx.call(`${ctx.host(id)}/quick-commands`),
      changeQuick: (id, change) =>
        ctx.call(`${ctx.host(id)}/quick-commands`, { method: 'PATCH', body: JSON.stringify(change) }),
      cleanupReport: (id) => ctx.call(`${ctx.host(id)}/cleanup-rules/report`),
      cleanup: (id) => ctx.call(`${ctx.host(id)}/cleanup-rules`),
      previewCleanup: (id, draft) =>
        ctx.call(`${ctx.host(id)}/cleanup-rules/preview`, { method: 'POST', body: JSON.stringify(draft) }),
      saveCleanup: (id, draft) =>
        ctx.call(`${ctx.host(id)}/cleanup-rules/save`, { method: 'POST', body: JSON.stringify(draft) }),
      chatPermissions: (id) => ctx.call(`${ctx.host(id)}/launch-preferences/chat-permissions`),
      changeChatPermission: (id, edit) =>
        ctx.call(`${ctx.host(id)}/launch-preferences/chat-permissions`, {
          method: 'PATCH',
          body: JSON.stringify(edit),
        }),
      launchDetails: (id, agent) => ctx.call(`${ctx.host(id)}/launch-preferences/details/${encodeURIComponent(agent)}`),
      changeLaunchDetails: (id, input) =>
        ctx.call(`${ctx.host(id)}/launch-preferences/details`, { method: 'PATCH', body: JSON.stringify(input) }),
      launch: (id, agent, refresh) =>
        ctx.call(
          `${ctx.host(id)}/launch-preferences` +
            (agent ? '?agent=' + encodeURIComponent(agent) + (refresh ? '&refresh=1' : '') : ''),
        ),
      changeLaunch: (id, change) =>
        ctx.call(`${ctx.host(id)}/launch-preferences`, { method: 'PATCH', body: JSON.stringify(change) }),
      gitDefaults: (id, query) =>
        ctx.call(
          `${ctx.host(id)}/project-preferences/git-defaults${query.action ? '?' + ctx.q({ action: query.action }) : ''}`,
        ),
      actionCatalog: (id, query) =>
        ctx.call(`${ctx.host(id)}/project-preferences/action/models`, { method: 'POST', body: JSON.stringify(query) }),
      setupPreview: (hostId, query) =>
        ctx.call(`${ctx.host(hostId)}/project-preferences/setup-preview`, {
          method: 'POST',
          body: JSON.stringify(query),
        }),
      integrations: (h, input) =>
        ctx.call(`${ctx.host(h)}/project-preferences/integrations`, { method: 'POST', body: JSON.stringify(input) }),
      changeBinding: (h, input) =>
        ctx.call(`${ctx.host(h)}/project-preferences/integrations`, { method: 'PATCH', body: JSON.stringify(input) }),
      syncFork: (h, input) =>
        ctx.call(`${ctx.host(h)}/project-preferences/fork-sync`, { method: 'POST', body: JSON.stringify(input) }),
      visibility: (h, id) =>
        ctx.call(`${ctx.host(h)}/project-preferences/visibility`, { method: 'POST', body: JSON.stringify({ id }) }),
      changeVisibility: (h, edit) =>
        ctx.call(`${ctx.host(h)}/project-preferences/visibility`, { method: 'PATCH', body: JSON.stringify(edit) }),
      projectHooks: (hostId, id) =>
        ctx.call(`${ctx.host(hostId)}/project-preferences/hooks`, {
          method: 'POST',
          body: JSON.stringify({ id, readScripts: true }),
        }),
      changeHooks: (hostId, edit) =>
        ctx.call(`${ctx.host(hostId)}/project-preferences/hooks`, { method: 'PATCH', body: JSON.stringify(edit) }),
      projectAction: (id, query) => ctx.call(`${ctx.host(id)}/project-preferences/action?${ctx.q(query)}`),
      changeAction: (id, edit) =>
        ctx.call(`${ctx.host(id)}/project-preferences/action`, { method: 'PATCH', body: JSON.stringify(edit) }),
      refinePrompt: (input) => ctx.call('/api/v1/templates/refine', { method: 'POST', body: JSON.stringify(input) }),
      templates: (target) => ctx.call('/api/v1/templates', { method: 'POST', body: JSON.stringify(target) }),
      saveTemplate: (edit) => ctx.call('/api/v1/templates', { method: 'PATCH', body: JSON.stringify(edit) }),
      projectCatalog: (id) => ctx.admin(hub(id)),
      projectSettings: (id, key) => ctx.admin(project(id, key)),
      saveProjectDefaults: (id, key, values) =>
        ctx.admin(project(id, key), { method: 'PUT', body: JSON.stringify(values) }),
      registerProject: (id, path) => ctx.admin(hub(id), { method: 'POST', body: JSON.stringify({ path }) }),
      removeProject: (id, key) => ctx.admin(project(id, key), { method: 'DELETE' }),
      projects: (id) => ctx.call(`${ctx.host(id)}/project-preferences`),
      changeProject: (id, change) =>
        ctx.call(`${ctx.host(id)}/project-preferences`, { method: 'PATCH', body: JSON.stringify(change) }),
      changeHost: (id, change) =>
        ctx.call(`${ctx.host(id)}/preferences`, { method: 'PATCH', body: JSON.stringify(change) }),
      get: async () => whole(await ctx.call('/api/v1/settings')),
      patch: async (p) => whole(await ctx.call('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(p) })),
    },
  }
}
