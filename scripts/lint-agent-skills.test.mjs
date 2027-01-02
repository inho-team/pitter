import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { audit, mirrorText, parseFrontmatter, skillErrors, tableSkills } from './lint-agent-skills.mjs'

const skill = (name, body = '') => `---
name: ${name}
description: Test skill for ${name}.
---

# ${name}

## When to use

- Testing.

## Verify

\`\`\`sh
node scripts/lint-agent-skills.mjs
\`\`\`
${body}`

const agents = (rows) => `# Rules\n\n## Skills\n\n| Task | Skill |\n| --- | --- |\n${rows}\n\n## Next\n`

function fixture(
  t,
  { rows = ['| Copy | [ui-copy](.agents/skills/ui-copy/SKILL.md) |'], skills = { 'ui-copy': skill('ui-copy') } } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'pitter-agent-skills-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (path, text) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  for (const [name, text] of Object.entries(skills)) put(`.agents/skills/${name}/SKILL.md`, text)
  put('AGENTS.md', agents(rows))
  return { root, put }
}

test('a skill needs matching frontmatter and the When to use and Verify sections', () => {
  assert.deepEqual(skillErrors('ui-copy', skill('ui-copy')), [])
  assert.match(skillErrors('ui-copy', skill('other')).join('\n'), /does not match folder/)
  assert.match(skillErrors('ui-copy', skill('ui-copy').replace(/^description:.*\n/m, '')).join('\n'), /no description/)
  assert.match(skillErrors('ui-copy', skill('ui-copy').replace('## When to use', '## Usage')).join('\n'), /When to use/)
  assert.match(skillErrors('ui-copy', skill('ui-copy').replace('## Verify', '## Checks')).join('\n'), /Verify/)
  assert.match(skillErrors('ui-copy', '# no frontmatter').join('\n'), /frontmatter/)
})

test('the generated mirror keeps the frontmatter first and adds one header line', () => {
  const mirror = mirrorText('ui-copy', skill('ui-copy'))
  assert.equal(mirror.split('\n')[0], '---')
  assert.equal(parseFrontmatter(mirror).name, 'ui-copy')
  assert.match(mirror, /Generated mirror of \.agents\/skills\/ui-copy\/SKILL\.md/)
  assert.equal(mirror.replace(/^<!-- Generated mirror.*\n/m, ''), skill('ui-copy'))
})

test('the Skills table lists the canonical skill paths', () => {
  assert.deepEqual(tableSkills(agents('| Copy | [ui-copy](.agents/skills/ui-copy/SKILL.md) |')), ['ui-copy'])
})

test('a consistent tree passes and --write repairs missing or edited mirrors', (t) => {
  const { root, put } = fixture(t)
  assert.match(audit(root).errors.join('\n'), /missing mirror/)

  assert.deepEqual(audit(root, { write: true }).writes, ['.claude/skills/ui-copy/SKILL.md'])
  assert.deepEqual(audit(root).errors, [])

  put('.claude/skills/ui-copy/SKILL.md', skill('ui-copy'))
  assert.match(audit(root).errors.join('\n'), /differs from \.agents\/skills\/ui-copy\/SKILL\.md/)
  audit(root, { write: true })
  assert.deepEqual(audit(root).errors, [])
})

test('reports drifted tables, extra mirrors, product name collisions and broken references', (t) => {
  const { root, put } = fixture(t, {
    rows: ['| Copy | [ui-copy](.agents/skills/ui-copy/SKILL.md) |', '| Old | [old](.agents/skills/old/SKILL.md) |'],
    skills: { 'ui-copy': skill('ui-copy'), old: skill('old') },
  })
  assert.match(audit(root).errors.join('\n'), /missing mirror/)
  audit(root, { write: true })
  assert.deepEqual(audit(root).errors, [])
  put('.claude/skills/extra/SKILL.md', 'x')
  put('packages/cli/src/skills/pitter-paste.md', 'product skill')
  put('.agents/skills/pitter-paste/SKILL.md', skill('pitter-paste'))
  put('.agents/skills/pitter-other/SKILL.md', skill('pitter-other'))
  audit(root, { write: true })
  put(
    'AGENTS.md',
    agents([
      '| Copy | [ui-copy](.agents/skills/ui-copy/SKILL.md) |',
      '| Old | [old](.agents/skills/old/SKILL.md) |',
      '| Paste | [pitter-paste](.agents/skills/pitter-paste/SKILL.md) |',
      '| Other | [pitter-other](.agents/skills/pitter-other/SKILL.md) |',
    ]),
  )
  put('DESIGN.md', '[UI copy](.agents/skills/gone/SKILL.md)')
  const errors = audit(root).errors.join('\n')
  assert.match(errors, /pitter-paste: name collides with the product skill pitter-paste/)
  assert.match(errors, /pitter-other: repo skills may not use the pitter- prefix/)
  assert.match(errors, /\.claude\/skills\/extra: no canonical skill/)
  assert.match(errors, /DESIGN\.md: links \.agents\/skills\/gone\/SKILL\.md which does not exist/)

  put(
    'AGENTS.md',
    agents([
      '| Copy | [ui-copy](.agents/skills/ui-copy/SKILL.md) |',
      '| Gone | [gone](.agents/skills/gone/SKILL.md) |',
    ]),
  )
  assert.match(audit(root).errors.join('\n'), /Skills table does not link \.agents\/skills\/old\/SKILL\.md/)
  assert.match(audit(root).errors.join('\n'), /Skills table links \.agents\/skills\/gone\/SKILL\.md/)
})

test('the repository skills, mirrors and AGENTS.md table are in sync', () => {
  const root = join(import.meta.dirname, '..')
  assert.deepEqual(audit(root).errors, [])
  assert.deepEqual(tableSkills(readFileSync(join(root, 'AGENTS.md'), 'utf8')).sort(), [
    'dev-boundaries',
    'dev-rust-engines',
    'dev-security',
    'dev-verify-pr',
    'ui-copy',
  ])
})
