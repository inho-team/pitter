import { realpathSync, statSync, readFileSync } from 'node:fs'
import { UnityAction, type UnityStudioResult } from '@pitter/protocol'
import { UnityAdapter, type UnitySettings } from './adapter.js'
import { locate } from './editor-locator.js'
import { present } from './bridge-client.js'

type Ports = {
  choose(): Promise<string | undefined>
  approve(path: string, action: UnityAction, editor?: string): Promise<boolean>
}
export function unityStudio(ports: Ports, editor?: UnitySettings['editor']) {
  let selected: string | undefined
  let busy = false
  return async (input: unknown): Promise<UnityStudioResult | null> => {
    const action = UnityAction.parse(input)
    if (busy) throw new Error('Unity is busy.')
    busy = true
    try {
      const path = action === 'choose' ? await ports.choose() : selected
      if (!path) return null
      const project = realpathSync(path)
      if (action !== 'choose' && project !== selected) throw new Error('Select the project again.')
      const adapter = new UnityAdapter({ workspace: project, editor })
      const info = await adapter.detectProject(project)
      const base = { project, version: info.editorVersion }
      if (action === 'choose') {
        selected = project
        return base
      }
      const batch = action === 'EditMode' || action === 'PlayMode'
      const binary = batch ? batchEditor(project, info.editorVersion, editor) : undefined
      if (!(await ports.approve(project, action, binary))) return null
      if (realpathSync(path) !== project) throw new Error('Project changed.')
      if (batch && binary) {
        if (present(project)) throw new Error('Close the Unity editor before running batch tests.')
        const runner = new UnityAdapter({ workspace: project, editor: { path: binary, version: info.editorVersion } })
        return { ...base, tests: await runner.runTests(project, action) }
      }
      return live(adapter, action, base)
    } finally {
      busy = false
    }
  }
}

async function live(
  adapter: UnityAdapter,
  action: UnityAction,
  base: { project: string; version: string },
): Promise<UnityStudioResult> {
  const { project } = base
  switch (action) {
    case 'status': {
      const status = await adapter.status(project)
      return { ...base, connected: status.bridgeConnected, detail: status.detail }
    }
    case 'enter':
    case 'exit':
      return { ...base, playing: await adapter.setPlayMode(project, action) }
    case 'hierarchy':
      return { ...base, nodes: await adapter.readHierarchy(project) }
    case 'console':
      return { ...base, logs: await adapter.console(project) }
    case 'shot': {
      const shot = await adapter.captureScreenshot(project)
      return { ...base, image: studioImage(shot.path) }
    }
    default:
      throw new Error('Unsupported Unity operation.')
  }
}

export function batchEditor(project: string, version: string, editor?: UnitySettings['editor']) {
  if (present(project)) throw new Error('Close the Unity editor before running a batch operation.')
  const binary = locate(version, editor).editorPath
  if (!binary) throw new Error('Install Unity ' + version + ' in Unity Hub.')
  return binary
}

export function studioImage(path: string) {
  if (statSync(path).size > 32 * 1024 * 1024) throw new Error('The capture exceeds 32 MiB.')
  return 'data:image/png;base64,' + readFileSync(path).toString('base64')
}
