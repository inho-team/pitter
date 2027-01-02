import type { DesignSize } from '@pitter/protocol'
import type { QaManifest, QaView } from './contract.js'

/** What neither Maestro nor a recording service writes down. The person who made the run knows it. */
export type ImportedFrom = {
  target: QaManifest['target']
  size: DesignSize
  theme: QaView['theme']
  lang: QaView['lang']
}
