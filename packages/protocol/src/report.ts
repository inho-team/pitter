import * as z from 'zod'

export const GitHubLogin = z.string().regex(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/)
export const GitHubProfile = z.object({
  available: z.boolean(),
  connected: z.boolean(),
  canManage: z.boolean(),
  canReport: z.boolean(),
  needsReauth: z.boolean(),
  temporary: z.boolean(),
  login: GitHubLogin.optional(),
  avatarUrl: z
    .string()
    .regex(/^https:\/\/avatars\.githubusercontent\.com\/u\/\d+(?:\?[^#]*)?$/)
    .optional(),
  revokeUrl: z
    .string()
    .regex(/^https:\/\/github\.com\/settings\/connections\/applications\/[\w-]+$/)
    .optional(),
})
export type GitHubProfile = z.infer<typeof GitHubProfile>
export const GitHubDevice = z.object({
  userCode: z.string().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  verificationUri: z.literal('https://github.com/login/device'),
  expiresAt: z.number(),
  interval: z.int().positive(),
})
export type GitHubDevice = z.infer<typeof GitHubDevice>
export const GitHubProgress = z.object({
  state: z.enum(['pending', 'connected', 'expired', 'denied', 'error']),
  interval: z.int().positive().optional(),
})
export type GitHubProgress = z.infer<typeof GitHubProgress>
export const SubmitReport = z.strictObject({
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(16000),
  consent: z.literal(true),
  login: GitHubLogin,
})
export type SubmitReport = z.infer<typeof SubmitReport>
export const ReportReceipt = z.object({
  issueNumber: z.int().positive(),
  // Computers that have not updated yet still report to the original repository.
  issueUrl: z.string().regex(/^https:\/\/github\.com\/inho-team\/pitter(?:-releases)?\/issues\/[1-9]\d*$/),
})
export type ReportReceipt = z.infer<typeof ReportReceipt>

export function reportClient(request: (path: string, method: string, body?: SubmitReport) => Promise<unknown>) {
  const path = '/api/v1/github'
  return {
    status: async () => GitHubProfile.parse(await request(path, 'GET')),
    start: async () => GitHubDevice.parse(await request(path + '/login', 'POST')),
    progress: async () => GitHubProgress.parse(await request(path + '/login', 'GET')),
    cancel: async () => {
      await request(path + '/login', 'DELETE')
    },
    disconnect: async () => {
      await request(path, 'DELETE')
    },
    submit: async (body: SubmitReport) => ReportReceipt.parse(await request('/api/v1/reports', 'POST', body)),
  }
}
export type ReportClient = ReturnType<typeof reportClient>
