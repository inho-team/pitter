type Item = { kind: 'shortcut'; target: string } | { kind: 'folder' | 'file'; parent?: string }

type AgentAccess = {
  enabled: boolean
  local: boolean
  folders: ReadonlyMap<string, 'read' | 'upload'>
}

/**
 * Resolve IDs using fresh server-side metadata for each command. The caller must
 * operate on the returned target ID, never the shortcut. This only authorizes
 * reads and the destination of a new upload, never replacement or sharing.
 */
export async function driveTarget(
  policy: AgentAccess,
  id: string,
  action: 'read' | 'upload',
  lookup: (id: string) => Promise<Item | undefined>,
): Promise<string | undefined> {
  if (!policy.enabled || !policy.local || !policy.folders.size) return
  const seen = new Set<string>()
  let target: string | undefined
  while (id && seen.size < 256 && !seen.has(id)) {
    seen.add(id)
    const item = await lookup(id)
    if (!item) return
    if (item.kind === 'shortcut') {
      if (target) return
      id = item.target
      continue
    }
    if (item.kind !== 'folder' && (target || action === 'upload')) return
    target ??= id
    const grant = policy.folders.get(id)
    if (item.kind === 'folder' && grant) return action === 'read' || grant === 'upload' ? target : undefined
    if (!item.parent) return
    id = item.parent
  }
}
