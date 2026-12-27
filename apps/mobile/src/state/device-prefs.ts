import { storedSkin, type Skin } from '@pitter/protocol'
import { deviceStorage } from './device-storage'
import type { TerminalFont } from '../terminal/bridge'

const SIZES: readonly unknown[] = [12, 13, 14]
export type CodeFont = TerminalFont

type Prefs = {
  updateSnooze?: unknown
  terminalFont?: unknown
  codeFont?: unknown
  codeWrap?: unknown
  appLock?: unknown
  push?: unknown
  homeWorktrees?: unknown
  haptics?: unknown
  skin?: unknown
  knowledgeTold?: unknown
}
function load(): { prefs: Prefs; damaged?: string } {
  const raw = deviceStorage.readPrefs()
  if (raw === null) return { prefs: {} }
  try {
    const prefs = JSON.parse(raw) as Prefs
    if (prefs && typeof prefs === 'object' && !Array.isArray(prefs)) {
      if (prefs.appLock === undefined || typeof prefs.appLock === 'boolean') return { prefs }
      return { prefs: { ...prefs, appLock: true }, damaged: raw }
    }
  } catch {
    // Preserve the broken text separately on the next successful save.
  }
  return { prefs: { appLock: true }, damaged: raw }
}

function read() {
  try {
    return load()
  } catch {
    // An I/O error is not a first launch. Never overwrite a file we could not read.
    return { prefs: { appLock: true } as Prefs, damaged: true }
  }
}
function save(p: Prefs) {
  const { prefs, damaged } = load()
  if (damaged !== undefined) deviceStorage.write('prefs.json.damaged', damaged)
  deviceStorage.write('prefs.json', JSON.stringify({ ...prefs, ...p }))
}
const font = (n: unknown): TerminalFont => (SIZES.includes(n) ? (n as TerminalFont) : 13)

export const terminalFont = () => font(read().prefs.terminalFont)
export const saveTerminalFont = (n: TerminalFont) => save({ terminalFont: n })
/** 코드 글자 크기는 터미널과 따로 고른다. */
export const codeFont = () => font(read().prefs.codeFont)
export const saveCodeFont = (n: CodeFont) => save({ codeFont: n })
/** 긴 줄을 옆으로 밀지 않고 줄을 바꿔 보인다. */
export const codeWrap = () => read().prefs.codeWrap === true
export const saveCodeWrap = (on: boolean) => save({ codeWrap: on })
/** 앱을 열 때 폰의 얼굴·지문·암호를 묻는다. */
export function lockSettings() {
  const { prefs, damaged } = read()
  return { enabled: prefs.appLock === true, damaged: damaged !== undefined }
}
export const saveAppLock = (on: boolean) => save({ appLock: on })
/** 이 폰에서 알림을 켰다. 켜 두면 연결할 때마다 등록을 새로 보낸다. */
export const pushOn = () => read().prefs.push === true
export const savePushOn = (on: boolean) => save({ push: on })
/** 이 폰의 스킨. 밝기처럼 컴퓨터의 설정과 따로 둔다. 고르지 않았거나 모르는 값이면 기본 스킨이다. */
export const savedSkin = (): Skin => {
  const v = read().prefs.skin
  return storedSkin(v)
}
export const saveSkin = (v: Skin) => save({ skin: v })
/** 지식에서 물을 때 Claude로 보내는 내용을 알렸다. 이 폰에서 한 번만 알린다. */
export const knowledgeTold = () => read().prefs.knowledgeTold === true
export const saveKnowledgeTold = () => save({ knowledgeTold: true })

export const hapticsOn = () => read().prefs.haptics !== false
export const saveHapticsOn = (on: boolean) => save({ haptics: on })

export type UpdateSnooze = { id: string; until: number }

export function updateSnooze(): UpdateSnooze | undefined {
  const value = read().prefs.updateSnooze
  if (!value || typeof value !== 'object' || !('id' in value) || !('until' in value)) return
  const { id, until } = value
  if (typeof id === 'string' && typeof until === 'number' && Number.isFinite(until)) return { id, until }
}

export const saveUpdateSnooze = (updateSnooze: UpdateSnooze) => save({ updateSnooze })

export const showHomeWorktrees = () => read().prefs.homeWorktrees === true
export const saveHomeWorktrees = (on: boolean) => save({ homeWorktrees: on })
