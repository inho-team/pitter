import { isDeepStrictEqual } from 'node:util'
import type { JSONSchema } from 'zod/v4/core'

type Schema = JSONSchema.JSONSchema
export type Catalog = Record<string, Schema>

export function breakingChanges(released: Catalog, current: Catalog): string[] {
  return compareMap(released, current, '')
}

function compareMap(before: Record<string, Schema | boolean>, after: Record<string, Schema | boolean>, path: string) {
  return Object.entries(before).flatMap(([key, value]) =>
    compare(value, Object.hasOwn(after, key) ? after[key] : undefined, path + key),
  )
}

function compare(before: Schema | boolean | undefined, after: Schema | boolean | undefined, path: string): string[] {
  if (isDeepStrictEqual(before, after)) return []
  if (after === undefined) return [path + ' removed']
  if (typeof before !== 'object' || typeof after !== 'object') return [path + ' changed']
  const {
    properties,
    propertyNames,
    required,
    enum: values,
    oneOf,
    anyOf,
    items,
    additionalProperties,
    $defs,
    ...constraints
  } = before
  const {
    properties: props,
    propertyNames: names,
    required: needs,
    enum: options,
    oneOf: one,
    anyOf: any,
    items: elements,
    additionalProperties: extra,
    $defs: defs,
    ...next
  } = after
  // Unknown constraints fail closed. Local references stay symbolic; compare their definitions once.
  const errors = Object.keys({ ...constraints, ...next })
    .filter((key) => !isDeepStrictEqual(constraints[key], next[key]))
    .map((key) => path + ' changed ' + key)
  errors.push(...compareMap(properties ?? {}, props ?? {}, path + '.'))
  errors.push(...compareMap($defs ?? {}, defs ?? {}, path + '.$defs.'))
  for (const key of needs ?? []) {
    if (!required?.includes(key)) errors.push(path + '.' + key + ' became required')
  }
  errors.push(...compareEnum(values, options, path))
  if (Array.isArray(items) || Array.isArray(elements)) {
    if (!isDeepStrictEqual(items, elements)) errors.push(path + ' changed tuple')
  } else errors.push(...compare(items, elements, path + '[]'))
  errors.push(...compare(propertyNames, names, path + '.propertyNames'))
  errors.push(...compare(additionalProperties, extra, path + '.*'))
  errors.push(...compareUnion(oneOf, one, path + '.oneOf'), ...compareUnion(anyOf, any, path + '.anyOf'))
  return errors
}

function compareUnion(before: Schema[] | undefined, after: Schema[] | undefined, path: string): string[] {
  if (!before) return after ? [path + ' added restriction'] : []
  return before.flatMap((member, i) => {
    const location = path + '[' + i + ']'
    const candidates = (after ?? []).map((candidate) => compare(member, candidate, location))
    if (candidates.some((errors) => !errors.length)) return []
    const closest = candidates.sort((a, b) => a.length - b.length)[0]
    return [location + ' removed or changed' + (closest ? ': ' + closest.join(', ') : '')]
  })
}

function compareEnum(values: Schema['enum'], options: Schema['enum'], path: string): string[] {
  if (!values) return options ? [path + ' added enum restriction'] : []
  return values
    .filter((value) => !options?.includes(value))
    .map((value) => path + ' removed enum value ' + JSON.stringify(value))
}
