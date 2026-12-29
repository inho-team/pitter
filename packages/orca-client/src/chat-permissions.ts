import { agentNames } from '@pitter/core-runtime/agent-names'
import {
  isRetiredAgent,
  ChangeChatPermission,
  LaunchPermission,
  PermissionMode,
  type ChatPermissions,
} from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'
import { OrcaStatusShape } from './version.js'

const shared = z.object({ settings: z.object({ nativeChatPermissionMode: PermissionMode.optional() }) })
const launch = z.object({
  settings: z.object({
    agentPermission: z
      .object({ default: LaunchPermission, overrides: z.record(z.string(), LaunchPermission) })
      .optional(),
  }),
})

export async function chatPermissions(conn: OrcaConnection): Promise<ChatPermissions> {
  const status = await callOrca(conn, 'status.get', undefined, OrcaStatusShape)
  if (!status.capabilities?.includes(orca.AGENT_SESSION_PERMISSION_OWN_RUNTIME_CAPABILITY)) {
    const mode = (await callOrca(conn, 'settings.get', undefined, shared)).settings.nativeChatPermissionMode
    return mode ? { kind: 'legacy', mode } : { kind: 'unavailable' }
  }
  const permissions = (await callOrca(conn, 'settings.getAgentLaunch', undefined, launch)).settings.agentPermission
  if (!permissions) return { kind: 'unavailable' }
  const settings = { agentPermissionDefault: permissions.default, agentPermissionOverrides: permissions.overrides }
  return {
    kind: 'agents',
    rows: orca.PERMISSION_CHOICE_AGENTS.flatMap((agent) => {
      if (isRetiredAgent(agent)) return []
      const value = orca.resolveNewChatPermissionForSettings(agent, settings)
      if (!value) return []
      const choice = LaunchPermission.parse(value.choice)
      const fallback = agent === 'antigravity' && choice !== 'ask'
      return [
        {
          agent,
          name: agentNames[agent] ?? agent,
          choice: fallback ? 'ask' : choice,
          fellBackFrom: fallback && choice !== 'own' ? choice : PermissionMode.nullable().parse(value.fellBackFrom),
        },
      ]
    }),
  }
}

export async function changeChatPermission(
  conn: OrcaConnection,
  input: ChangeChatPermission,
): Promise<ChatPermissions> {
  const edit = ChangeChatPermission.parse(input)
  // On a newer device, using the old shared mode would also change the terminal's default permission.
  const current = await chatPermissions(conn)
  if (current.kind !== 'legacy' || current.mode !== edit.before) throw new Error('Reload the new chat permission.')
  await callOrca(conn, 'settings.update', { nativeChatPermissionMode: edit.mode }, shared)
  const next = await chatPermissions(conn)
  if (next.kind !== 'legacy' || next.mode !== edit.mode) throw new Error('Could not confirm the change on the device.')
  return next
}
