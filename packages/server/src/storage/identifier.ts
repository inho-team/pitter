/**
 * A table or column name for SQL text. Names cannot be bound like values, so only a name from the list passes.
 * `${identifier(...)}` is the one interpolation scripts/lint-source-counts.mjs does not count.
 */
export function identifier<const T extends string>(name: string, allowed: readonly T[], what = 'SQL name'): T {
  const found = allowed.find((x) => x === name)
  if (found === undefined) throw new Error(`Unsupported ${what}`)
  return found
}
