import type { OrcaDeps } from '../src/orca/orca-deps.js'

export type OrcaGit = OrcaDeps['git']
export type OrcaFiles = OrcaDeps['files']
export {
  OrcaRpcError,
  withImages,
  QueuedChanged,
  QueuedGone,
  SAFE_WRITE_CAPABILITY,
  type TerminalStreamSink,
} from '../src/orca/client.js'
export type QueuedCard = import('../src/orca/client.js').QueueState['cards'][number]
