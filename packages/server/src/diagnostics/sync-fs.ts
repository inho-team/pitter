import * as fs from 'node:fs'
import { enterSyncCall, exitSyncCall, type FsSyncLabel } from './sync-calls.js'

function wrap<F extends (...args: never[]) => unknown>(label: FsSyncLabel, resolve: () => F): F {
  return ((...args: never[]) => {
    const startedAt = enterSyncCall()
    try {
      return resolve()(...args)
    } finally {
      exitSyncCall(startedAt, 'fs', label)
    }
  }) as F
}

export const accessSync = wrap('accessSync', () => fs.accessSync)
export const chmodSync = wrap('chmodSync', () => fs.chmodSync)
export const closeSync = wrap('closeSync', () => fs.closeSync)
export const copyFileSync = wrap('copyFileSync', () => fs.copyFileSync)
export const existsSync = wrap('existsSync', () => fs.existsSync)
export const fchmodSync = wrap('fchmodSync', () => fs.fchmodSync)
export const fstatSync = wrap('fstatSync', () => fs.fstatSync)
export const fsyncSync = wrap('fsyncSync', () => fs.fsyncSync)
export const linkSync = wrap('linkSync', () => fs.linkSync)
export const lstatSync = wrap('lstatSync', () => fs.lstatSync)
export const mkdirSync = wrap('mkdirSync', () => fs.mkdirSync)
export const mkdtempSync = wrap('mkdtempSync', () => fs.mkdtempSync)
export const openSync = wrap('openSync', () => fs.openSync)
export const readFileSync = wrap('readFileSync', () => fs.readFileSync)
export const readSync = wrap('readSync', () => fs.readSync)
export const readdirSync = wrap('readdirSync', () => fs.readdirSync)
export const readlinkSync = wrap('readlinkSync', () => fs.readlinkSync)
export const realpathSync = Object.assign(
  wrap('realpathSync', () => fs.realpathSync),
  {
    native: wrap('realpathSync.native', () => fs.realpathSync.native),
  },
)
export const renameSync = wrap('renameSync', () => fs.renameSync)
export const rmSync = wrap('rmSync', () => fs.rmSync)
export const statSync = wrap('statSync', () => fs.statSync)
export const symlinkSync = wrap('symlinkSync', () => fs.symlinkSync)
export const unlinkSync = wrap('unlinkSync', () => fs.unlinkSync)
export const writeFileSync = wrap('writeFileSync', () => fs.writeFileSync)
