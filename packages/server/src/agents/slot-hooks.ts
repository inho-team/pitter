import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Only inspect the effective profile. Never execute a hook or publish its command.
// A configured hook is not proof of approval or of successful execution.
export async function hasSlotHook(agent: string, profile?: string) {
  if (agent !== 'codex' && agent !== 'claude') return false
  const codex = agent === 'codex'
  const root =
    profile || (codex ? process.env.CODEX_HOME : process.env.CLAUDE_CONFIG_DIR) || join(homedir(), '.' + agent)
  try {
    const settings = JSON.parse(await readFile(join(root, codex ? 'hooks.json' : 'settings.json'), 'utf8'))
    const groups = settings.hooks?.UserPromptSubmit
    return (
      Array.isArray(groups) &&
      groups.some(
        (group) =>
          Array.isArray(group?.hooks) &&
          group.hooks.some(
            (h: { command?: unknown }) =>
              typeof h?.command === 'string' && /(?:^|[\\/\s"'])(?:slots\.py|ai-slots?)(?:[\s"']|$)/.test(h.command),
          ),
      )
    )
  } catch {
    return false
  }
}
