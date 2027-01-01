import { existsSync } from '../diagnostics/sync-fs.js'
import { dirname, join, delimiter } from 'node:path'

export function videoPath(engine?: string) {
  const path = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  if (process.platform === 'win32') return engine ? [dirname(engine), join(dirname(engine), '../node'), ...path] : path
  return [...['/opt/homebrew/bin', '/usr/local/bin'].filter((d) => !path.includes(d)), ...path]
}

export function findTool(dirs: string[], name: string, platform = process.platform) {
  const exe = platform === 'win32' ? name + '.exe' : name
  return dirs
    .flatMap((d) =>
      name === 'sculta' && platform === 'win32'
        ? [join(d, exe), join(d, 'node_modules/sculta-3d/bin/sculta.mjs')]
        : [join(d, exe)],
    )
    .find((p) => existsSync(p))
}
