import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, lstatSync, renameSync, unlinkSync } from 'node:fs'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { readReceipt, writeReceipt } from './verified-release.js'

const APP_ID = 'dev.pitter.desktop'
const APP = 'Pitter.app'
const staging = /^\.pitter-update-[A-Za-z0-9]{6}$/
const exec = promisify(execFile)

/** Runs a macOS tool by its full path and returns everything it printed. */
export type Run = (program: string, args: string[]) => Promise<string>
const runTool: Run = async (program, args) => {
  const { stdout, stderr } = await exec(program, args, { timeout: 5 * 60_000, maxBuffer: 4 * 1024 * 1024 })
  return stdout + stderr
}

/** The app bundle that is running. undefined if it cannot be replaced where it is. */
export function replaceableBundle(execPath: string): string | undefined {
  const bundle = dirname(dirname(dirname(execPath)))
  // macOS runs a quarantined app from a random read-only copy. Replacing that copy would not update the real one.
  if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/')) return undefined
  try {
    if (!lstatSync(bundle).isDirectory()) return undefined
    accessSync(dirname(bundle), constants.W_OK)
    // Moving a directory to another parent also needs write access to the directory itself.
    accessSync(bundle, constants.W_OK)
    return bundle
  } catch {
    return undefined
  }
}

/** Same app, same developer team and notarized by Apple. */
export const requirement = (team: string) =>
  `anchor apple generic and identifier "${APP_ID}" and certificate leaf[subject.OU] = "${team}" and notarized`

/**
 * Waits for Pitter ($1) to exit, then opens the app at $2. If macOS cannot open the new app, puts back the old one kept in $3.
 * The wait is bounded so that a stuck process does not leave this script running.
 */
export const REOPEN = `
i=0
while kill -0 "$1" 2>/dev/null && [ "$i" -lt 300 ]; do /bin/sleep 0.2; i=$((i+1)); done
/usr/bin/open "$2" && exit 0
[ -d "$3/old.app" ] || exit 1
/bin/mv "$2" "$3/failed.app" && /bin/mv "$3/old.app" "$2" && /usr/bin/open "$2"
`

// The script is fixed and the paths are only positional arguments, so the shell never parses them.
// It inherits the environment on purpose: open passes it on, and the new app starts like the old one did.
function reopen(bundle: string, dir: string) {
  spawn('/bin/sh', ['-c', REOPEN, 'pitter-update', String(process.pid), bundle, dir], {
    cwd: '/',
    detached: true,
    stdio: 'ignore',
  }).unref()
}

/** tried: the swap was started, so a different running version means it failed. */
type State = { version: string; dir?: string; tried?: boolean }

export type MacInstallDeps = {
  /** Records the update in progress, so that the next launch can clean up and see whether it worked. */
  file: string
  execPath?: string
  run?: Run
  open?: typeof reopen
}

/** Replaces the running app with the one in a downloaded disk image. */
export function macInstaller({ file, execPath = process.execPath, run = runTool, open = reopen }: MacInstallDeps) {
  const bundle = replaceableBundle(execPath)
  let ready: { version: string; dir: string } | undefined
  let stayed: (() => void) | undefined

  function read(): State | undefined {
    try {
      const data = JSON.parse(readReceipt(file) ?? 'null') as State | null
      return typeof data?.version === 'string' ? data : undefined
    } catch {
      return undefined
    }
  }
  const write = (state: State) => writeReceipt(file, JSON.stringify(state))

  // Electron's fs treats app.asar as a folder and cannot delete a bundle, so rm does it.
  // Delete only a staging folder next to this app, whatever the record says.
  async function discard(dir: string | undefined) {
    if (!bundle || !dir || dirname(dir) !== dirname(bundle) || !staging.test(basename(dir))) return
    await run('/bin/rm', ['-rf', dir]).catch(() => {})
  }

  async function copyFromImage(image: string, to: string) {
    const mount = await mkdtemp(join(tmpdir(), 'pitter-image-'))
    try {
      await run('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, image])
      try {
        const source = join(mount, APP)
        if (!lstatSync(source).isDirectory()) throw Error('No app in the image')
        // The signature check below replaces the first-open question, so do not carry the download mark over.
        await run('/usr/bin/ditto', ['--noqtn', source, to])
      } finally {
        await run('/usr/bin/hdiutil', ['detach', '-force', mount]).catch(() => {})
      }
    } finally {
      await rmdir(mount).catch(() => {})
    }
  }

  async function verify(app: string, team: string, version: string) {
    await run('/usr/bin/codesign', ['--verify', '--strict', '--deep', '-R=' + requirement(team), app])
    const info = join(app, 'Contents', 'Info.plist')
    const actual = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', info])
    if (actual.trim() !== version) throw Error('Unexpected app version')
  }

  /** The team that signed the running app. A development build has none and cannot vouch for an update. */
  async function team(app: string) {
    const signature = await run('/usr/bin/codesign', ['-dv', app]).catch(() => '')
    return /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(signature)?.[1]
  }

  /**
   * Copies the app out of the verified image and checks it. Returns false if this app cannot replace itself,
   * and throws if the new app is not a genuine Pitter of that version.
   */
  async function prepare(image: string, version: string): Promise<boolean> {
    if (ready?.version === version) return true
    if (!bundle) return false
    const last = read()
    // Replacing failed before. Trying the same way again would only restart the app for nothing.
    if (last?.tried && last.version === version) return false
    const signer = await team(bundle)
    if (!signer) return false
    await discard(ready?.dir ?? last?.dir)
    ready = undefined
    // On the same volume as the app, so that the swap is only a rename.
    const dir = await mkdtemp(join(dirname(bundle), '.pitter-update-')).catch(() => undefined)
    if (!dir) return false
    const app = join(dir, APP)
    try {
      write({ version, dir })
      try {
        await copyFromImage(image, app)
      } catch {
        // No space, or the image did not mount. The user can still install from the image.
        await discard(dir)
        return false
      }
      await verify(app, signer, version)
    } catch (e) {
      await discard(dir)
      throw e
    }
    ready = { version, dir }
    return true
  }

  /** Call when the app is about to exit and nothing uses the bundle any more. Synchronous, because nothing runs after that. */
  function swap() {
    if (!bundle || !ready) return
    const { version, dir } = ready
    ready = undefined
    const old = join(dir, 'old.app')
    try {
      write({ version, dir, tried: true })
      renameSync(bundle, old)
      try {
        renameSync(join(dir, APP), bundle)
      } catch (e) {
        renameSync(old, bundle)
        throw e
      }
    } catch (e) {
      console.error('[pitter] Could not replace the app', (e as NodeJS.ErrnoException).code)
    }
    open(bundle, dir)
  }

  /** Call once the app has started. Deletes the old version, which was kept until now in case the new one did not open. */
  async function finish(running: string) {
    const state = read()
    if (!state) return
    await discard(state.dir)
    const failed = state.tried && state.version !== running
    if (failed) write({ version: state.version, tried: true })
    else unlinkSync(file)
  }

  /** The offer changed. The copy is deleted at the next launch. */
  function forget() {
    ready = undefined
    stayed = undefined
  }

  /** What to do if the user cancels the quit that would have installed the update. */
  function onStay(run: () => void) {
    stayed = run
  }
  /** The user cancelled quitting. A later quit must not replace and reopen the app by surprise. */
  function stay() {
    const run = stayed
    forget()
    run?.()
  }

  return { prepare, swap, finish, forget, onStay, stay }
}
export type MacInstaller = ReturnType<typeof macInstaller>
