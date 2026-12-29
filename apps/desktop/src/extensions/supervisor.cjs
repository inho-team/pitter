const { spawn } = require('node:child_process')
const [, , cwd, program, ...args] = process.argv
require('../../native/windows/job.cjs').assignHostProcessToStrictKillOnCloseJob()
const child = spawn(program, args, { cwd: cwd || undefined, windowsHide: true, stdio: 'inherit' })
child.once('spawn', () => process.send({ type: 'ready' }))
child.once('exit', (code) => process.exit(code ?? 1))
process.once('disconnect', () => process.exit(1))
