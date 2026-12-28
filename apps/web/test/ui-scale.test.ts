import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// The type sizes and corners of DESIGN.md. A new size starts here, not in one screen.
const SIZES = [12, 13, 14, 15, 16, 18, 22]
const CORNERS = [2, 3, 4, 8, 12, 14, 16, 18, 999]

/** Files that still use older sizes. Take a file off the list when it follows the scale. */
const LATER = new Set([
  'admin/AdminLockSection.tsx',
  'admin/UnlockSheet.tsx',
  'agent/Composer.tsx',
  'agent/Popover.tsx',
  'agent/Visual.tsx',
  'browser/AddressBar.tsx',
  'browser/PromptSheet.tsx',
  'chrome/AgentsPanel.tsx',
  'chrome/ContextMenu.tsx',
  'chrome/RemotePanel.tsx',
  'chrome/TabRow.tsx',
  'device/DevicePane.tsx',
  'git/BranchCompare.tsx',
  'git/BranchMenu.tsx',
  'git/BranchToolbar.tsx',
  'git/ChecksList.tsx',
  'git/ConflictBar.tsx',
  'git/CreatePr.tsx',
  'git/DiscardDialog.tsx',
  'git/FileDialog.tsx',
  'git/FindDialog.tsx',
  'mobile/NewTabSheet.tsx',
  'mobile/PairScreen.tsx',
  'mobile/SessionScreen.tsx',
  'mobile/SpacesScreen.tsx',
  'screen/ScreenPane.tsx',
  'settings/SettingsDialog.tsx',
  'team/DialogFrame.tsx',
  'terminal/NewTabMenu.tsx',
  'theme/tokens.css',
  'voice/VoiceSetup.tsx',
  'workflow/Canvas.tsx',
  'workflow/kinds.tsx',
  'worktree/Frame.tsx',
  'worktree/NewWorktreeDialog.tsx',
  'worktree/RemoveWorktreeDialog.tsx',
  'worktree/TidyTool.tsx',
])

const values = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => Number(m[1]))

function offScale(text: string) {
  const sizes = [
    ...values(text, /font-size:\s*([\d.]+)px/g),
    ...values(text, /fontSize:\s*([\d.]+)\b/g),
    ...values(text, /\bfont:\s*[^;{}'"]*?([\d.]+)px/g),
  ]
  const corners = [...values(text, /border-radius:\s*([\d.]+)px\s*;/g), ...values(text, /borderRadius:\s*([\d.]+)\b/g)]
  return [...sizes.filter((v) => !SIZES.includes(v)), ...corners.filter((v) => !CORNERS.includes(v))]
}

test('screens use the shared type sizes and corners', () => {
  const src = join(process.cwd(), 'src')
  const off = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => /\.(css|tsx)$/.test(path))
    .filter((path) => offScale(readFileSync(join(src, path), 'utf8')).length > 0)
  expect(off.filter((path) => !LATER.has(path))).toEqual([])
  expect([...LATER].filter((path) => !off.includes(path))).toEqual([])
})
