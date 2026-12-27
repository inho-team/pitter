import { expect, test } from 'vitest'
import { fileReference, splitReferences } from '../src/agent-files.js'
import { agentPermissionModes } from '../src/agent-permissions.js'
import { splitAnswer } from '../src/answer-parts.js'
import { isSupportedVersion } from '../src/version.js'

test('attachment paths, permissions and version checks need no vendor runtime', () => {
  const path = '/tmp/agent-session-attachments/a b.png'
  expect(splitReferences('hello\n' + fileReference(path))).toEqual({ text: 'hello', files: ['a b.png'] })
  expect(agentPermissionModes('codex', [])).toEqual([])
  expect(isSupportedVersion('1', 2, { appVersions: ['1'], runtimeProtocol: 3 })).toBe(false)
})

test('the caller supplies the visual syntax and limit', () => {
  const parts = splitAnswer('~~~\n!\n~~~\n!\n!', {
    parse: (line) => (line === '!' ? { file: 'x', title: null } : null),
    pending: () => false,
    limit: 1,
  })
  expect(parts).toEqual([
    { kind: 'text', text: '~~~\n!\n~~~\n' },
    { kind: 'visual', file: 'x' },
    { kind: 'visual', file: 'x', over: true },
  ])
})
