import { describe, expect, it } from 'vitest'
import {
  RemotePath,
  RemoteEntry,
  FolderListing,
  FileFailure,
  RemoteTextSave,
  RemoteTextSaved,
  RemoteFolderCreate,
  RemoteRename,
  RemoteChmod,
  RemoveCount,
  RemoteRemoveCheck,
  RemoteRemove,
  TransferCheck,
  TransferCreate,
  TransferPlan,
  Transfer,
  TransferState,
  TransferAction,
} from '../src/index.js'

const path = '/home/file'
const entry = { name: 'file', kind: 'file', size: 1, modifiedAt: 0 }
const hash = 'a'.repeat(64)
const file = { path, text: 'test', hash, modifiedAt: 1 }
describe('remote-files.ts file operations', () => {
  it('RemotePath requires an absolute server path without NUL', () => {
    expect(RemotePath.safeParse(path).success).toBe(true)
    expect(RemotePath.safeParse('../file').success).toBe(false)
    expect(RemotePath.safeParse('..').success).toBe(false)
    expect(RemotePath.safeParse('/a\0b').success).toBe(false)
    expect(RemotePath.safeParse('/' + 'x'.repeat(4096)).success).toBe(false)
  })
  it('RemoteEntry validates metadata', () => {
    expect(RemoteEntry.safeParse(entry).success).toBe(true)
    expect(RemoteEntry.safeParse({ ...entry, kind: 'socket' }).success).toBe(false)
    expect(RemoteEntry.safeParse({ ...entry, size: -1 }).success).toBe(false)
  })
  it('FolderListing validates nested entries', () => {
    expect(FolderListing.safeParse({ path: '/home', entries: [entry] }).success).toBe(true)
    expect(FolderListing.safeParse({ path: '/home', entries: [{ ...entry, name: '' }] }).success).toBe(false)
  })
  it('FileFailure accepts known reasons', () => {
    expect(FileFailure.safeParse('source_changed').success).toBe(true)
    expect(FileFailure.safeParse('unknown').success).toBe(false)
  })
  const save = { path, text: 'hello', base: hash }
  it('RemoteTextSave requires a lowercase base hash', () => {
    expect(RemoteTextSave.safeParse(save).success).toBe(true)
    expect(RemoteTextSave.safeParse({ ...save, base: hash.toUpperCase() }).success).toBe(false)
    expect(RemoteTextSave.safeParse({ ...save, base: hash.slice(1) }).success).toBe(false)
  })
  it('RemoteTextSave bounds the payload', () => {
    expect(RemoteTextSave.safeParse({ ...save, text: 'x'.repeat(2097152) }).success).toBe(true)
    expect(RemoteTextSave.safeParse({ ...save, text: 'x'.repeat(2097153) }).success).toBe(false)
  })
  it('RemoteTextSaved includes the file on success', () => {
    expect(RemoteTextSaved.safeParse({ state: 'saved', file }).success).toBe(true)
    expect(RemoteTextSaved.safeParse({ state: 'saved' }).success).toBe(false)
  })
  it('RemoteTextSaved carries current text on conflict', () => {
    expect(RemoteTextSaved.safeParse({ state: 'changed', current: file }).success).toBe(true)
    expect(RemoteTextSaved.safeParse({ state: 'changed', file }).success).toBe(false)
  })
  it('RemoteTextSaved requests confirmation without a payload', () => {
    expect(RemoteTextSaved.safeParse({ state: 'confirm_in_place' }).success).toBe(true)
    expect(RemoteTextSaved.safeParse({ state: 'confirm_in_place', file }).success).toBe(false)
  })
  it('RemoteFolderCreate requires an absolute path', () => {
    expect(RemoteFolderCreate.safeParse({ path }).success).toBe(true)
    expect(RemoteFolderCreate.safeParse({ path: 'dir' }).success).toBe(false)
  })
  it('RemoteRename requires an absolute target', () => {
    expect(RemoteRename.safeParse({ from: path, to: '/new' }).success).toBe(true)
    expect(RemoteRename.safeParse({ from: path, to: 'new' }).success).toBe(false)
  })
  it('RemoteChmod validates permission bits', () => {
    expect(RemoteChmod.safeParse({ path, mode: 0o7777 }).success).toBe(true)
    expect(RemoteChmod.safeParse({ path, mode: 0o10000 }).success).toBe(false)
    expect(RemoteChmod.safeParse({ path, mode: -1 }).success).toBe(false)
    expect(RemoteChmod.safeParse({ path, mode: 1.5 }).success).toBe(false)
  })
  const count = { files: 1, folders: 0, links: 0, bytes: 12, more: false }
  it('RemoveCount requires nonnegative counts', () => {
    expect(RemoveCount.safeParse(count).success).toBe(true)
    expect(RemoveCount.safeParse({ ...count, links: -1 }).success).toBe(false)
  })
  it('RemoteRemoveCheck limits batches to 1000', () => {
    expect(RemoteRemoveCheck.safeParse({ paths: Array(1000).fill(path) }).success).toBe(true)
    expect(RemoteRemoveCheck.safeParse({ paths: [] }).success).toBe(false)
    expect(RemoteRemoveCheck.safeParse({ paths: Array(1001).fill(path) }).success).toBe(false)
  })
  it('RemoteRemove bounds confirmation text', () => {
    expect(RemoteRemove.safeParse({ paths: [path], confirm: 'x'.repeat(1024) }).success).toBe(true)
    expect(RemoteRemove.safeParse({ paths: [path], confirm: 'x'.repeat(1025) }).success).toBe(false)
    expect(RemoteRemove.safeParse({ paths: Array(5001).fill(path) }).success).toBe(false)
  })
})
describe('remote-files.ts transfers', () => {
  const check = { connectionId: 'c', direction: 'down', from: [path], to: '/downloads' }
  it('TransferCheck requires at least one source', () => {
    expect(TransferCheck.safeParse(check).success).toBe(true)
    expect(TransferCheck.safeParse({ ...check, from: [] }).success).toBe(false)
    expect(TransferCheck.safeParse({ ...check, from: Array(1001).fill(path) }).success).toBe(false)
  })
  it('TransferCreate validates per-file overrides', () => {
    expect(TransferCreate.safeParse({ ...check, onConflict: 'skip', each: { [path]: 'rename' } }).success).toBe(true)
    expect(TransferCreate.safeParse({ ...check, each: { [path]: 'replace' } }).success).toBe(false)
  })
  const plan = { files: 1, folders: 0, bytes: 10, skipped: 0, conflicts: 1, names: [{ path, blocked: true }] }
  it('TransferPlan includes conflict details', () => {
    expect(TransferPlan.safeParse(plan).success).toBe(true)
    expect(TransferPlan.safeParse({ ...plan, names: [{ path }] }).success).toBe(false)
  })
  const transfer = {
    id: 'x',
    connectionId: 'c',
    direction: 'down',
    name: 'file',
    items: 1,
    to: '/downloads',
    state: 'running',
    files: { done: 0, total: 1 },
    bytes: { done: 1, total: 10 },
    skipped: 0,
    createdAt: 0,
  }
  it('Transfer requires nonnegative progress', () => {
    expect(Transfer.safeParse(transfer).success).toBe(true)
    expect(Transfer.safeParse({ ...transfer, items: 0 }).success).toBe(false)
    expect(Transfer.safeParse({ ...transfer, bytes: { done: -1, total: 10 } }).success).toBe(false)
  })
  it('TransferState accepts paused transfers', () => {
    expect(TransferState.safeParse('paused').success).toBe(true)
    expect(TransferState.safeParse('deleted').success).toBe(false)
  })
  it('TransferAction only allows supported controls', () => {
    expect(TransferAction.safeParse({ action: 'resume' }).success).toBe(true)
    expect(TransferAction.safeParse({ action: 'delete' }).success).toBe(false)
  })
})
