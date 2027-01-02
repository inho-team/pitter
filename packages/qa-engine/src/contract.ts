import { createHash } from 'node:crypto'
import { CaptureStep, DesignSize } from '@pitter/protocol'
import * as z from 'zod'

const text = z.string().min(1)
const evidence = (folder: string, extension: string) =>
  z.string().regex(new RegExp(`^${folder}/(?!.*\\.\\.)[A-Za-z0-9][\\w.-]*\\.${extension}$`), {
    error: `Must look like ${folder}/<name>.${extension}`,
  })
const shots = z.array(evidence('shots', 'png')).default([])

/** One screen in one exact condition. */
export const QaView = z
  .object({
    screen: z.string().regex(/^[a-z][a-z0-9-]*$/),
    size: DesignSize,
    theme: z.enum(['dark', 'light']),
    lang: z.enum(['ko', 'en']),
    /** How the state is reached after the screen opens. */
    steps: z.array(CaptureStep).default([]),
    result: z.discriminatedUnion('state', [
      z.object({ state: z.literal('checked') }).strict(),
      z.object({ state: z.literal('failed'), reason: text }).strict(),
    ]),
    shots,
    trace: evidence('traces', 'zip').optional(),
  })
  .strict()
export type QaView = z.infer<typeof QaView>

export const viewId = ({ screen, size, theme, lang }: Pick<QaView, 'screen' | 'size' | 'theme' | 'lang'>) =>
  `${screen}-${size.width}x${size.height}-${theme}-${lang}`

const isHttpWithoutCredentials = (value: string) => {
  const url = URL.parse(value)
  return url !== null && /^https?:$/.test(url.protocol) && !url.username && !url.password
}

export const QaManifest = z
  .object({
    version: z.literal(1),
    layer: z.enum(['L1', 'L2', 'L3', 'L4']),
    target: z
      .object({
        url: z.string().refine(isHttpWithoutCredentials, { error: 'Must be an http(s) address without credentials' }),
        commit: z.string().regex(/^[0-9a-f]{7,40}$/),
        appVersion: text,
      })
      .strict(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    views: z
      .array(QaView)
      .min(1)
      .refine((views) => new Set(views.map(viewId)).size === views.length, { error: 'Two views have the same id' }),
  })
  .strict()
export type QaManifest = z.infer<typeof QaManifest>

/** A finding as a check reports it. The bundle writer adds the fingerprint. */
export const QaNewFinding = z
  .object({
    /** The `viewId` of the one view it was seen in. */
    view: text,
    severity: z.enum(['P0', 'P1', 'P2', 'P3']),
    category: z.enum(['visual', 'a11y', 'runtime', 'stress', 'ux', 'perf']),
    rule: text,
    /** Element selector or normalised error text. A measured value belongs in `actual`, or the fingerprint changes every run. */
    where: text,
    /** Readable reproduction. */
    steps: z.array(text),
    expected: text,
    actual: text,
    shots,
  })
  .strict()
export type QaNewFinding = z.infer<typeof QaNewFinding>
/** What one check reports. The caller knows the view, the steps and the pictures. */
export type QaCheckFinding = Omit<QaNewFinding, 'view' | 'steps' | 'shots'>

/** Names the same problem across runs, whatever its severity, wording or measured value. */
export const fingerprint = ({
  view,
  category,
  rule,
  where,
}: Pick<QaNewFinding, 'view' | 'category' | 'rule' | 'where'>) =>
  createHash('sha256')
    .update(JSON.stringify([view, category, rule, where]))
    .digest('hex')

export const QaFinding = QaNewFinding.extend({ fingerprint: z.string() }).refine(
  (finding) => finding.fingerprint === fingerprint(finding),
  { path: ['fingerprint'], error: 'Does not match the finding' },
)
export type QaFinding = z.infer<typeof QaFinding>
