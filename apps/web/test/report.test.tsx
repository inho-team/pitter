import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { reportPreview, reportContext, reportForm, emptyForm, canOpen } from '@pitter/recovery'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ReportSource } from '../src/errors/BugReport.js'
import { ErrorLog, Recovery, log } from '../src/errors/recovery.js'

afterEach(() => {
  vi.restoreAllMocks()
})

test('only the confirmed, rescanned preview leaves the error screen', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error())
  render(<ErrorLog />)
  fireEvent.click(screen.getByText('Report a bug'))
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Crash ghp_example' } })
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'See a@example.com' } })
  fireEvent.click(screen.getByText('Preview'))
  expect(screen.getByText(/inho-team\/pitter-releases is public/)).toBeTruthy()
  expect(screen.getByText(/Tokens × 1, Emails × 1/)).toBeTruthy()
  expect(screen.queryByText(/a@example.com/)).toBeNull()
  const consent = screen.getByRole('checkbox')
  fireEvent.click(consent)
  fireEvent.click(screen.getByText('Edit preview'))
  fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'Edited Cookie: xyz' } })
  fireEvent.click(screen.getByText('Preview'))
  expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false)
  const submit = screen.getByText('Open on GitHub')
  fireEvent.click(submit)
  expect(open).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(submit)
  const url = new URL(String(open.mock.calls[0]?.[0]))
  expect(url.origin + url.pathname).toBe('https://github.com/inho-team/pitter-releases/issues/new')
  expect(url.searchParams.get('template')).toBe('bug_report.yml')
  expect(url.searchParams.get('title')).toBe('Crash <redacted:token>')
  expect(url.searchParams.get('body')).toBe(screen.getByText('Edited <redacted:header>').textContent)
})

test.each([
  ...['ghp_', 'gho_', 'ghs_', 'ghu_', 'github_pat_', 'sk-', 'AKIA'].map((prefix) => [prefix + 'EXAMPLE123', 'token']),
  ...['xoxb-', 'xoxp-', 'xoxa-', 'xoxr-', 'xoxs-', 'sk_live_', 'rk_live_'].map((prefix) => [
    prefix + 'sample-value',
    'token',
  ]),
  ['AIza' + 'A'.repeat(35), 'token'],
  ['eyJ' + 'abc.def.ghi', 'token'],
  ['aB7c'.repeat(8), 'token'],
  ['Authorization: Bearer example', 'header'],
  ['Cookie: session=example; user=test', 'header'],
  ['Set-Cookie: a=1; Path=/', 'header'],
  ['API_KEY="quoted value"', 'secret'],
  ['AWS_SECRET=example', 'secret'],
  ['USER_PASSWORD=example', 'secret'],
  ['TEST_TOKEN=example', 'secret'],
  ['user_code=ABCD-EFGH', 'secret'],
  ['device_code=sample-device', 'secret'],
  ['userCode: ABCD-EFGH', 'secret'],
  ['deviceCode: sample-device', 'secret'],
  ['accessToken=sample-access', 'secret'],
  ['refreshToken=sample-refresh', 'secret'],
  ['-----BEGIN RSA PRIVATE KEY-----\nexample\n-----END RSA PRIVATE KEY-----', 'secret'],
  ['https://user:pass@host', 'secret'],
  ['example+tag@example.org', 'email'],
  ['010-1234-5678', 'phone'],
  ['900101-1234567', 'id'],
  ['4111 1111 1111 1111', 'card'],
  ['/Users/name/private', 'path'],
  ['/home/name/file', 'path'],
  ['C:\\Users\\Name\\private', 'path'],
  ...[
    'test.local',
    'test.internal',
    '203.0.113.4',
    '2001:db8::1',
    '2001:db8:0:1:2:3:4:5',
    '::ffff:192.0.2.1',
    'fe80::1%en0',
    'machine.team.ts.net',
    '100.64.0.1',
    '100.127.1.9',
    '10.0.0.1',
    '192.168.0.8',
    '172.31.0.2',
    'fd00::1',
    'hostname=private',
    'host=203.0.113.4',
  ].map((host) => [host, 'host']),
])('masks %s in both fields before constructing the URL', (raw, category) => {
  const preview = reportPreview(raw!, raw!)
  expect(preview.title).toBe('<redacted:' + category + '>')
  expect(preview.counts).toEqual({ [category!]: 2 })
  expect(new URL(preview.url).searchParams.get('body')).toBe(preview.title)
})

test('escapes mentions without notifying users and masks public addresses without losing surrounding punctuation', () => {
  expect(reportPreview('test', '@someone 100.128.1.1 172.32.0.1').body).toBe(
    '@\u200bsomeone <redacted:host> <redacted:host>',
  )
})

