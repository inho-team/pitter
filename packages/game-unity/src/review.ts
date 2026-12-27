// Browser-safe entry point. Never import the Node adapter or bridge client here.
import { GameSceneNode } from '@pitter/protocol'
import * as z from 'zod'
export { readTests } from './test-report.js'

const nodes = GameSceneNode.array().max(10000)
const snapshot = z.object({ scene: z.string().max(512).optional(), playing: z.boolean().optional(), nodes })

export function readScene(json: string) {
  const input: unknown = JSON.parse(json)
  const { scene, playing, nodes } = snapshot.parse(Array.isArray(input) ? { nodes: input } : input)
  const ids = new Set<number>()
  const children = new Map<number, GameSceneNode[]>()
  for (const node of nodes) {
    if (!node.id || ids.has(node.id)) throw new Error('Invalid scene object ID.')
    ids.add(node.id)
    const siblings = children.get(node.parent) ?? []
    siblings.push(node)
    children.set(node.parent, siblings)
  }
  // An iterative walk also handles deeply nested or malformed exported scenes.
  const rows: (GameSceneNode & { depth: number })[] = []
  const stack = (children.get(0) ?? []).map((node) => ({ ...node, depth: 0 })).reverse()
  while (stack.length) {
    const next = stack.pop()
    if (!next) break
    rows.push(next)
    for (const node of (children.get(next.id) ?? []).reverse()) stack.push({ ...node, depth: next.depth + 1 })
  }
  if (rows.length !== nodes.length) throw new Error('Unreachable scene object.')
  return { scene, playing, rows }
}
