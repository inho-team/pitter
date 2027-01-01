import { measureWideEmoji, type AgentState } from '@pitter/protocol'
import serialize from '@xterm/addon-serialize'
import unicode11 from '@xterm/addon-unicode11'
import xterm from '@xterm/headless'
import { AgentStatus, parseStatus, STATUS_REPLY, type SavedStatus } from './program-status.js'
import { ScreenHistory } from './screen-history.js'
import { SequenceGate } from './sequence-gate.js'
import type { Checkpoint, LogRecord } from './session-log.js'
import { reportedDirectory } from './reported-directory.js'

const SCROLLBACK = 5000

/** A terminal screen kept by the daemon. Writes and resizes are applied in call order. */
export class Screen {
  private readonly terminal: InstanceType<typeof xterm.Terminal>
  private readonly serializer = new serialize.SerializeAddon()
  private readonly pages: ScreenHistory
  private readonly gate = new SequenceGate()
  private prompt?: (fromTerminal: boolean) => void
  private reply: ((data: string) => void) | undefined
  private agentListener: ((agent: AgentState | undefined) => void) | undefined
  private statusRevision = 0
  private reportedCwd: string | undefined
  private replaying = false

  constructor(
    cols: number,
    rows: number,
    readonly status = new AgentStatus(),
    directory?: string,
  ) {
    this.reportedCwd = directory
    this.terminal = new xterm.Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true })
    this.terminal.loadAddon(this.serializer)
    this.terminal.loadAddon(new unicode11.Unicode11Addon())
    measureWideEmoji(this.terminal)
    this.pages = new ScreenHistory(this.terminal)
    const { parser } = this.terminal
    parser.registerOscHandler(7501, (body) => {
      const report = parseStatus(body)
      // Some programs also ask for the terminal type (DA1). Answer right here so this goes out before that reply.
      if (report === 'query') this.reply?.(STATUS_REPLY)
      else if (report) {
        this.statusRevision++
        this.changeStatus(() => this.status.apply(report, Date.now()))
      }
      return true
    })
    parser.registerOscHandler(7, (body) => {
      this.reportedCwd = reportedDirectory(body) ?? this.reportedCwd
      return true
    })
    // If the shell prompt appears again or the terminal is reset, the program has ended.
    const ended = () => {
      this.resetAgent('terminal')
      return false
    }
    parser.registerOscHandler(133, (body) => (/^A(;|$)/.test(body) ? ended() : false))
    parser.registerEscHandler({ final: 'c' }, ended)
  }

  static from(
    saved: { checkpoint?: Checkpoint; records: LogRecord[] },
    initial: { cols: number; rows: number; reportedCwd?: string },
    status?: SavedStatus,
  ): Screen {
    const { cols, rows, serialized } = { serialized: '', ...initial, ...saved.checkpoint }
    const screen = new Screen(cols, rows, new AgentStatus(status), initial.reportedCwd)
    screen.replaying = true
    if (serialized) screen.terminal.write(serialized)
    for (const r of saved.records) {
      if (r.type === 'output') screen.write(r.data)
      else if (r.type === 'resize') screen.resize(r.cols, r.rows)
      else screen.terminal.write('', () => screen.resetAgent())
    }
    // The archived output may include directory reports from a prior PTY.
    screen.terminal.write('', () => {
      screen.reportedCwd = initial.reportedCwd
      screen.replaying = false
    })
    return screen
  }

  /**
   * If output written after this contains queries such as cursor position, answers go to reply. Nothing written so far is answered.
   * Without an answer, ConPTY and programs hang waiting.
   */
  answer(reply: (data: string) => void): void {
    this.terminal.write('', () => {
      this.terminal.onData(reply)
      this.reply = reply
    })
  }

  /** Called once after everything written so far is applied, then each time the agent status changes. */
  onAgent(listener: (agent: AgentState | undefined) => void): void {
    this.terminal.write('', () => {
      this.agentListener = listener
      listener(this.status.current)
    })
  }

  private changeStatus(change: () => void): void {
    const before = JSON.stringify(this.status.saved)
    change()
    if (JSON.stringify(this.status.saved) !== before) this.agentListener?.(this.status.current)
  }

  get agentRevision(): number {
    return this.statusRevision
  }

  get directory(): string | undefined {
    return this.reportedCwd
  }

  clearDirectory(): void {
    this.reportedCwd = undefined
  }

  ready(): Promise<void> {
    return new Promise((resolve) => this.terminal.write('', resolve))
  }

  resetAgent(source: 'terminal' | 'foreground' = 'foreground'): void {
    this.prompt?.(source === 'terminal' && !this.replaying)
    this.changeStatus(() => this.status.reset())
  }

  onPrompt(listener: (fromTerminal: boolean) => void) {
    this.prompt = listener
  }
  /** The window title set by the program. */
  onTitle(listener: (title: string) => void): void {
    this.terminal.onTitleChange((title) => {
      this.statusRevision++
      listener(title)
    })
  }

  /** Returns the part applied to the screen this time. A control sequence cut off at the end is applied when the rest arrives. */
  write(data: Buffer): Buffer {
    const shown = this.gate.push(data)
    if (shown.length) this.terminal.write(shown)
    return shown
  }

  /** The tail that was received but not yet applied to the screen. */
  get held(): Buffer {
    return this.gate.held
  }

  /** write is processed later, so resizes join the same queue. */
  resize(cols: number, rows: number): void {
    this.terminal.write('', () => {
      this.pages.beforeChange()
      this.terminal.resize(cols, rows)
    })
  }

  agentPrompt(pasted = false): Promise<boolean> {
    return new Promise((resolve) =>
      this.terminal.write('', () => {
        const { buffer, modes } = this.terminal
        const { baseY, cursorY, cursorX } = buffer.active
        const line = buffer.active.getLine(baseY + cursorY)
        const before = line?.translateToString(true, 0, cursorX) ?? ''
        const page = Array.from({ length: this.terminal.rows }, (_, i) =>
          buffer.active.getLine(baseY + i)?.translateToString(true),
        ).join('\n')
        // A highlighted menu item can have the same chevron as the editor.
        const idle = this.status.current?.state
        const editor =
          idle === 'idle' || (!idle && /\? (?:for )?(?:shortcuts|help)|ctrl\+[^ ]+ (?:to |for )/i.test(page))
        const dialog = /(?:trust (?:the|this)|yes,? (?:allow|proceed)|sign in to|enter to confirm)/i.test(page)
        resolve(modes.bracketedPasteMode && editor && !dialog && (pasted || /^[\s│]*[❯›>]\s*$/u.test(before)))
      }),
    )
  }

  history(limit: number): Promise<import('./protocol.js').History> {
    return new Promise((resolve) => this.terminal.write('', () => resolve(this.pages.read(limit))))
  }

  /** Copy only printable cells from a lost full-screen program, never its raw escape sequences. */
  alternatePage(): Promise<string> {
    return new Promise((resolve) =>
      this.terminal.write('', () => {
        const buffer = this.terminal.buffer.active
        if (buffer.type !== 'alternate') return resolve('')
        const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '')
        while (lines.at(-1) === '') lines.pop()
        resolve(lines.map((line) => line.replace(/\p{Cc}/gu, '') + '\r\n').join(''))
      }),
    )
  }

  /** A screen containing only what was written before this call. */
  snapshot(): Promise<Checkpoint> {
    return new Promise((ok, fail) =>
      this.terminal.write('', () => {
        try {
          ok({ serialized: this.serializer.serialize(), cols: this.terminal.cols, rows: this.terminal.rows })
        } catch (e) {
          fail(e as Error)
        }
      }),
    )
  }

  /** Disposes after finishing any pending snapshots. */
  dispose(): void {
    this.terminal.write('', () => this.terminal.dispose())
  }
}
