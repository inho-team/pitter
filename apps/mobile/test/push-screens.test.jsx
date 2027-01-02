// @vitest-environment jsdom
import React from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { content, render, route } from './native'

let lists
vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ lists, phase: { kind: 'connected' } }) }))
vi.mock('../src/ui/review', () => ({
  Review: ({ host, id, initial }) => <p>{[host, id, ...initial.checks.map((c) => c.name)].join(' ')}</p>,
}))
vi.mock('../src/i18n', () => ({ lang: 'en', t: (key, values) => [key, values?.n].filter(Boolean).join(' ') }))

const target = 'a'.repeat(64)
beforeEach(() => {
  lists = {}
  route.params = { target, pr: '123' }
})

async function open() {
  const { default: Checks } = await import('../app/checks/[target]')
  await render(<Checks />)
}

test('a checks notification says which PR is loading, missing or shown', async () => {
  await open()
  expect(content()).toContain('review.loadingPr 123')
  lists = { reviews: [] }
  await open()
  expect(content()).toContain('review.missingPr 123')
  const checks = [{ name: 'build' }, { name: 'old', stale: true }]
  lists = { reviews: [{ target, hostId: 'h', worktreeId: 'w', status: { pr: { head: 'a' } }, checks }] }
  await open()
  expect(content()).toContain('h w build')
  expect(content()).not.toMatch(/review\.(loading|missing)|old/)
})

test('a notification without a PR number still separates loading from missing', async () => {
  route.params = { target }
  await open()
  expect(content()).toContain('review.loading')
  lists = { reviews: [] }
  await open()
  expect(content()).toContain('review.missing')
  expect(content()).not.toContain('Pr')
})
