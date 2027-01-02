// Checks the shared repo skills under .agents/skills and their generated Claude Code mirrors under .claude/skills.
// Run with --write to regenerate the mirrors from .agents/skills.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CANONICAL = '.agents/skills'
const MIRROR = '.claude/skills'
const GUIDE_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  'DESIGN.md',
  'README.md',
  'docs/contributing.md',
  'docs/development.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
  '.githooks/README.md',
]

export function mirrorHeader(name) {
  return `<!-- Generated mirror of .agents/skills/${name}/SKILL.md. Edit the canonical file and run node scripts/lint-agent-skills.mjs --write. Do not edit. -->`
}

/** Adds the generated header after the frontmatter so the mirror keeps the frontmatter at line 1. */
export function mirrorText(name, canonical) {
  const header = mirrorHeader(name)
  const lines = canonical.split('\n')
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) lines.splice(end + 1, 0, header)
    else lines.unshift(header)
  } else lines.unshift(header)
  return lines.join('\n')
}

export function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)
  if (!match) return null
  const fields = {}
  for (const line of match[1].split('\n')) {
    const field = /^([a-z][a-z0-9_-]*):\s*(.*)$/.exec(line)
    if (field) fields[field[1]] = field[2].trim()
  }
  return fields
}

export function skillErrors(folder, text) {
  const errors = []
  const label = `${CANONICAL}/${folder}/SKILL.md`
  const frontmatter = parseFrontmatter(text)
  if (!frontmatter) errors.push(`${label}: missing --- frontmatter`)
  else {
    if (!frontmatter.name) errors.push(`${label}: frontmatter has no name`)
    else if (frontmatter.name !== folder)
      errors.push(`${label}: name ${frontmatter.name} does not match folder ${folder}`)
    if (!frontmatter.description) errors.push(`${label}: frontmatter has no description`)
  }
  for (const heading of ['## When to use', '## Verify']) {
    if (!new RegExp(`^${heading}\\s*$`, 'm').test(text)) errors.push(`${label}: missing ${heading} section`)
  }
  return errors
}

/** Skill names linked from the Skills table in AGENTS.md. */
export function tableSkills(agentsText) {
  const section = agentsText.split('\n## Skills\n')[1]?.split('\n## ')[0] ?? ''
  return [...section.matchAll(/\(\.agents\/skills\/([a-z0-9-]+)\/SKILL\.md\)/g)].map((match) => match[1])
}

/** Names of the Pitter product skills (packages/cli/src/skills/*.md). */
export function productSkills(root) {
  const dir = join(root, 'packages/cli/src/skills')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.replace(/\.md$/, ''))
}

function folders(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

function nameErrors(name, product) {
  const label = `${CANONICAL}/${name}`
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return [`${label}: use a kebab-case skill name`]
  if (product.has(name)) return [`${label}: name collides with the product skill ${name}`]
  if (name.startsWith('pitter-')) return [`${label}: repo skills may not use the pitter- prefix`]
  return []
}

function checkMirror(root, name, text, write, errors, writes) {
  const expected = mirrorText(name, text)
  const mirrorFile = join(root, MIRROR, name, 'SKILL.md')
  const actual = existsSync(mirrorFile) ? readFileSync(mirrorFile, 'utf8') : null
  if (actual === expected) return
  if (write) {
    mkdirSync(dirname(mirrorFile), { recursive: true })
    writeFileSync(mirrorFile, expected)
    writes.push(`${MIRROR}/${name}/SKILL.md`)
  } else if (actual === null)
    errors.push(`${MIRROR}/${name}/SKILL.md: missing mirror; run node scripts/lint-agent-skills.mjs --write`)
  else
    errors.push(
      `${MIRROR}/${name}/SKILL.md: differs from ${CANONICAL}/${name}/SKILL.md; edit the canonical file and run --write (never edit the mirror)`,
    )
}

function tableErrors(root, skills) {
  const agentsFile = join(root, 'AGENTS.md')
  if (!existsSync(agentsFile)) return ['AGENTS.md: missing']
  const listed = tableSkills(readFileSync(agentsFile, 'utf8'))
  const errors = []
  for (const name of skills.filter((skill) => !listed.includes(skill)))
    errors.push(`AGENTS.md: Skills table does not link ${CANONICAL}/${name}/SKILL.md`)
  for (const name of listed.filter((skill) => !skills.includes(skill)))
    errors.push(`AGENTS.md: Skills table links ${CANONICAL}/${name}/SKILL.md but the skill does not exist`)
  if (new Set(listed).size !== listed.length) errors.push('AGENTS.md: Skills table lists a skill more than once')
  return errors
}

function referenceErrors(root) {
  const errors = []
  for (const guide of GUIDE_FILES) {
    const file = join(root, guide)
    if (!existsSync(file) || !statSync(file).isFile()) continue
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/(?:\.agents|\.claude)\/skills\/([a-z0-9-]+)\/SKILL\.md/g)) {
      if (!existsSync(join(root, match[0]))) errors.push(`${guide}: links ${match[0]} which does not exist`)
    }
  }
  return errors
}

export function audit(root, { write = false } = {}) {
  const errors = []
  const writes = []
  const skills = folders(join(root, CANONICAL))
  if (!skills.length) errors.push(`${CANONICAL}: no skills found`)
  const product = new Set(productSkills(root))

  for (const name of skills) {
    const file = join(root, CANONICAL, name, 'SKILL.md')
    if (!existsSync(file)) {
      errors.push(`${CANONICAL}/${name}: missing SKILL.md`)
      continue
    }
    errors.push(...nameErrors(name, product))
    const text = readFileSync(file, 'utf8')
    errors.push(...skillErrors(name, text))
    checkMirror(root, name, text, write, errors, writes)
  }

  for (const name of folders(join(root, MIRROR))) {
    if (!skills.includes(name))
      errors.push(`${MIRROR}/${name}: no canonical skill under ${CANONICAL}; remove the mirror or add the skill`)
  }

  errors.push(...tableErrors(root, skills), ...referenceErrors(root))
  return { errors, writes }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--write')
  if (unknown.length) {
    console.error(`Unknown option: ${unknown.join(' ')}`)
    process.exit(2)
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const { errors, writes } = audit(root, { write: args.includes('--write') })
  for (const file of writes) console.log(`wrote ${file}`)
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
}
