import { InvalidReply } from '@pitter/core-runtime/errors'
import { validate } from '@pitter/core-runtime/expect-shape'
import type * as z from 'zod'

/** Thrown when orca sends an unexpected response, carrying the method and the received value as is (design 6.3). */
export class UnexpectedOrcaResponse extends InvalidReply {
  constructor(
    readonly method: string,
    readonly received: unknown,
    readonly issues: readonly z.core.$ZodIssue[],
  ) {
    super(
      `${method}: unexpected orca response format: ${issues
        .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
        .join('; ')}`,
    )
    this.name = 'UnexpectedOrcaResponse'
  }
}

export function expectShape<T>(method: string, value: unknown, schema: z.ZodType<T>): T {
  return validate(value, schema, (issues) => new UnexpectedOrcaResponse(method, value, issues))
}
