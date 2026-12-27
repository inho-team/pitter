import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, isAbsolute } from 'node:path'
import { BuildTarget, type GameEngineStatus } from '@pitter/protocol'
const modules: Record<BuildTarget, string> = {
  StandaloneWindows64: 'WindowsStandaloneSupport',
  StandaloneOSXUniversal: 'MacStandaloneSupport',
  Android: 'AndroidPlayer',
  iOS: 'iOSSupport',
  WebGL: 'WebGLSupport',
}
export type Editor = { path: string; version: string }
function hub(version: string) {
  const dir = process.env.APPDATA || join(homedir(), 'Library/Application Support')
  const paths: string[] = []
  try {
    const file = join(dir, 'UnityHub/editors-v2.json')
    if (statSync(file).size > 2097152) return paths
    JSON.parse(readFileSync(file, 'utf8'), (_, value) => {
      if (value?.version === version && typeof value.location === 'string') paths.push(value.location)
      return value
    })
  } catch {
    /* Hub is optional. */
  }
  return paths
}
function executable(path: string) {
  try {
    accessSync(path, constants.X_OK)
    return isAbsolute(path) && statSync(path).isFile()
  } catch {
    return false
  }
}
export function locate(version: string, configured?: Editor): GameEngineStatus {
  const win = process.platform === 'win32'
  const standard = win
    ? join(process.env.ProgramFiles || 'C:/Program Files', 'Unity/Hub/Editor', version, 'Editor/Unity.exe')
    : join('/Applications/Unity/Hub/Editor', version, 'Unity.app/Contents/MacOS/Unity')
  const env = process.env.PITTER_UNITY_PATH
  const paths = configured
    ? [configured.version === version ? configured.path : '']
    : [...hub(version), standard, env?.split(/[\\/]/).includes(version) ? env : '']
  const editorPath = paths.map((p) => (p.endsWith('.app') ? join(p, 'Contents/MacOS/Unity') : p)).find(executable)
  if (!editorPath)
    return {
      found: false,
      bridgeConnected: false,
      availableTargets: [],
      detail: 'Install Unity ' + version + ' in Unity Hub.',
    }
  const folder = join(dirname(editorPath), win ? 'Data' : '..', 'PlaybackEngines')
  const availableTargets = BuildTarget.options.filter((t) =>
    statSync(join(folder, modules[t]), { throwIfNoEntry: false })?.isDirectory(),
  )
  return { found: true, editorPath, editorVersion: version, bridgeConnected: false, availableTargets }
}

export const cliTarget: Record<BuildTarget, string> = {
  StandaloneWindows64: 'win64',
  StandaloneOSXUniversal: 'osxuniversal',
  Android: 'android',
  iOS: 'ios',
  WebGL: 'webgl',
}
