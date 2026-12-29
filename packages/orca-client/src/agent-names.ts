// @ts-ignore The bundle built from the pinned Orca source has no type declarations.
import * as bundle from '../out/agent-names.mjs'
export { agentNames } from '@pitter/core-runtime/agent-names'
export const parseKeybinding: (v: string) => {
  mod: boolean
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
  key: string
  doubleTapModifier?: string
} | null = bundle.parseKeybinding
