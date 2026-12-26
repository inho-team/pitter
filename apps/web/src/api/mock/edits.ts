import type { ToolChange } from '@pitter/protocol'

export function sshEdit(
  e: ToolChange,
): e is Extract<ToolChange, { kind: 'sshAdd' | 'sshUpdate' | 'sshInspect' | 'sshRemove' | 'sshState' | 'connect' }> {
  return (
    e.kind === 'sshAdd' ||
    e.kind === 'sshUpdate' ||
    e.kind === 'sshInspect' ||
    e.kind === 'sshRemove' ||
    e.kind === 'sshState' ||
    e.kind === 'connect'
  )
}
export function scheduleEdit(
  e: ToolChange,
): e is Extract<
  ToolChange,
  { kind: 'schedule' | 'scheduleNew' | 'scheduleCreate' | 'scheduleUpdate' | 'scheduleDelete' | 'scheduleRuns' }
> {
  return (
    e.kind === 'schedule' ||
    e.kind === 'scheduleNew' ||
    e.kind === 'scheduleCreate' ||
    e.kind === 'scheduleUpdate' ||
    e.kind === 'scheduleDelete' ||
    e.kind === 'scheduleRuns'
  )
}
export function pluginEdit(e: ToolChange): e is Extract<
  ToolChange,
  {
    kind:
      | 'plugin'
      | 'pluginDev'
      | 'pluginAction'
      | 'pluginSystem'
      | 'pluginRefresh'
      | 'pluginInstall'
      | 'pluginCatalogAdd'
      | 'pluginCatalogRemove'
      | 'pluginCancel'
      | 'pluginApprove'
  }
> {
  return (
    e.kind === 'plugin' ||
    e.kind === 'pluginDev' ||
    e.kind === 'pluginAction' ||
    e.kind === 'pluginSystem' ||
    e.kind === 'pluginRefresh' ||
    e.kind === 'pluginInstall' ||
    e.kind === 'pluginCatalogAdd' ||
    e.kind === 'pluginCatalogRemove' ||
    e.kind === 'pluginCancel' ||
    e.kind === 'pluginApprove'
  )
}
