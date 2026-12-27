/** done: just finished. unknown: the connection was lost, so the current state is not known. */
export type WorkState = 'working' | 'attention' | 'done' | 'unknown'

export type WorkFile = { path: string; added: number; removed: number; deleted?: true }

/** One card on the work floor. The title and the last words are in the session list (AgentSummary). */
export type WorkCard = {
  hostId: string
  sessionId: string
  state: WorkState
  /** When it became done. */
  endedAt?: number
  /** Title of the work assigned through Pitter. */
  task?: string
  startedAt?: number
  /** The tool in use now. The target is a short path, executable or empty string. */
  tool?: { name: string; target: string }
  /** One line of the question or approval it is waiting on. */
  ask?: string
  /** The most recent of the files edited in this turn. */
  files: WorkFile[]
  fileCount: number
  /** The details could not be read. */
  failed?: true
}

export function workToolKind(name: string) {
  switch (name.toLowerCase()) {
    case 'shell':
    case 'bash':
    case 'command':
    case 'exec_command':
    case 'shell_command':
      return 'command'
    case 'edit':
    case 'write':
    case 'multiedit':
      return 'edit'
    case 'read':
      return 'read'
    case 'request_user_input_async':
    case 'request_user_input':
    case 'askuserquestion':
      return 'ask'
    default:
      return 'other'
  }
}

function inputField(input: string, fields: string[]): string {
  if (!input.startsWith('{')) return input
  try {
    const data = JSON.parse(input)
    for (const field of fields) if (typeof data[field] === 'string') return data[field].trim()
  } catch {
    // Truncated JSON must never become a preview.
  }
  return ''
}

/** Only share the executable or a short file path. Never include command arguments or arbitrary tool inputs. */
export function workToolTarget(name: string, input: string): string {
  const kind = workToolKind(name)
  if (kind === 'command') {
    const command = inputField(input.trim(), ['command', 'cmd']).replace(
      /^(?:\S*\/)?(?:ba|z|da|k)?sh\s+-l?c\s+["']?/,
      '',
    )
    const executable = command.split(/\s/, 1)[0]!
    if (!/^[\w./-]+$/.test(executable)) return ''
    const token = executable.split('/').pop()!
    return /^[\w.-]{1,60}$/.test(token) ? token : ''
  }
  if (kind !== 'edit' && kind !== 'read') return ''
  const path = inputField(input.trim(), ['file_path', 'filePath', 'path']).replaceAll('\\', '/')
  if (/[\p{Cc}@{}[\]"?=]/u.test(path) || path.includes('://')) return ''
  const target = path.split('/').filter(Boolean).slice(-2).join('/')
  return target.length <= 160 ? target : ''
}
