import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

export type Checkpoint = { serialized: string; cols: number; rows: number }
export type LogRecord =
  { type: 'output'; data: Buffer } | { type: 'resize'; cols: number; rows: number } | { type: 'agentReset' }
export type WriteFile = (path: string, data: Buffer | string, flag: 'a' | 'w') => void

// Take a screen snapshot every 4 MiB of framed output, never on a timer for quiet shells.
const ROTATE_BYTES = 4 * 1024 * 1024
const HEADER = 5
const OUTPUT = 1
const RESIZE = 2
/** A write failed here and output is missing. */
const HOLE = 3
/** The tail not yet applied to the screen when switching generations. It is also in the previous generation, so it does not count as raw output. */
const CARRY = 4

export const writeFile: WriteFile = (path, data, flag) => writeFileSync(path, data, { flag, mode: 0o600 })

/**
 * Records of one session. Restored from a checkpoint holding the screen and the log after it.
 * A log record is [u32 BE length][u8 kind][content], and each generation (log-0, log-1 …) has its own file.
 */
export class SessionLog {
  /** The checkpoint is corrupt or a write has failed. The restored screen is missing output. */
  readonly damaged: boolean
  private hole = false
  private generation: number
  private size: number
  private rotating = false
  private offset = 0

  get outputBytes() {
    return this.offset
  }

  private constructor(
    private readonly dir: string,
    private readonly write: WriteFile,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    let damaged = this.setAsideBrokenCheckpoint()
    const checkpoint = this.checkpoint()
    this.offset = checkpoint?.outputBytes ?? 0
    // Discards the last record if it was cut off by a crash during the write.
    for (const n of this.generations()) {
      const bytes = readFileSync(this.path(n))
      const { records, end } = parse(bytes)
      if (n >= (checkpoint?.generation ?? 0)) {
        for (const record of records) {
          if (record.type === 'output') this.offset += record.data.length
          if (record.type === 'hole' && record.offset !== undefined) this.offset = record.offset
        }
      }
      if (records.some((r) => r.type === 'hole')) damaged = true
      if (end < bytes.length) truncateSync(this.path(n), end)
    }
    this.damaged = damaged
    this.generation = this.generations().at(-1) ?? checkpoint?.generation ?? 0
    this.size = readIfExists(this.path(this.generation))?.length ?? 0
  }

  static open(dir: string, write: WriteFile = writeFile): SessionLog {
    return new SessionLog(dir, write)
  }

  get isNew(): boolean {
    return this.generation === 0 && this.size === 0
  }

  get shouldRotate(): boolean {
    return !this.rotating && this.size > ROTATE_BYTES
  }

  appendOutput(data: Buffer): void {
    try {
      this.append(OUTPUT, data)
    } finally {
      this.offset += data.length
    }
  }

  /** Store the next absolute byte position in the existing HOLE frame. Older readers ignore its payload. */
  skipTo(offset: number): void {
    if (offset <= this.offset) return
    this.offset = offset
    this.hole = true
  }

  // Keep the divider in history, but count only the new holder's bytes for replay.
  beginShell(divider: Buffer, cols: number, rows: number) {
    this.appendOutput(divider)
    this.offset = 0
    this.hole = true
    this.appendResize(cols, rows)
  }

  appendResize(cols: number, rows: number): void {
    const size = Buffer.alloc(4)
    size.writeUInt16BE(cols, 0)
    size.writeUInt16BE(rows, 2)
    this.append(RESIZE, size)
  }

  /** Right after beginRotate, passes on the tail that will not be in the snapshot. */
  appendCarry(held: Buffer): void {
    if (held.length) this.append(CARRY, held)
  }

  load(agentResetAt?: number): { checkpoint?: Checkpoint; records: LogRecord[] } {
    const saved = this.checkpoint()
    const all = this.read(saved?.generation ?? 0)
    let offset = saved?.outputBytes ?? 0
    let resetAt = agentResetAt !== undefined && agentResetAt >= offset ? agentResetAt : undefined
    const records: LogRecord[] = []
    const reset = () => {
      if (resetAt === undefined || offset < resetAt) return
      records.push({ type: 'agentReset' })
      resetAt = undefined
    }
    // If the previous generation was read too, the carried tail is already included.
    if (saved && all[0]?.type === 'carry') records.push({ type: 'output', data: all[0].data })
    for (const record of all) {
      if (record.type === 'carry') continue
      if (record.type === 'hole') {
        offset = record.offset ?? offset
        continue
      }
      reset()
      records.push(record)
      if (record.type === 'output') offset += record.data.length
    }
    reset()
    if (!saved) return { records }
    const { serialized, cols, rows } = saved
    return { checkpoint: { serialized, cols, rows }, records }
  }

