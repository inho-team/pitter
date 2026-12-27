export type TerminalSnapshot = { serialized: string; cols: number; rows: number; cwd?: string }
export type TerminalEnd = { exitCode?: number; code?: number; reason?: string; error?: string }

export type TerminalStreamSink = {
  onSnapshot(s: TerminalSnapshot): void
  onData(chunk: string): void
  onResize(r: { mode: string; cols: number; rows: number }): void
  onEnd(why: TerminalEnd): void
}

export type TerminalStreamHandle = { close(): void }
