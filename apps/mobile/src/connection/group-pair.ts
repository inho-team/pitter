import { claim, unpair, type Credentials } from './api'
import type { PairTarget } from './pair-link'
import { deviceVault } from './device-vault'
export async function claimGroup(target: PairTarget, name: string, known: Credentials[]) {
  const pending = [target, ...(target.group ?? [])].filter((t) => !known.some((c) => c.origin === t.origin))
  if (!pending.length) throw Error('Already paired')
  const results = await Promise.allSettled(pending.map((t) => claim(fetch, t, name)))
  const added = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) {
    await rollback(added)
    throw failed.reason
  }
  return added
}
export async function rollback(added: Credentials[]) {
  await Promise.allSettled(added.map((c) => unpair(fetch, c)))
}

export async function pairNewPhone(target: PairTarget, name: string) {
  const added = await claimGroup(target, name, [])
  const c = added[0]!
  const others = added.slice(1)
  try {
    await deviceVault.save(others.length ? { ...c, alternates: others } : c)
  } catch (e) {
    await rollback(added)
    throw e
  }
  return { c, others }
}
