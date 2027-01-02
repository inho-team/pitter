import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { MAX_LINES, audit, check, measure, ratchet, scan } from './lint-video-engine.mjs'

const file = 'packages/video-engine/crates/a/src/lib.rs'
const code = (lines) => 'let a = 1;\n'.repeat(lines)
const counts = (lines, longFunctions = 0) => ({ [file]: { lines, longFunctions } })
const limits = (lines, longFunctions) => ({
  lines: lines ? { [file]: lines } : {},
  longFunctions: longFunctions ? { [file]: longFunctions } : {},
})

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'pitter-video-engine-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q'], { cwd: root })
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
  return root
}

test('scans Rust files with forward slashes and skips ignored output, other folders and deleted files', (t) => {
  const root = fixture(t, {
    '.gitignore': 'out/\n',
    [file]: code(2),
    'packages/video-engine/crates/a/src/gone.rs': code(1),
    'packages/video-engine/out/target/generated.rs': code(900),
    'packages/video-engine/README.md': code(900),
    'engine/core.rs': code(900),
  })
  execFileSync('git', ['add', '.'], { cwd: root })
  rmSync(join(root, 'packages/video-engine/crates/a/src/gone.rs'))
  assert.deepEqual(scan(root), counts(2))
})

test('a new large file and a new exception fail on disk, and an empty folder is not a pass', (t) => {
  const attribute = '#[expect(clippy::too_many_lines, reason = "one table")]\n'
  const root = fixture(t, { [file]: attribute + code(MAX_LINES) })
  const { errors } = check(root, limits())
  assert.equal(errors.length, 2)
  assert.match(errors[0], /^packages\/video-engine\/crates\/a\/src\/lib\.rs: 501 lines of code, over 500/)
  assert.match(errors[1], /1 too_many_lines exceptions, up from 0/)
  assert.throws(() => check(fixture(t, {}), limits()), /No Rust files/)
})

test('counts lines of code the same for LF and CRLF', () => {
  const text = [
    '//! Module docs',
    '',
    'fn a() { // trailing',
    '    /* outer /* nested */',
    '       still a comment */',
    '    let url = "https://example.com"; /* tail */',
    '    let raw = r#"',
    '// text "inside" a string',
    '"#;',
    "    let quote = '\"'; let slash = '\\''; // it's done",
    '    let life: &\'static str = "/*";',
    '}',
  ].join('\n')
  assert.equal(measure(text).lines, 8)
  assert.deepEqual(measure(text.replaceAll('\n', '\r\n')), measure(text))
})

test('counts every attribute that excuses a long function, but not text about it', () => {
  const found = (text) => measure(text).longFunctions
  assert.equal(
    found('#[expect(\r\n  clippy::too_many_arguments,\r\n  clippy::too_many_lines,\r\n  reason = "(x)"\r\n)]'),
    1,
  )
  assert.equal(found('#![allow(clippy::too_many_lines)]\n#[cfg_attr(test, allow(clippy::too_many_lines))]'), 2)
  assert.equal(found('#[allow(clippy::pedantic)]'), 1)
  assert.equal(found('// #[allow(clippy::too_many_lines)]\n/* #[allow(clippy::too_many_lines)] */'), 0)
  assert.equal(found('let a = "#[allow(clippy::too_many_lines)]"; let b = r"allow(clippy::too_many_lines)";'), 0)
  assert.equal(found('#[allow(dead_code, reason = "not clippy::too_many_lines")]\n#[warn(clippy::too_many_lines)]'), 0)
})

test('small edits pass, and growth past a ceiling or one more exception fails', () => {
  assert.deepEqual(audit(counts(700, 1), limits(700, 1)), [])
  assert.deepEqual(audit(counts(MAX_LINES), limits()), [])
  assert.match(audit(counts(701), limits(700))[0], /over its ceiling of 700/)
  assert.match(audit(counts(MAX_LINES + 1), limits())[0], /Split the file/)
  assert.match(audit(counts(10, 2), limits(0, 1))[0], /2 too_many_lines exceptions, up from 1/)
})

test('reports stale entries, which --ratchet lowers or drops', () => {
  const stale = [
    [counts(600), limits(900), limits(700)],
    [counts(MAX_LINES), limits(700), limits()],
    [{}, limits(700, 2), limits()],
    [counts(10, 1), limits(0, 2), limits(0, 1)],
  ]
  for (const [now, before, after] of stale) {
    const errors = audit(now, before)
    assert.ok(errors.length && errors.every((error) => error.endsWith('Run --ratchet.')))
    assert.deepEqual(ratchet(now, before), after)
    assert.deepEqual(audit(now, after), [])
  }
})

test('--ratchet leaves room for small edits and never raises a ceiling or admits a violation', () => {
  for (let lines = MAX_LINES + 1; lines < 700; lines++) {
    const next = ratchet(counts(lines), limits(5000))
    const room = next.lines[file] - lines
    assert.ok(room >= 100 && room < 150)
    assert.deepEqual(audit(counts(lines - 50 > MAX_LINES ? lines - 50 : lines), next), [])
  }
  const now = { ...counts(800, 3), 'packages/video-engine/new.rs': { lines: 600, longFunctions: 1 } }
  assert.deepEqual(ratchet(now, limits(700, 1)), limits(700, 1))
  assert.equal(audit(now, ratchet(now, limits(700, 1))).length, 4)
})

test('the recorded ceilings name only large files and real counts', () => {
  const { lines, longFunctions } = JSON.parse(
    readFileSync(new URL('./video-engine-limits.json', import.meta.url), 'utf8'),
  )
  for (const ceiling of Object.values(lines)) assert.ok(Number.isSafeInteger(ceiling) && ceiling > MAX_LINES)
  for (const count of Object.values(longFunctions)) assert.ok(Number.isSafeInteger(count) && count > 0)
})

test('the repository oxlint config rejects an empty catch unless it says why', (t) => {
  const root = fixture(t, {
    'bad.ts': 'try {\n  run()\n} catch {}\n',
    'good.ts':
      'try {\n  run()\n} catch {\n  // Already closed.\n}\nexport const text = "try {} catch {}" // catch {}\n',
  })
  const bin = join(dirname(createRequire(import.meta.url).resolve('oxlint/package.json')), 'bin/oxlint')
  const config = join(import.meta.dirname, '../.oxlintrc.json')
  const run = spawnSync(process.execPath, [bin, '-c', config, '--format=json', '.'], { cwd: root, encoding: 'utf8' })
  const found = JSON.parse(run.stdout).diagnostics.map(({ code, filename }) => [code, filename.replaceAll('\\', '/')])
  assert.deepEqual(found, [['eslint(no-empty)', 'bad.ts']])
  assert.notEqual(run.status, 0)
})
