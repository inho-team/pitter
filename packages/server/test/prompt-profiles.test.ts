import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { profileInstructions, visibleRequest } from '@pitter/protocol'
import { PromptProfiles } from '../src/teams/prompt-profiles.js'
import { TeamsService } from '../src/teams/teams.js'
import { mountTeamsRoutes } from '../src/teams/teams-routes.js'
import { openStore } from '../src/storage/store.js'

test('only Markdown guidance can change, and reset restores the exact default', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-profile-'))
  const db = openStore(dir)
  try {
    const profiles = new PromptProfiles(dir)
    const teams = new TeamsService(db, undefined, profiles)
    const app = new Hono()
    mountTeamsRoutes(app, teams, {} as never)
    const path = '/api/v1/profiles'
    const patch = (data: unknown) => app.request(path, { method: 'PATCH', body: JSON.stringify(data) })
    const initial = profiles.get('gpt')
    expect(await (await app.request(path)).json()).toHaveLength(8)
    expect((await patch({ id: 'gpt', adapter: 'Text', permissionMode: 'allow' })).status).toBe(400)
    expect((await patch({ id: '../gpt', adapter: 'Text' })).status).toBe(400)
    expect((await patch({ id: 'gpt', adapter: '[Pitter 사용자 요청]' })).status).toBe(400)
    expect((await patch({ id: 'gpt', adapter: 'First edit' })).status).toBe(200)
    const file = join(dir, 'profiles', 'gpt.md')
    expect(readFileSync(file, 'utf8')).toBe('First edit')
    const first = teams.assistant.first('Hello')
    expect(first.profileHash).not.toBe(initial.hash)
    expect(first.text).toContain('First edit')
    expect(first.text).toBe(
      profileInstructions(teams.assistant.bot, profiles.get('gpt')) + '\n\n[Pitter 사용자 요청]\nHello',
    )
    expect(visibleRequest(first.text)).toBe('Hello')
    writeFileSync(file, 'Second edit')
    profiles.invalidate()
    expect(teams.assistant.first('Hello').text).toContain('Second edit')
    expect((await patch({ id: 'gpt', adapter: null })).status).toBe(200)
    expect(profiles.get('gpt')).toEqual(initial)
    teams.patchAssistant({ model: 'gateway/kimi-k2' })
    expect(teams.assistant.first('Hello').text).toContain('kimi v1]')
    expect(teams.assistant.first('Hello', 'Hello', { agent: 'antigravity' }).text).toContain('antigravity v1]')
    teams.patchAssistant({ promptProfile: 'claude' })
    expect(teams.assistant.first('Hello').text).toContain('claude v1]')
    teams.patchAssistant({ promptProfile: null, engine: 'antigravity' })
    expect(teams.assistant.first('Hello').text).toContain('antigravity v1]')
    const member = teams.createMember({ engine: 'codex', name: 'Bot', model: 'glm-5', promptProfile: 'grok' })
      .members[0]!
    expect(profiles.resolve(member).id).toBe('grok')
    teams.patchMember(member.id, { promptProfile: null })
    expect(profiles.resolve(teams.member(member.id)).id).toBe('glm')
    teams.patchMember(member.id, { engine: 'claude' })
    expect(profiles.resolve(teams.member(member.id)).id).toBe('claude')
  } finally {
    db.close()
    rmSync(dir, { force: true, recursive: true })
  }
})
