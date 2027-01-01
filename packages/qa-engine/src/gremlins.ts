import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Frame } from '@playwright/test'

type Quiet = { showAction(): void; canClick?(el: Element): boolean }
type Library = {
  Chance: new (seed: number) => object
  species: Record<'clicker' | 'toucher' | 'formFiller' | 'scroller' | 'typer', (options: Quiet) => object>
  strategies: { distribution(options: { delay: number; nb: number }): object }
  createHorde(options: object): { unleash(): Promise<void> }
}

/**
 * Lets gremlins.js click, touch, type and scroll at random points, about a hundred times a second. Its events are made by
 * scripts, so it finds what breaks under volume. `perform` uses the real mouse and keyboard. A seed gives the same events
 * on a screen that does not change by itself.
 */
export async function unleash(
  frame: Frame,
  { seed, actions, avoid }: { seed: number; actions: number; avoid: string },
): Promise<void> {
  await frame.evaluate(readFileSync(fileURLToPath(import.meta.resolve('gremlins.js')), 'utf8'))
  await frame.evaluate(
    async ({ seed, actions, avoid }) => {
      const { gremlins } = window as Window & { gremlins?: Library }
      const { Chance, species, strategies, createHorde } = gremlins!
      const quiet = { showAction() {} }
      const careful = { ...quiet, canClick: (el: Element) => !el.closest(avoid) }
      await createHorde({
        randomizer: new Chance(seed),
        species: [
          species.clicker(careful),
          species.toucher(quiet),
          species.formFiller(quiet),
          species.scroller(quiet),
          species.typer(quiet),
        ],
        mogwais: [],
        strategies: [strategies.distribution({ delay: 10, nb: actions })],
      }).unleash()
    },
    { seed, actions, avoid },
  )
}
