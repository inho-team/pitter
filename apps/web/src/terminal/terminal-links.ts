import type { PitterSettings } from '@pitter/protocol'
import { externalUrl } from '@pitter/protocol/external-url'
import { openLink } from '../open-link.js'

export function linkClick(event: MouseEvent) {
  const modified = navigator.platform.startsWith('Mac') ? event.metaKey : event.ctrlKey
  return modified && event.button === 0 && !event.altKey
}

/** The address a link in a terminal or a chat really opens, or nothing when it must not be opened. */
export function browserUrl(uri: string) {
  return externalUrl(uri)
}

export function openBrowserUrl(uri: string) {
  openLink(uri)
}

export function terminalClick(event: MouseEvent, plain: PitterSettings['terminalLinkClickBehavior'], web: boolean) {
  if (linkClick(event)) return 'open'
  if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return 'none'
  if (event.button === 1 && web) return 'open'
  return event.button === 0 ? plain : 'none'
}
