import type { DiscardableChange } from '@pitter/protocol'

/** A chosen file changed after it was reviewed. Nothing was discarded. */
export class DiscardChanged extends Error {
  constructor(readonly files: DiscardableChange[]) {
    super('The file changed after it was reviewed.')
  }
}
