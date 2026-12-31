/** The same numbers for the same seed, so a run can be repeated. */
export function seeded(seed: number): () => number {
  let state = (Math.abs(Math.trunc(seed)) % 2147483646) + 1
  return () => (state = (state * 16807) % 2147483647) / 2147483647
}

/** Drops, doubles or swaps characters as a hurried person does. */
export function mistype(text: string, rate: number, random: () => number): string {
  const characters = Array.from(text)
  let typed = ''
  for (let i = 0; i < characters.length; i++) {
    const character = characters[i]!
    const next = characters[i + 1]
    if (!character.trim() || random() >= rate) {
      typed += character
      continue
    }
    const slip = random()
    if (slip < 1 / 3) continue
    if (slip < 2 / 3 || next === undefined) typed += character + character
    else {
      typed += next + character
      i++
    }
  }
  return typed
}
