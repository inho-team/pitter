import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { CreateWorktree, EditHooks, HookFields, HookState, SetupPreview, SetupQuery } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { sha256 } from './git-contents.js'

export class LocalHooks {
  constructor(
    private store: Pick<Store, 'getSetting' | 'setSetting'>,
    private registered: (id: string) => boolean,
  ) {}
  read(id: string): HookState {
    if (!this.registered(id)) throw new Error('Choose a project.')
    const fields = this.store.getSetting<HookFields>('localHooks.' + id, {
      setup: '',
      archive: '',
      commandSourcePolicy: 'local-only',
      setupRunPolicy: 'ask',
    })
    return { fields, revision: sha256(JSON.stringify([id, fields])) }
  }
  save({ id, revision, fields }: EditHooks) {
    if (
      this.read(id).revision !== revision ||
      fields.commandSourcePolicy !== 'local-only' ||
      fields.setupRunPolicy === 'run-by-default'
    )
      throw new Error('Review the local setup commands again.')
    this.store.setSetting('localHooks.' + id, fields)
    return this.read(id)
  }
  preview({ id, baseBranch }: SetupQuery): SetupPreview {
    const { fields, revision } = this.read(id)
    return {
      command: fields.setup,
      approvedSetupHash: 'local-only',
      revision: sha256(JSON.stringify([revision, baseBranch])),
    }
  }
  approved(input: CreateWorktree) {
    const choice = input.setup
    if (!choice || choice === 'skip' || input.replay) return
    const read = () => this.preview({ id: input.repoId, baseBranch: input.baseBranch })
    const { command, revision } = read()
    if (!command.trim() || choice.revision !== revision || choice.approvedSetupHash !== 'local-only')
      throw new Error('Review the local setup commands again.')
    return async (cwd: string) => {
      if (read().revision !== revision) throw new Error('Review the local setup commands again.')
      const windows = process.platform === 'win32'
      await promisify(execFile)(
        windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') : '/bin/sh',
        windows ? ['/d', '/s', '/c', command] : ['-c', command],
        { cwd, timeout: 120000, windowsHide: true },
      ).catch(() => {
        throw new Error('The branch was created. Check the setup commands before running them again.')
      })
    }
  }
}
