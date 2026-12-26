import { test, expect, vi } from 'vitest'
import { readIssue } from '../src/issue.js'
import { rig } from './helpers.js'

test('imports only the requested GitHub issue, without shell interpolation', async () => {
  const { io } = rig()
  const url = 'https://github.com/example/project/issues/12'
  const reply = { html_url: url, title: 'Fix', body: 'data' }
  const gh = vi.fn(async () => JSON.stringify(reply))
  await expect(readIssue(io, url + '?redirect', gh)).rejects.toThrow()
  expect(gh).not.toHaveBeenCalled()
  expect(await readIssue(io, url, gh)).toEqual({ title: 'Fix', body: 'data', issue: url })
  expect(gh).toHaveBeenCalledWith(io, io.cwd, 'gh', [
    'api',
    '--hostname',
    'github.com',
    'repos/example/project/issues/12',
  ])
  for (const bad of [{ pull_request: {} }, { html_url: url + '3' }, { body: 'x'.repeat(8001) }]) {
    gh.mockResolvedValueOnce(JSON.stringify({ ...reply, ...bad }))
    await expect(readIssue(io, url, gh)).rejects.toThrow()
  }
})
