import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { ImportedFrom } from '../src/imported.js'
import { importMaestro } from '../src/maestro.js'
import { importReplay } from '../src/replay.js'

const USAGE = `Usage:
  qa:import -- maestro --report <report.xml> [--artifacts <folder of one run>] <where>
  qa:import -- replay --file <export.json> <where>
where: --out <new folder> --url <address> --commit <hash> --app-version <version> --size 390x844 --theme dark|light --lang ko|en`

const { values, positionals } = parseArgs({
  // pnpm passes its own separator on.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  allowPositionals: true,
  options: {
    report: { type: 'string' },
    artifacts: { type: 'string' },
    file: { type: 'string' },
    out: { type: 'string' },
    url: { type: 'string' },
    commit: { type: 'string' },
    'app-version': { type: 'string' },
    size: { type: 'string' },
    theme: { type: 'string' },
    lang: { type: 'string' },
  },
})
const { url, commit, theme, lang, 'app-version': appVersion } = values
const [, width, height] = /^(\d+)x(\d+)$/.exec(values.size ?? '') ?? []
const [kind, ...extra] = positionals
const input = kind === 'maestro' ? values.report : kind === 'replay' ? values.file : undefined
if (!input || extra.length || !values.out || !url || !commit || !appVersion || !width || !height) throw new Error(USAGE)
if (theme !== 'dark' && theme !== 'light') throw new Error(USAGE)
if (lang !== 'ko' && lang !== 'en') throw new Error(USAGE)

// pnpm runs scripts in the package folder, but a person writes paths relative to their own.
const here = (path: string) => resolve(process.env.INIT_CWD ?? '.', path)
const out = here(values.out)
if (existsSync(out)) throw new Error(`${out} already exists. Name a new folder.`)
const from: ImportedFrom = {
  target: { url, commit, appVersion },
  size: { width: Number(width), height: Number(height) },
  theme,
  lang,
}

if (kind === 'maestro') {
  const artifacts = values.artifacts && here(values.artifacts)
  const { views, findings } = await importMaestro({ ...from, report: here(input), artifacts, out })
  const bare = views.filter((view) => !view.shots.length).length
  console.log(`${views.length} flows, ${findings.length} failed, ${bare} without a picture. Bundle: ${out}`)
} else {
  const { views, findings, ignored } = await importReplay({
    ...from,
    content: await readFile(here(input), 'utf8'),
    out,
  })
  console.log(`${views.length} pages, ${findings.length} findings. Bundle: ${out}`)
  for (const [name, count] of Object.entries(ignored)) console.log(`Not used: ${count} × ${name}`)
}
