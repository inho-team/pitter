export function runtimeEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, PITTER_RUNTIME: '1' }
  delete env.PITTER_SCOPE
  return env
}

// When "serve" is started directly from another terminal, changing process.env
// alone cannot replace the initial environment visible to the operating system.
export function enterRuntime() {
  if (process.platform === 'win32' || !process.env.PITTER_SCOPE || process.send) return
  if (!process.execve) throw new Error('Start the daemon outside this terminal or update Node.js.')
  process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], runtimeEnv())
}
