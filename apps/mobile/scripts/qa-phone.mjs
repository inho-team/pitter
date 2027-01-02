// Runs the Maestro flows on the one started Android emulator and turns the result into an evidence bundle.
// Run: pnpm --filter @pitter/mobile qa:phone [debug APK]. Without an APK it uses the app that is installed.
// It needs adb and maestro in PATH. Everything it writes is in apps/mobile/test-results.
import { execFileSync, spawn } from 'node:child_process'
import { createWriteStream, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const APP = 'dev.pitter.mobile'
const mobile = join(import.meta.dirname, '..')
const engine = join(mobile, '../../packages/qa-engine')
const results = join(mobile, 'test-results')
const artifacts = join(results, 'maestro')
const report = join(results, 'report.xml')
const apk = process.argv.slice(2).find((arg) => arg !== '--')

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const children = []

/** Starts a program that keeps running, and waits until it prints the text. Its output also goes to a file. */
function start(name, args, ready, act = () => {}) {
  const log = createWriteStream(join(results, `${name}.log`))
  const child = spawn(process.execPath, args, { cwd: mobile, stdio: ['ignore', 'pipe', 'pipe'] })
  children.push(child)
  let text = ''
  const wait = (pattern, minutes) =>
    new Promise((done, fail) => {
      const look = () => {
        if (!pattern.test(text)) return
        clearTimeout(late)
        done()
      }
      const late = setTimeout(
        () => fail(new Error(`${name} did not print ${pattern} in ${minutes} minutes. See ${name}.log`)),
        minutes * 60_000,
      )
      child.stdout.on('data', look)
      child.once('exit', () => fail(new Error(`${name} stopped early. See ${name}.log`)))
      look()
    })
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      text += data
      log.write(data)
    })
  return wait(ready, 3).then(() => act(wait))
}

/** The size in points, which is what the other bundles use. */
function screenSize() {
  const last = (text) => text.trim().split('\n').at(-1)
  const [width, height] = last(adb('shell', 'wm', 'size'))
    .match(/\d+/g)
    .map(Number)
  const scale = Number(last(adb('shell', 'wm', 'density')).match(/\d+/)[0]) / 160
  return `${Math.round(width / scale)}x${Math.round(height / scale)}`
}

/**
 * Waits until the device has been calm for half a minute. Right after the start, programs of the system can be too slow
 * to answer, and the message about it would cover the app in every flow.
 */
async function calmDown() {
  for (let calm = 0, tries = 0; calm < 6; tries++) {
    if (tries === 60) throw new Error('The device stayed too slow for five minutes')
    const [, stuck] = /Application Not Responding: ([\w.]+)/.exec(adb('shell', 'dumpsys', 'window', 'windows')) ?? []
    if (stuck === APP) throw new Error('Pitter stopped responding')
    if (stuck) {
      console.log(`Closing ${stuck}, which stopped responding`)
      adb('shell', 'am', 'force-stop', stuck)
    }
    calm = stuck ? 0 : calm + 1
    await sleep(5000)
  }
}

function maestro(flows, output, ...options) {
  const args = ['test', ...options, `--test-output-dir=${output}`, flows]
  // Maestro sends usage data unless told not to.
  const env = { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_DISABLE_UPDATE_CHECK: '1' }
  return new Promise((done, fail) => {
    const child = spawn('maestro', args, { cwd: mobile, env, stdio: 'inherit' })
    child.once('error', fail)
    child.once('exit', (code) => done(code ?? 1))
  })
}

const runFlows = () => maestro('maestro', artifacts, '--format', 'junit', '--output', report)

/** Takes the pictures for a design review as a phone and as an unfolded phone (832 x 750 points). */
async function takeReview() {
  const flow = 'maestro/review/screens.yaml'
  const folded = await maestro(flow, join(results, 'review/folded'))
  adb('shell', 'wm', 'size', '2184x1968')
  adb('shell', 'wm', 'density', '420')
  try {
    return (await maestro(flow, join(results, 'review/unfolded'))) || folded
  } finally {
    adb('shell', 'wm', 'size', 'reset')
    adb('shell', 'wm', 'density', 'reset')
  }
}

function importRun() {
  const runs = readdirSync(artifacts)
  if (runs.length !== 1) throw new Error(`Expected one Maestro run but found ${runs.length}`)
  const { expo } = JSON.parse(readFileSync(join(mobile, 'app.json'), 'utf8'))
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: mobile, encoding: 'utf8' }).trim()
  const night = adb('shell', 'cmd', 'uimode', 'night').includes('yes')
  const where = {
    report,
    artifacts: join(artifacts, runs[0]),
    out: join(results, 'qa-bundle'),
    url: 'http://127.0.0.1:47991',
    commit,
    'app-version': expo.version,
    size: screenSize(),
    theme: night ? 'dark' : 'light',
    lang: 'en',
  }
  const options = Object.entries(where).flatMap(([name, value]) => [`--${name}`, value])
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/import.ts', 'maestro', ...options], {
    cwd: engine,
    stdio: 'inherit',
  })
}

const language = adb('shell', 'getprop', 'ro.product.locale').trim()
if (!language.startsWith('en')) throw new Error(`The flows look for English texts, but the device uses ${language}`)
rmSync(results, { recursive: true, force: true })
mkdirSync(results, { recursive: true })

try {
  if (apk) adb('install', '-r', resolve(process.env.INIT_CWD ?? '.', apk))
  for (const port of ['8081', '47991']) adb('reverse', `tcp:${port}`, `tcp:${port}`)
  await start('server', ['--import', 'tsx', 'scripts/fake-server.mts'], /app port 47991/)
  const expo = join(dirname(createRequire(import.meta.url).resolve('expo/package.json')), 'bin/cli')
  // The first bundle takes minutes, which is longer than a flow waits.
  await start('metro', [expo, 'start', '--port', '8081'], /Waiting on/, (wait) => {
    adb('shell', 'monkey', '-p', APP, '-c', 'android.intent.category.LAUNCHER', '1')
    return wait(/Bundled \d+ms/, 10)
  })
  await calmDown()
  // Every picture uses the light theme. Each flow starts as a new installation, so the skin is always the first one.
  adb('shell', 'cmd', 'uimode', 'night', 'no')
  const failed = await runFlows()
  importRun()
  process.exitCode = (await takeReview()) || failed
} finally {
  writeFileSync(join(results, 'device.log'), adb('logcat', '-d'))
  for (const child of children) child.kill('SIGTERM')
}
