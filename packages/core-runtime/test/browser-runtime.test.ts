import { expect, test, vi } from 'vitest'
import { buildVisualDocument, createHeightGovernor, newVisualChannel, readVisualMessage } from '../src/visual-frame.js'
import {
  compareSpeechModel,
  comparisonLanguages,
  encodeMonoWav,
  silenceMonitor,
  spellingPass,
} from '../src/dictation.js'
import { mcpCatalog, mcpCatalogUrl } from '../src/mcp-catalog.js'
import { readListings, suggestionRules } from '../src/plugin-catalog.js'

test('a local image document has a private script nonce, no remote sources and no injectable theme markup', () => {
  const theme = {
    colorScheme: 'light' as const,
    tokens: { '--background': 'white', '--bad': '</style><script>x</script>' },
  }
  const channel = newVisualChannel()
  const frame = buildVisualDocument({ html: '<p>chart</p>', channel, theme, isolated: true })
  const policy = frame.match(/Content-Security-Policy" content="([^"]+)"/)![1]!
  const nonce = policy.match(/script-src 'nonce-([a-f0-9]{32})';/)![1]!
  expect(nonce).not.toBe(channel)
  expect(frame).toContain('<script nonce="' + nonce + '">')
  expect(frame).not.toContain('<script>x')
  expect(policy).not.toContain('https:')
  expect(frame.indexOf(policy)).toBeLessThan(frame.indexOf('<p>chart'))
})

test('messages must name the current document and provide a finite height or a web link', () => {
  const channel = newVisualChannel()
  const packet = { channel, type: 'pitter-visual-size', height: 250 }
  expect(readVisualMessage(packet, channel)).toEqual({ kind: 'size', height: 250 })
  expect(readVisualMessage(packet, newVisualChannel())).toBeNull()
  for (const height of [Infinity, NaN, '5', null]) expect(readVisualMessage({ ...packet, height }, channel)).toBeNull()
  const link = { channel, type: 'pitter-visual-open-link', url: 'https://example.org/' }
  expect(readVisualMessage(link, channel)).toEqual({ kind: 'open-link', url: link.url })
  for (const url of ['javascript:alert(1)', 'file:///tmp/x', '//example.org', 'https://', 'http://bad url'])
    expect(readVisualMessage({ ...link, url }, channel)).toBeNull()
  const g = createHeightGovernor()
  expect(g.decide(6000, 0)).toEqual({ kind: 'apply', height: 4000 })
  expect(g.decide(10, 1)).toEqual({ kind: 'apply', height: 80 })
  for (let i = 0; i < 20; i++) g.decide(200 + i, 2 + i)
  expect(g.decide(220, 30).kind).toBe('ignore')
})

test('model comparison distinguishes missing data from unsupported languages', () => {
  expect(new Set(comparisonLanguages).size).toBe(57)
  expect(compareSpeechModel('whisper-tiny', 'ko')?.quality).toMatchObject({
    kind: 'rated',
    tier: 1,
    errorRate: { percent: 24.9, metric: 'cer', test: 'fleurs', clips: 5 },
  })
  expect(compareSpeechModel('whisper-tiny', 'en')?.quality).toMatchObject({
    kind: 'rated',
    tier: 2,
    errorRate: { percent: 13, metric: 'wer', test: 'librispeech', clips: 73 },
  })
  expect(compareSpeechModel('openai-compatible', 'ko')?.quality.kind).toBe('unmeasured')
  expect(compareSpeechModel('parakeet-unified-en-0.6b', 'ko')).toEqual({
    streaming: true,
    quality: { kind: 'unsupported' },
  })
  expect(compareSpeechModel('unknown', 'ko')).toBeUndefined()
})

test('speech resets the silence deadline and reports clipping', () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  try {
    const watch = silenceMonitor(16000)
    const stop = vi.fn()
    const cancel = watch.watch(1, stop)
    vi.advanceTimersByTime(750)
    expect(watch.feed(new Float32Array(800).fill(1))).toMatchObject({ isClipping: true, lastSpeechAt: 750 })
    vi.advanceTimersByTime(999)
    expect(stop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(stop).toHaveBeenCalledOnce()
    cancel()
  } finally {
    vi.useRealTimers()
  }
})

test('a test recording is mono PCM and substitutions run once', async () => {
  const file = encodeMonoWav(new Float32Array([-2, 0, 2]), 16000)
  const data = new DataView(await file.arrayBuffer())
  expect(data.getUint32(24, true)).toBe(16000)
  expect(data.getUint32(40, true)).toBe(6)
  expect([44, 46, 48].map((i) => data.getInt16(i, true))).toEqual([-32768, 0, 32767])
  const apply = spellingPass(
    [
      { term: 'Pitter', heardAs: 'Peter' },
      { term: 'Other', heardAs: 'Pitter' },
    ],
    [],
    'en',
    true,
  )
  expect(apply('Um, peter and peters')).toEqual('Pitter and peters')
})

test('catalog entries cover the regional endpoints and restrict custom hosts to GitLab', () => {
  const urls = new Set<string>()
  expect(mcpCatalog).toHaveLength(21)
  for (const entry of mcpCatalog) {
    const variable = entry.variable
    const sites = variable && 'choices' in variable ? variable.choices.map((c) => c.value) : ['']
    for (const site of sites) urls.add(new URL(mcpCatalogUrl(entry, site)!).href)
    if (entry.id !== 'gitlab') expect(mcpCatalogUrl(entry, 'example.com')).toBeNull()
  }
  expect(urls.size).toBe(28)
  const gitlab = mcpCatalog.find((e) => e.id === 'gitlab')!
  expect(mcpCatalogUrl(gitlab, 'https://git.example.com:9443/team')).toBe('https://git.example.com:9443/api/v4/mcp')
  for (const site of ['ftp://example.com', 'user:pw@example.com', 'example.com:0'])
    expect(mcpCatalogUrl(gitlab, site)).toBeNull()
})

test('preview keeps only unique supported releases and checks revocations', () => {
  const release = {
    version: '1.0.0',
    minimumPitter: '1.0.0',
    execution: 'data',
    commit: 'a'.repeat(40),
    contentHash: 'b'.repeat(64),
    fileTypes: ['md'],
  }
  const entry = {
    id: 'demo.preview',
    source: { kind: 'git', url: 'https://example.com/docs', ref: 'main' },
    releases: [release],
  }
  const catalog = {
    name: 'Demo',
    owner: 'demo',
    catalogVersion: 2,
    plugins: [entry, null, entry, { ...entry, id: 'demo.hidden', categories: ['skills'] }],
  }
  const rows = readListings(catalog)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ id: 'demo.preview', fileTypes: ['md'] })
  expect(rows[0]).not.toHaveProperty('source')
  expect(
    suggestionRules.blockedKeys({
      version: 1,
      generatedAt: new Date().toISOString(),
      plugins: [{ pluginKey: entry.id, reason: 'removed' }],
    }),
  ).toEqual([entry.id])
  expect(() => suggestionRules.blockedKeys({ version: 1, generatedAt: '2000-01-01T00:00:00Z', plugins: [] })).toThrow()
})
