import { expect, test } from 'vitest'
import { OrcaRpcError } from '../src/errors.js'
import { documentRefusal, reason, speechReason } from '../src/rpc-reasons.js'
const rpc = (code: string, detail: string) => new OrcaRpcError('files.read', code, detail)
test.each([
  ['doc_preview_path_unauthorized', 'denied'],
  ['file_too_large', 'too_large'],
  ['ENOENT', 'missing'],
  ['ENOTDIR', 'missing'],
  ['EISDIR', 'missing'],
])('uses %s before legacy text', (code, expected) => {
  expect(documentRefusal(rpc(code, 'different wording'))).toBe(expected)
  expect(documentRefusal(rpc('runtime_error', code))).toBe(expected)
})
test('unknown codes cannot masquerade as missing files', () => {
  expect(documentRefusal(rpc('unauthorized', 'ENOENT'))).toBeUndefined()
  expect(documentRefusal(rpc('runtime_error', 'Not a regular file'))).toBe('missing')
  expect(documentRefusal(rpc('runtime_error', 'changed while it was loading'))).toBe('changed')
  expect(documentRefusal(rpc('runtime_error', 'unknown'))).toBeUndefined()
  expect(documentRefusal(rpc('file_changed', 'ENOENT'))).toBe('changed')
})
test('recognizes legacy speech refusals but prefers typed reasons', () => {
  const codes = ['voice_dictation_disabled', 'dictation_model_busy']
  expect(speechReason(rpc('dictation_model_busy', 'voice_dictation_disabled'), codes)).toBe('dictation_model_busy')
  expect(speechReason(rpc('runtime_error', 'speech: voice_dictation_disabled'), codes)).toBe('voice_dictation_disabled')
  expect(speechReason(rpc('unrelated', 'dictation_model_busy'), codes)).toBeUndefined()
})
test('a changed Git operation has an explicit legacy marker', () => {
  const marker = 'ORCA_OPERATION_RUN_CHANGED'
  expect(reason(rpc('runtime_error', marker), [marker], /ORCA_OPERATION_RUN_CHANGED/)).toBe(true)
  expect(reason(rpc(marker, 'different wording'), [marker], /ORCA_OPERATION_RUN_CHANGED/)).toBe(true)
})
