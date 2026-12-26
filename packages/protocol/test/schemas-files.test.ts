import { describe, expect, it } from 'vitest'
import {
  FilePath,
  WriteFileRequest,
  FormatFileRequest,
  CreateFileRequest,
  RenameFileRequest,
  DeleteFileRequest,
  SearchTextRequest,
} from '../src/index.js'

describe('files.ts', () => {
  const worktree = 'w'
  const path = 'src/main.ts'
  const file = { worktree, path }
  const format = { ...file, content: 'hello' }
  const write = { ...format, version: 'v1' }
  it('accepts paths relative to a worktree', () => {
    expect(FilePath.safeParse(path).success).toBe(true)
    expect(FilePath.safeParse('x'.repeat(4096)).success).toBe(true)
    expect(FilePath.safeParse('x'.repeat(4097)).success).toBe(false)
  })
  it.each(['/etc', 'C:\\temp', 'a/../b', '..', 'a\\..\\b', 'a//b', './a', '.Git/config', 'a\0b'])(
    'rejects %s',
    (input) => {
      expect(FilePath.safeParse(input).success).toBe(false)
    },
  )
  it('WriteFileRequest requires a version for optimistic writes', () => {
    expect(WriteFileRequest.safeParse(write).success).toBe(true)
    expect(WriteFileRequest.safeParse(format).success).toBe(false)
    expect(WriteFileRequest.safeParse({ ...write, version: '' }).success).toBe(false)
    expect(WriteFileRequest.safeParse({ ...write, recreate: false }).success).toBe(false)
  })
  it('FormatFileRequest excludes write options', () => {
    expect(FormatFileRequest.safeParse(format).success).toBe(true)
    expect(FormatFileRequest.safeParse(write).success).toBe(false)
  })
  it('CreateFileRequest requires a path and rejects extra keys', () => {
    expect(CreateFileRequest.safeParse(file).success).toBe(true)
    expect(CreateFileRequest.safeParse({ worktree }).success).toBe(false)
    expect(CreateFileRequest.safeParse({ ...file, overwrite: true }).success).toBe(false)
  })
  it('RenameFileRequest validates both sides', () => {
    expect(RenameFileRequest.safeParse({ worktree, from: path, to: 'a' }).success).toBe(true)
    expect(RenameFileRequest.safeParse({ worktree, from: path, to: '../a' }).success).toBe(false)
    expect(RenameFileRequest.safeParse({ worktree, from: '/a', to: path }).success).toBe(false)
  })
  it('DeleteFileRequest requires an explicit folder flag', () => {
    expect(DeleteFileRequest.safeParse({ ...file, folder: false }).success).toBe(true)
    expect(DeleteFileRequest.safeParse(file).success).toBe(false)
  })
  const search = { worktree, query: 'find', caseSensitive: false, wholeWord: false, regex: true }
  it('SearchTextRequest requires a bounded query', () => {
    expect(SearchTextRequest.safeParse(search).success).toBe(true)
    expect(SearchTextRequest.safeParse({ ...search, query: '' }).success).toBe(false)
    expect(SearchTextRequest.safeParse({ ...search, query: 'x'.repeat(1001) }).success).toBe(false)
  })
})
