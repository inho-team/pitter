import { describe, expect, it } from 'vitest'
import {
  NoteInput,
  NotePatch,
  SendToAgent,
  ReviewChecksRequest,
  GitHubRepo,
  CreateReview,
  ReviewCheckRequest,
} from '../src/index.js'

const worktree = 'w'
describe('review.ts', () => {
  const note = {
    hostId: 'h',
    worktreeId: worktree,
    path: 'a',
    side: 'new',
    startLine: 1,
    endLine: 1,
    excerpt: 'line',
    text: 'review',
  }
  it('NoteInput requires ordered positive line numbers', () => {
    expect(NoteInput.safeParse(note).success).toBe(true)
    expect(NoteInput.safeParse({ ...note, startLine: 2 }).success).toBe(false)
    expect(NoteInput.safeParse({ ...note, startLine: 0 }).success).toBe(false)
  })
  it('NoteInput limits quoted context', () => {
    expect(NoteInput.safeParse({ ...note, excerpt: 'a'.repeat(20000) }).success).toBe(true)
    expect(NoteInput.safeParse({ ...note, excerpt: 'a'.repeat(20001) }).success).toBe(false)
  })
  it('NotePatch rejects blank or oversized comments', () => {
    expect(NotePatch.safeParse({ text: 'a'.repeat(8000) }).success).toBe(true)
    expect(NotePatch.safeParse({ text: ' ' }).success).toBe(false)
    expect(NotePatch.safeParse({ text: 'a'.repeat(8001) }).success).toBe(false)
  })
  const send = { worktree, text: 'Review', notes: [] }
  it('SendToAgent allows an existing session or new agent exclusively', () => {
    expect(SendToAgent.safeParse({ ...send, to: { sessionId: 's' } }).success).toBe(true)
    expect(SendToAgent.safeParse({ ...send, to: { sessionId: 's', agent: 'codex' } }).success).toBe(false)
    expect(SendToAgent.safeParse({ ...send, to: {} }).success).toBe(false)
  })
  const row = { id: 'n', text: 'note' }
  it('SendToAgent limits notes per request', () => {
    expect(SendToAgent.safeParse({ ...send, to: { agent: 'codex' }, notes: Array(500).fill(row) }).success).toBe(true)
    expect(SendToAgent.safeParse({ ...send, to: { agent: 'codex' }, notes: Array(501).fill(row) }).success).toBe(false)
  })
})
describe('pull-request.ts', () => {
  it('ReviewChecksRequest rejects missing numbers', () => {
    expect(ReviewChecksRequest.safeParse({ worktree, number: 1 }).success).toBe(true)
    expect(ReviewChecksRequest.safeParse({ worktree }).success).toBe(false)
  })
  const repo = { owner: 'org', repo: 'demo' }
  it('GitHubRepo requires a repository and owner', () => {
    expect(GitHubRepo.safeParse(repo).success).toBe(true)
    expect(GitHubRepo.safeParse({ ...repo, owner: '' }).success).toBe(false)
    expect(GitHubRepo.safeParse({ repo: 'demo' }).success).toBe(false)
  })
  const review = { worktree, branch: 'topic', repo, base: 'main', title: 'Fix', body: '', draft: true, push: false }
  it('CreateReview requires an explicit push choice', () => {
    expect(CreateReview.safeParse(review).success).toBe(true)
    expect(CreateReview.safeParse({ ...review, push: undefined }).success).toBe(false)
  })
  it('CreateReview limits title and body lengths', () => {
    expect(CreateReview.safeParse({ ...review, title: 'a'.repeat(250), body: 'a'.repeat(60000) }).success).toBe(true)
    expect(CreateReview.safeParse({ ...review, title: 'a'.repeat(251) }).success).toBe(false)
    expect(CreateReview.safeParse({ ...review, body: 'a'.repeat(60001) }).success).toBe(false)
    expect(CreateReview.safeParse({ ...review, title: ' ' }).success).toBe(false)
  })
  it('coerces positive review numbers from query strings', () => {
    expect(ReviewChecksRequest.safeParse({ worktree, number: '42' }).data).toEqual({ worktree, number: 42 })
    expect(ReviewChecksRequest.safeParse({ worktree, number: '0' }).success).toBe(false)
    expect(ReviewChecksRequest.safeParse({ worktree, number: '1.5' }).success).toBe(false)
  })
  const check = { worktree, name: 'ci', url: null }
  it('ReviewCheckRequest accepts a nullable URL and positive run ids', () => {
    expect(ReviewCheckRequest.safeParse(check).success).toBe(true)
    expect(ReviewCheckRequest.safeParse({ ...check, checkRunId: 0 }).success).toBe(false)
    expect(ReviewCheckRequest.safeParse({ ...check, workflowRunId: -1 }).success).toBe(false)
    expect(ReviewCheckRequest.safeParse({ ...check, url: undefined }).success).toBe(false)
  })
})
