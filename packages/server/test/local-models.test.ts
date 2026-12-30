import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { claudeProvider } from '../src/agents/local-claude.js'
import { codexProvider } from '../src/agents/local-codex.js'
import { antigravityProvider } from '../src/agents/local-antigravity.js'

describe.skipIf(process.platform === 'win32')('local model catalogs', () => {
  let bin: string
  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), 'pitter-models-'))
    vi.stubEnv('PATH', bin)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(bin, { recursive: true, force: true })
  })
  function executable(name: string, source: string) {
    writeFileSync(join(bin, name), '#!' + process.execPath + '\n' + source, { mode: 0o700 })
  }

  test('reads all visible Codex models without opening a thread', async () => {
    executable(
      'codex',
      `
      const model = {model:'first',displayName:'First',hidden:false,isDefault:true,
        defaultReasoningEffort:'low',supportedReasoningEfforts:[{reasoningEffort:'low'}]}
      require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
        const {method,params,id}=JSON.parse(line)
        const reply=result=>console.log(JSON.stringify({id,result}))
        if (method==='initialize') reply({})
        else if (method==='initialized') return
        else if (method==='account/read') reply({account:{}})
        else if (method==='model/list' && params.includeHidden===false) {
          if (!params.cursor) reply({data:[model,{...model,hidden:true,model:'hidden'}],nextCursor:'next'})
          else if(params.cursor==='next') reply({data:[{...model,model:'second',isDefault:false}],nextCursor:null})
          else process.exit(1)
        } else process.exit(1)
      })
    `,
    )
    expect(await codexProvider().models?.()).toEqual([
      { id: 'first', label: 'First', isDefault: true, defaultEffort: 'low', efforts: [{ value: 'low', label: 'low' }] },
      expect.objectContaining({ id: 'second', isDefault: false }),
    ])
  })

  test('reads only the Claude initialization frame and limits choices to supported CLI arguments', async () => {
    executable(
      'claude',
      `
      const args=process.argv.slice(2)
      if(args[0]==='--version') console.log('2.1.358 (Claude Code)')
      else if(args[0]==='auth') console.log('{"loggedIn":true}')
      else {
        if(!args.includes('--no-session-persistence')||args.includes('--session-id')||args.includes('--resume')) process.exit(1)
        const msg=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
        if(msg.type!=='control_request'||msg.request.subtype!=='initialize') process.exit(1)
        console.log(JSON.stringify({type:'control_response',response:{request_id:msg.request_id,subtype:'success',response:{
          current_permission_mode:'default',claude_code_version:'2.1.358',
          models:[{value:'default',displayName:'Default',supportsEffort:true,supportedEffortLevels:['low','unsupported']},
          {value:'small',displayName:'Small'}]
        }}}))
      }
    `,
    )
    expect(await claudeProvider().models?.()).toEqual([
      { id: 'default', label: 'Default', isDefault: true, efforts: [{ value: 'low', label: 'low' }] },
      { id: 'small', label: 'Small', isDefault: false, efforts: [] },
    ])
  })

  test('keeps Antigravity effort variants in the model id and rejects unqualified versions', async () => {
    executable(
      'agy',
      `
      if(process.argv[2]==='--version') console.log(require('node:fs').readFileSync(require('node:path').join(__dirname,'version'),'utf8'))
      else if(process.argv[2]==='models') console.log('example-high\\tExample (High)')
      else process.exit(1)
    `,
    )
    writeFileSync(join(bin, 'version'), '1.6.4')
    expect(await antigravityProvider().models?.()).toEqual([
      { id: 'example-high', label: 'Example (High)', isDefault: false, efforts: [] },
    ])
    writeFileSync(join(bin, 'version'), '1.6.3')
    expect(await antigravityProvider().models?.()).toEqual([])
  })

  test('returns empty menus when the executables are unavailable', async () => {
    for (const provider of [codexProvider(), claudeProvider(), antigravityProvider()]) {
      expect(await provider.models?.()).toEqual([])
    }
  })
})
