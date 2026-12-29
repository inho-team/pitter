/** Starts a tool program. Tests replace it with a fake. */
export type Exec = (
  program: string,
  argv: string[],
  o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
) => Promise<{ code: number; timedOut: boolean; missing: boolean }>

export type Io = {
  out(s: string): void
  err(s: string): void
  /** Standard error is a terminal. */
  tty?: boolean
  env: NodeJS.ProcessEnv
  home: string
  platform: NodeJS.Platform
  /** The program that runs the command (Electron started as Node). */
  runtime: string
  /** The folder the command was called from. */
  cwd: string
  confirm?(phrase: string): Promise<boolean>
  stdin(): Promise<string>
  lines?(): AsyncIterable<string>
  uuid(): string
  now(): number
  fetch: typeof fetch
  /** How to start tool programs. If absent, they start as child processes. */
  exec?: Exec
}

/** Older chat launchers only supplied the legacy variable. */
export function agentSessionId(env: NodeJS.ProcessEnv): string | undefined {
  return env.PITTER_AGENT_SESSION_ID || env.ORCA_AGENT_SESSION_ID || undefined
}
