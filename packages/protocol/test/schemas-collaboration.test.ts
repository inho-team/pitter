import { describe, expect, it } from 'vitest'
import {
  channelAccess,
  ChannelAction,
  NODE_KINDS,
  nodeGroup,
  unrunnable,
  WorkflowInput,
  DEFAULT_PERSONALITY,
  TeamPatch,
  MemberInput,
  MemberPatch,
} from '../src/index.js'

describe('channel.ts', () => {
  const ref = { hostId: 'h', worktreeId: 'w' }
  const memberId = 'member'
  const room = { name: 'Review', leadId: memberId, participants: [{ memberId, ref }] }
  const profile = { kind: 'profile', memberId, effort: 'high', limit: 1 }
  const post = { kind: 'post', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', roomId: 'room', text: 'hello' }
  const actions = [{ kind: 'choose', runId: 'run', workflowId: null }, { kind: 'room', room }, profile, post]
  it.each(actions)('accepts $kind without unrelated fields', (action) => {
    expect(ChannelAction.safeParse(action).data).toEqual(action)
    expect(ChannelAction.safeParse({ ...action, extra: true }).success).toBe(false)
  })
  it('does not widen stale access permissions when engines change', () => {
    expect(channelAccess('claude', 'accept-edits')).toBe('accept-edits')
    expect(channelAccess('codex', 'accept-edits')).toBe('ask')
    expect(channelAccess('codex', 'auto')).toBe('auto')
    expect(channelAccess('antigravity', 'auto')).toBe('ask')
    expect(channelAccess('antigravity', undefined)).toBeUndefined()
  })
  it('ChannelAction limits participants', () => {
    expect(
      ChannelAction.safeParse({
        kind: 'room',
        room: { ...room, participants: Array(32).fill({ memberId, ref: null }) },
      }).success,
    ).toBe(true)
    expect(ChannelAction.safeParse({ kind: 'room', room: { ...room, participants: [] } }).success).toBe(false)
    expect(
      ChannelAction.safeParse({
        kind: 'room',
        room: { ...room, participants: Array(33).fill({ memberId, ref: null }) },
      }).success,
    ).toBe(false)
  })
  it('ChannelAction restricts room names', () => {
    expect(ChannelAction.safeParse({ kind: 'room', room }).success).toBe(true)
    expect(ChannelAction.safeParse({ kind: 'room', room: { ...room, name: '@all' } }).success).toBe(false)
    expect(ChannelAction.safeParse({ kind: 'room', room: { ...room, name: '#general' } }).success).toBe(false)
  })
  it('ChannelAction limits concurrent work', () => {
    expect(ChannelAction.safeParse({ ...profile, limit: 16 }).success).toBe(true)
    expect(ChannelAction.safeParse({ ...profile, limit: 0 }).success).toBe(false)
    expect(ChannelAction.safeParse({ ...profile, limit: 17 }).success).toBe(false)
  })
  it('ChannelAction validates skill names', () => {
    expect(ChannelAction.safeParse({ ...profile, skills: ['review.diff'] }).success).toBe(true)
    expect(ChannelAction.safeParse({ ...profile, skills: ['../test'] }).success).toBe(false)
    expect(ChannelAction.safeParse({ ...profile, skills: Array(17).fill('test') }).success).toBe(false)
  })
  it('ChannelAction restricts channel access', () => {
    expect(ChannelAction.safeParse({ ...profile, access: 'ask' }).success).toBe(true)
    expect(ChannelAction.safeParse({ ...profile, access: 'full-access' }).success).toBe(false)
  })
  it('ChannelAction bounds post length', () => {
    expect(ChannelAction.safeParse({ ...post, text: 'a'.repeat(16000) }).success).toBe(true)
    expect(ChannelAction.safeParse({ ...post, text: 'a'.repeat(16001) }).success).toBe(false)
    expect(ChannelAction.safeParse({ ...post, text: ' ' }).success).toBe(false)
  })
  it('ChannelAction validates the workspace before choosing a workflow', () => {
    expect(ChannelAction.safeParse({ kind: 'choose', runId: 'r', workflowId: 'w', workspace: ref }).success).toBe(true)
    expect(
      ChannelAction.safeParse({ kind: 'choose', runId: 'r', workflowId: 'w', workspace: { hostId: 'h' } }).success,
    ).toBe(false)
  })
})
describe('team.ts', () => {
  const space = { hostId: 'h', worktreeId: 'w' }
  it('TeamPatch validates default workspace bindings', () => {
    expect(TeamPatch.safeParse({ defaultSpace: space }).success).toBe(true)
    expect(TeamPatch.safeParse({ defaultSpace: { hostId: 'h' } }).success).toBe(false)
    expect(TeamPatch.safeParse({ defaultSpace: { ...space, sessionId: 's' } }).success).toBe(false)
  })
  it('TeamPatch restricts assignment policies', () => {
    expect(TeamPatch.safeParse({ pickUp: 'assigned' }).success).toBe(true)
    expect(TeamPatch.safeParse({ pickUp: 'automatic' }).success).toBe(false)
  })
  it('TeamPatch bounds team size', () => {
    expect(TeamPatch.safeParse({ memberIds: Array(64).fill('m') }).success).toBe(true)
    expect(TeamPatch.safeParse({ memberIds: Array(65).fill('m') }).success).toBe(false)
  })
  const member = { name: 'Reviewer', engine: 'codex', personality: DEFAULT_PERSONALITY }
  it('MemberInput requires a complete personality on creation', () => {
    expect(MemberInput.safeParse(member).success).toBe(true)
    expect(MemberInput.safeParse({ ...member, personality: { workStyle: 10 } }).success).toBe(false)
  })
  it('MemberPatch permits partial personalities with bounded traits', () => {
    expect(MemberPatch.safeParse({ personality: { traits: Array(12).fill('calm') } }).success).toBe(true)
    expect(MemberPatch.safeParse({ personality: { traits: Array(13).fill('calm') } }).success).toBe(false)
    expect(MemberPatch.safeParse({ personality: { traits: [' '] } }).success).toBe(false)
  })
  it('MemberPatch limits custom instructions', () => {
    expect(MemberPatch.safeParse({ instructions: 'a'.repeat(8000) }).success).toBe(true)
    expect(MemberPatch.safeParse({ instructions: 'a'.repeat(8001) }).success).toBe(false)
  })
})
describe('workflow.ts', () => {
  const node = { id: 'n', kind: 'trigger.manual', title: 'Start', sub: '', x: 0, y: 0, config: {} }
  const graph = { name: 'Review', nodes: [node], edges: [] }
  it.each(NODE_KINDS)('parses $kind and reports whether it can run', ({ kind, group, runnable }) => {
    const input = { ...node, kind }
    const workflow = WorkflowInput.parse({ ...graph, nodes: [input] })
    expect(nodeGroup(kind)).toBe(group)
    expect(unrunnable(workflow)).toEqual(runnable ? [] : [input])
  })
  it('limits graph size independently of node identity checks', () => {
    const nodes = Array.from({ length: 60 }, (_, i) => ({ ...node, id: String(i) }))
    expect(WorkflowInput.safeParse({ ...graph, nodes }).success).toBe(true)
    expect(WorkflowInput.safeParse({ ...graph, nodes: [...nodes, node] }).success).toBe(false)
  })
  it('reports a missing endpoint on the edges field', () => {
    const result = WorkflowInput.safeParse({ ...graph, edges: [{ id: 'e', from: 'n', to: 'missing' }] })
    expect(result.error?.issues[0]?.path).toEqual(['edges'])
  })
  it('WorkflowInput bounds chat rules', () => {
    expect(WorkflowInput.safeParse({ ...graph, chatRule: 'x'.repeat(800) }).success).toBe(true)
    expect(WorkflowInput.safeParse({ ...graph, chatRule: 'x'.repeat(801) }).success).toBe(false)
  })
  it('WorkflowInput requires finite coordinates', () => {
    expect(WorkflowInput.safeParse(graph).success).toBe(true)
    expect(WorkflowInput.safeParse({ ...graph, nodes: [{ ...node, x: Infinity }] }).success).toBe(false)
  })
})
