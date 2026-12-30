import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { claudeProvider } from '../src/agents/local-claude.js'
import { codexProvider } from '../src/agents/local-codex.js'

test.skipIf(process.platform === 'win32')(
  'both CLI probes and model catalogs use the chosen home without changing the parent',
  async () => {
    const bin = realpathSync.native(mkdtempSync(join(tmpdir(), 'fake-cli-')))
    onTestFinished(() => {
      vi.unstubAllEnvs()
      rmSync(bin, { recursive: true, force: true })
    })
    vi.stubEnv('PATH', bin)
    vi.stubEnv('CLAUDE_CONFIG_DIR', 'default-claude')
    vi.stubEnv('CODEX_HOME', 'default-codex')
    vi.stubEnv('OPENAI_API_KEY', 'fixture')
    vi.stubEnv('ANTHROPIC_API_KEY', 'fixture')
    const executable = (name: string, script: string) =>
      writeFileSync(join(bin, name), '#!' + process.execPath + '\n' + script, { mode: 0o700 })
    executable(
      'codex',
      `
 if(process.env.CODEX_HOME!==__dirname||process.env.OPENAI_API_KEY)process.exit(2)
 require('readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method}=JSON.parse(line)
 const reply=result=>console.log(JSON.stringify({id,result}))
 if(method==='initialize')reply({})
 else if(method==='initialized')return
 else if(method==='account/read')reply({account:{}})
 else if(method==='account/rateLimits/read')reply({rateLimits:{primary:{usedPercent:21,windowDurationMins:300,resetsAt:1800000000}}})
 else if(method==='model/list')reply({data:[{model:'fixture',displayName:'Fixture',isDefault:true,hidden:false,defaultReasoningEffort:'low',supportedReasoningEfforts:[{reasoningEffort:'low'}]}],nextCursor:null})
 else process.exit(3)
 })
 `,
    )
    executable(
      'claude',
      `
 if(process.env.CLAUDE_CONFIG_DIR!==__dirname||process.env.ANTHROPIC_API_KEY)process.exit(2)
 const op=process.argv[2]
 if(op==='--version')console.log('2.1.358 (Claude Code)')
 else if(op==='auth')console.log('{"loggedIn":true}')
 else{
 const init=JSON.parse(require('fs').readFileSync(0,'utf8'))
 console.log(JSON.stringify({type:'control_response',response:{request_id:init.request_id,subtype:'success',response:{current_permission_mode:'default',claude_code_version:'2.1.358',models:[{value:'fixture',displayName:'Fixture'}]}}}))
 }
 `,
    )
    for (const engine of ['codex', 'claude'] as const) {
      const provider = engine === 'codex' ? codexProvider() : claudeProvider()
      const profile = () => ({ engine, path: bin })
      expect(await provider.available(profile)).toBe(true)
      if (engine === 'codex') expect(await provider.readQuota?.(profile)).toMatchObject([{ usedPercent: 21 }])
      expect(await provider.models?.(profile)).toMatchObject([{ id: 'fixture' }])
    }
    expect(process.env.CODEX_HOME).toBe('default-codex')
    expect(process.env.CLAUDE_CONFIG_DIR).toBe('default-claude')
  },
)
