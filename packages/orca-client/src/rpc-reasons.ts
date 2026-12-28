import type { OrcaRpcError } from './errors.js'

// orca message match: the pinned dispatcher maps untyped exceptions to runtime_error.
// Only that legacy envelope can supply a reason through its text.
export function reason(e: OrcaRpcError, codes: readonly string[], legacy: RegExp) {
  return codes.includes(e.code) || (e.code === 'runtime_error' && legacy.test(e.detail))
}

export function documentRefusal(e: OrcaRpcError) {
  if (e.code === 'method_not_found') return 'update'
  if (reason(e, ['doc_preview_path_unauthorized'], /doc_preview_path_unauthorized/)) return 'denied'
  if (reason(e, ['file_too_large'], /file_too_large/)) return 'too_large'
  if (reason(e, ['ENOENT', 'ENOTDIR', 'EISDIR'], /ENOENT|ENOTDIR|EISDIR|Not a regular file/)) return 'missing'
  if (reason(e, ['file_changed'], /changed while it was loading/)) return 'changed'
  return undefined
}

export function speechReason(e: OrcaRpcError, reasons: readonly string[]) {
  if (reasons.includes(e.code)) return e.code
  if (e.code === 'runtime_error') return reasons.find((r) => e.detail.includes(r))
  return undefined
}
