import * as z from 'zod'
export const delayChoices = [0, 1, 3, 7, 14, 30] as const
export const checkChoices = ['daily', 'sixHours', 'hourly'] as const
export const DesktopOptions = z.strictObject({
  showMenuBarIcon: z.boolean(),
  minimizeToTrayOnClose: z.boolean(),
  /** auto only downloads. install also installs while nobody uses the computer. */
  automaticUpdateMode: z.enum(['off', 'notify', 'auto', 'install']),
  updateTrack: z.enum(['stable', 'nightly']),
  updateDelayDays: z.literal(delayChoices),
  /** How often automatic checks ask for a new version. Older desktop apps do not send it. */
  updateCheckInterval: z.enum(checkChoices).optional(),
})
export type DesktopOptions = z.infer<typeof DesktopOptions>
export const defaultDesktopOptions: DesktopOptions = {
  showMenuBarIcon: true,
  minimizeToTrayOnClose: true,
  automaticUpdateMode: 'notify',
  updateTrack: 'stable',
  updateDelayDays: 0,
  updateCheckInterval: 'daily',
}

export type ReleaseNote = { version: string; name: string; body: string; published: string }
export type DesktopUpdate = {
  version: string
  ready: boolean
  notes: ReleaseNote[]
  phase: 'checking' | 'available' | 'downloading' | 'verified' | 'installing'
  progress?: number
  mandatory?: boolean
  store?: boolean
  snoozedUntil?: string
  rosetta?: boolean
  /** Hide automatic offers when automatic checks are disabled. Manual checks still show their result. */
  muted?: boolean
}

export type DesktopUpdateAction = 'download' | 'install' | 'later' | 'openStore' | 'openRelease'
export type DesktopUpdateBridge = {
  get(): Promise<{ update: DesktopUpdate | undefined } | null>
  check(): Promise<boolean>
  onUpdate(cb: (news: DesktopUpdate | undefined) => void): () => void
  act(action: DesktopUpdateAction, version: string): Promise<boolean>
}
