import { expect, test } from 'vitest'
import * as z from 'zod'
import { breakingChanges } from '../scripts/compatibility.js'

const fields = { id: z.string(), label: z.string().optional(), status: z.enum(['open', 'done']) }
const catalog = (schema: z.ZodType) => ({ Reply: z.toJSONSchema(schema, { io: 'input' }) })
const released = catalog(z.object(fields))

test.each([
  ['removed field', z.object(fields).omit({ label: true }), 'label'],
  ['changed type', z.object({ ...fields, id: z.number() }), 'id'],
  ['removed enum value', z.object({ ...fields, status: z.enum(['open']) }), 'status'],
  ['new required field', z.object({ ...fields, name: z.string() }), 'name'],
  ['optional to required', z.object(fields).required(), 'label'],
])('rejects %s', (_, schema, key) => {
  expect(breakingChanges(released, catalog(schema)).join('\n')).toContain('Reply.' + key)
})

test('compares union variants inside arrays independently of order', () => {
  const event = z.object({ type: z.literal('event'), ...fields })
  const other = z.object({ type: z.literal('other') })
  const list = (...members: z.ZodType[]) => catalog(z.array(z.union([other, ...members])))
  const old = list(event)
  expect(breakingChanges(old, list(event.omit({ label: true })))).toHaveLength(1)
  expect(breakingChanges(old, list())).toHaveLength(1)
  expect(breakingChanges(old, list(z.object({ type: z.literal('new') }), event))).toEqual([])
})

test('allows optional fields, enum expansion and new schemas, but detects missing schemas', () => {
  const next = catalog(z.object({ ...fields, extra: z.number().optional(), status: z.enum(['done', 'open', 'new']) }))
  expect(breakingChanges(released, { ...next, Another: {} })).toEqual([])
  expect(breakingChanges(released, {})).toHaveLength(1)
})

test('checks discriminated messages and nested record values', () => {
  const messages = (content: z.ZodType) =>
    catalog(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('send'), content: z.record(z.string(), content) }),
        z.object({ type: z.literal('stop') }),
      ]),
    )
  expect(breakingChanges(messages(z.string()), messages(z.number())).join()).toContain('content.*')
})

test('checks local recursive definitions without following cycles', () => {
  const menu = (type: 'string' | 'number') => ({
    Menu: {
      $ref: '#/$defs/node',
      $defs: { node: { properties: { name: { type }, child: { $ref: '#/$defs/node' } } } },
    },
  })
  expect(breakingChanges(menu('string'), menu('number')).join()).toContain('Menu.$defs.node.name')
})

test('allows new draft keys but rejects removing a key or tightening the key schema', () => {
  const layers = (key: z.ZodType<string>) => catalog(z.record(z.string(), z.partialRecord(key, z.string())))
  const before = layers(z.enum(['task_request', 'handoff']))
  const after = layers(z.enum(['task_request', 'handoff', 'brief_share']))
  expect(breakingChanges(before, after)).toEqual([])
  expect(breakingChanges(after, before).join()).toContain('removed enum value "brief_share"')
  expect(breakingChanges(layers(z.string()), layers(z.string().min(2))).join()).toContain('minLength')
})
