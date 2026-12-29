import { expect, test } from 'vitest'
import { TOKEN } from './helpers.js'
import { terminalServer } from './terminal-http.js'

test('terminal routes check the token, port and input and return CLI responses', async () => {
  const { server, token, q, one, path: at } = await terminalServer()
  const ask = async (method: string, path: string, body?: unknown, auth: string | null = token, base = server.url) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json().catch(() => undefined)) as Record<string, unknown> }
  }
  const routes: [string, string, unknown, string][] = [
    ['POST', at, q, 'made'],
    ['GET', at, undefined, 'terminals'],
    ['GET', `${one}/output?limit=5&screen=1`, undefined, 'output'],
    ['POST', `${one}/wait`, { pattern: 'no-such-output', timeout: 1 }, 'matched'],
    ['POST', `${one}/input`, { text: 'echo hello', enter: true, interrupt: false }, 'ok'],
    ['POST', `${one}/close`, {}, 'closed'],
  ]
  const { port } = (await ask('PATCH', '/api/v1/remote', { enabled: true }, TOKEN)).body
  for (const [method, path, body, field] of routes) {
    const r = await ask(method, path, body)
    expect(r, path).toMatchObject({ status: 200 })
    expect(r.body).toHaveProperty(field)
    if (field === 'ok') expect(r.body.waitedMs).toBe(0)
    expect((await ask(method, path, body, null)).status).toBe(401)
    const out = await ask(method, path, body, token, `http://127.0.0.1:${port}`)
    expect(out.body ?? {}).not.toHaveProperty(field)
  }
  expect(await ask('POST', at + '/missing/wait', { ended: true })).toEqual(
    await ask('GET', at + '/missing/output?limit=1'),
  )
  const bad: [string, string, unknown][] = [
    ['POST', `${one}/wait`, {}],
    ['POST', `${one}/wait`, { pattern: '[', regex: true }],
    ['GET', `${one}/output?limit=0`, undefined],
    ['GET', `${one}/output?limit=2001`, undefined],
    ['POST', `${one}/input`, { text: 'a\nb', enter: true, interrupt: false }],
    ['POST', `${one}/input`, { enter: false, interrupt: false }],
    ['POST', `${one}/input`, { text: 'a', enter: false, interrupt: true }],
    ['POST', at, { ...q, requestId: 'x' }],
    ['POST', at, { ...q, command: 'a\u001bb' }],
  ]
  for (const [method, path, body] of bad) expect((await ask(method, path, body)).status, path).toBe(400)
}, 60000)
