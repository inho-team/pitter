/**
 * Runs work on the same path one at a time, in the order it arrived. Work on other paths is not held up.
 * The idea of one lock per path comes from rclone (MIT, backend/sftp/stringlock.go).
 */
export class PathLock {
  /** Paths in use and who waits for each. */
  private readonly waiting = new Map<string, (() => void)[]>()

  /** An abort also ends the wait. Once the work has started, it has to watch the signal itself. */
  async run<T>(path: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    await this.enter(path, signal)
    try {
      return await work()
    } finally {
      const next = this.waiting.get(path)?.shift()
      if (next) next()
      else this.waiting.delete(path)
    }
  }

  private async enter(path: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const line = this.waiting.get(path)
    if (!line) {
      this.waiting.set(path, [])
      return
    }
    await new Promise<void>((resolve, reject) => {
      const go = () => {
        signal.removeEventListener('abort', leave)
        resolve()
      }
      const leave = () => {
        line.splice(line.indexOf(go), 1)
        reject(signal.reason)
      }
      line.push(go)
      signal.addEventListener('abort', leave, { once: true })
    })
  }
}