  /** The end of the raw output. Reads back to the previous generation, which is kept for comparison. */
  tail(bytes: number): Buffer {
    const output = this.read(0).flatMap((r) => (r.type === 'output' ? [r.data] : []))
    return Buffer.concat(output).subarray(-bytes)
  }

  /**
   * Starts writing to a new generation. Give the returned function the screen as of this exact moment to commit it.
   * If we die before the commit, it is restored from the old checkpoint and the logs of both generations.
   */
  beginRotate(): (checkpoint: Checkpoint) => void {
    const generation = ++this.generation
    const outputBytes = this.offset
    this.size = 0
    this.rotating = true
    return (checkpoint) => {
      this.rotating = false
      const path = join(this.dir, 'checkpoint.json')
      // Even if the new log is empty, the file must exist so the next open knows the generation.
      this.write(this.path(generation), '', 'a')
      this.write(`${path}.tmp`, JSON.stringify({ generation, outputBytes, ...checkpoint }), 'w')
      renameSync(`${path}.tmp`, path)
      for (const n of this.generations()) if (n < generation - 1) unlinkSync(this.path(n))
    }
  }

  private append(type: number, payload: Buffer): void {
    const path = this.path(this.generation)
    let bytes = frame(type, payload)
    if (this.hole) {
      const position = Buffer.alloc(8)
      position.writeDoubleBE(this.offset)
      bytes = Buffer.concat([frame(HOLE, position), bytes])
    }
    try {
      this.write(path, bytes, 'a')
    } catch (e) {
      this.hole = true
      // A partial write would make later records unreadable too, so roll it back.
      if (existsSync(path)) truncateSync(path, this.size)
      throw e
    }
    this.hole = false
    this.size += bytes.length
  }

  private read(from: number): StoredRecord[] {
    return this.generations()
      .filter((n) => n >= from)
      .flatMap((n) => parse(readFileSync(this.path(n))).records)
  }

  private setAsideBrokenCheckpoint(): boolean {
    try {
      const saved = this.checkpoint()
      if (!saved || Number.isInteger(saved.generation)) return false
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
    }
    const path = join(this.dir, 'checkpoint.json')
    renameSync(path, `${path}.broken`)
    return true
  }

  private checkpoint(): (Checkpoint & { generation: number; outputBytes?: number }) | undefined {
    const raw = readIfExists(join(this.dir, 'checkpoint.json'))
    return raw && JSON.parse(raw.toString('utf8'))
  }

  private generations(): number[] {
    return readdirSync(this.dir)
      .flatMap((name) => /^log-(\d+)$/.exec(name)?.[1] ?? [])
      .map(Number)
      .sort((a, b) => a - b)
  }

  private path(generation: number): string {
    return join(this.dir, `log-${generation}`)
  }
}

type StoredRecord =
  Exclude<LogRecord, { type: 'agentReset' }> | { type: 'hole'; offset?: number } | { type: 'carry'; data: Buffer }

function frame(type: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(HEADER)
  header.writeUInt32BE(payload.length, 0)
  header.writeUInt8(type, 4)
  return Buffer.concat([header, payload])
}

function parse(bytes: Buffer): { records: StoredRecord[]; end: number } {
  const records: StoredRecord[] = []
  let at = 0
  while (at + HEADER <= bytes.length) {
    const next = at + HEADER + bytes.readUInt32BE(at)
    if (next > bytes.length) break
    const type = bytes.readUInt8(at + 4)
    const payload = bytes.subarray(at + HEADER, next)
    if (type === OUTPUT) records.push({ type: 'output', data: payload })
    else if (type === CARRY) records.push({ type: 'carry', data: payload })
    else if (type === HOLE)
      records.push({ type: 'hole', offset: payload.length === 8 ? payload.readDoubleBE() : undefined })
    else if (type === RESIZE && payload.length === 4)
      records.push({ type: 'resize', cols: payload.readUInt16BE(0), rows: payload.readUInt16BE(2) })
    else break
    at = next
  }
  return { records, end: at }
}

export function readIfExists(path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