test('collects only bounded error codes and aggregate counts before any redaction', () => {
  const host = {
    name: 'private',
    id: 'private',
    state: 'connected',
    daemon: { state: 'connected', reason: 'private' },
    verified: false,
  }
  const read = () =>
    Array.from({ length: 6 }, () => ({
      area: 'agent',
      version: 'private',
      name: 'private',
      message: 'private',
      retry: false,
      stack: ['AgentPane', 'private'],
      at: 123,
      session: 'private',
      token: 'private',
      prompt: 'private',
    }))
  const context = reportContext(
    '1.2.3',
    'darwin',
    'desktop',
    true,
    'agent',
    { read, clear: () => true, record: vi.fn() },
    [host],
  )
  expect(context).toEqual({
    version: '1.2.3',
    platform: 'darwin',
    app: 'desktop',
    remote: true,
    area: 'agent',
    errors: Array(3).fill({ area: 'agent', name: 'Error', message: 'unknown', retry: false, stack: ['AgentPane'] }),
    connections: { connected: 1, disconnected: 0, connecting: 0 },
    daemons: { connected: 1, disconnected: 0 },
    unverified: 1,
  })
  expect(
    JSON.stringify(
      reportContext('private', 'private', 'web', false, 'settings', { read, clear: () => true, record: vi.fn() }),
    ),
  ).not.toContain('private')
})

test('the template textarea ID accepts the exact encoded body, including Unicode and query delimiters', () => {
  const preview = reportPreview('오류 & #', 'A + B\n# 제목 &template=other')
  const query = new URL(preview.url).searchParams
  const template = parse(readFileSync('../../.github/ISSUE_TEMPLATE/bug_report.yml', 'utf8'))
  expect(template.body[0]).toMatchObject({ type: 'textarea', id: 'body', validations: { required: true } })
  expect(query.get(template.body[0].id)).toBe(preview.body)
  expect(template.body[1].attributes.options[0].required).toBe(true)
})

test('long reports only open a title after copying the entire reviewed body and consenting', () => {
  const preview = reportPreview('title', '한글'.repeat(1000) + ' ghp_test')
  expect(preview.body).toBe('한글'.repeat(1000) + ' <redacted:token>')
  expect(new URL(preview.url).searchParams.has('body')).toBe(false)
  const form = reportForm(emptyForm, { preview })
  expect(canOpen(reportForm(form, 'consent'))).toBe(false)
  const copied = reportForm(form, { copied: preview })
  expect(canOpen(copied)).toBe(false)
  expect(canOpen(reportForm(copied, 'consent'))).toBe(true)
})

test('a remote panel failure reports only its area, tab kind and aggregate connection counts', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('pitter', { appVersion: '1.2.3', platform: 'darwin', remote: true })
  try {
    render(
      <ReportSource.Provider
        value={{
          hosts: () => [{ id: 'private', name: 'private', state: 'connected', isLocal: false }],
          tab: () => 'terminal',
        }}
      >
        <Recovery area="right">
          {() => {
            throw Error('private')
          }}
        </Recovery>
      </ReportSource.Provider>,
    )
    fireEvent.click(screen.getByText('Report a bug'))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Failure' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Steps' } })
    fireEvent.click(screen.getByText('Preview'))
    const body = screen.getByText(/"area": "right"/).textContent
    expect(body).toContain('"tab": "terminal"')
    expect(body).toContain('"remote": true')
    expect(body).toContain('"connected": 1')
    expect(body).not.toContain('private')
  } finally {
    vi.unstubAllGlobals()
    log.clear()
  }
})

test('keeps version numbers, time stamps and public domains while masking addresses in URLs', () => {
  const { body, counts } = reportPreview(
    'test',
    'v1.2.3 12:34:56 https://example.org http://[2001:db8::1]:8080/ 203.0.113.9:443',
  )
  expect(body).toBe('v1.2.3 12:34:56 https://example.org http://[<redacted:host>]:8080/ <redacted:host>:443')
  expect(counts).toEqual({ host: 2 })
})

test('keeps form fields in the public bug template when text contains query delimiters', () => {
  const title = 'A&B #1'
  const body = 'a+b&template=other.yml#details'
  const url = new URL(reportPreview(title, body).url)
  expect(url.origin + url.pathname).toBe('https://github.com/inho-team/pitter-releases/issues/new')
  expect([...url.searchParams]).toEqual([
    ['template', 'bug_report.yml'],
    ['title', title],
    ['body', body],
  ])
})
