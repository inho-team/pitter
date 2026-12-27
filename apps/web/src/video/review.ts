type Card = {
  index: number
  kind: string
  start: number
  end: number
  captions: string[]
  hashes: string[]
  still: string
  candidate?: string
  audio_slice: string
}
type Note = { index: number; reviewed: boolean; note: string; candidate: boolean }
type Manifest = { episode_sha256: string; cards: Card[]; candidate_theme?: string }
type Reader = (name: string) => Promise<File>
export type Review = {
  manifest: Manifest
  notes: Note[]
  signature: string
  directory?: FileSystemDirectoryHandle
  media: { still: string; audio: string; candidate: string | undefined }[]
  urls: string[]
}

function validCard(card: Card, i: number) {
  return (
    card.index === i &&
    typeof card.kind === 'string' &&
    Number.isFinite(card.start) &&
    Number.isFinite(card.end) &&
    Array.isArray(card.captions) &&
    card.captions.every((c) => typeof c === 'string') &&
    Array.isArray(card.hashes) &&
    card.still === `scene-${i}.png` &&
    card.audio_slice === `scene-${i}.wav` &&
    (card.candidate == null || card.candidate === `candidate-${i}.png`)
  )
}

async function prior(read: Reader, signature: string, cards: Card[]): Promise<Note[]> {
  let file: File
  try {
    file = await read('notes.json')
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError')
      return cards.map(({ index }) => ({ index, reviewed: false, note: '', candidate: false }))
    throw e
  }
  const saved: { signature: string; notes: Note[] } = JSON.parse(await file.text())
  if (
    saved.signature !== signature ||
    !Array.isArray(saved.notes) ||
    saved.notes.length !== cards.length ||
    !saved.notes.every(
      (n, i) =>
        n.index === i &&
        typeof n.note === 'string' &&
        typeof n.reviewed === 'boolean' &&
        typeof n.candidate === 'boolean' &&
        (!n.candidate || cards[i]?.candidate),
    )
  )
    throw Error('Invalid or stale review')
  return saved.notes
}

export async function loadBoard(input: FileSystemDirectoryHandle | File): Promise<Review> {
  const directory = 'getFileHandle' in input ? input : undefined
  const read: Reader = async (name) =>
    directory ? (await directory.getFileHandle(name)).getFile() : Promise.reject(new DOMException('', 'NotFoundError'))
  const file = 'getFileHandle' in input ? await read('storyboard.json') : input
  const manifest: Manifest = JSON.parse(await file.text())
  if (
    typeof manifest.episode_sha256 !== 'string' ||
    !Array.isArray(manifest.cards) ||
    !manifest.cards.length ||
    !manifest.cards.every(validCard)
  )
    throw Error('Invalid storyboard')
  const signature = JSON.stringify([manifest.episode_sha256, manifest.cards.map((c) => c.hashes)])
  const notes = await prior(read, signature, manifest.cards)
  const media: Review['media'] = []
  const urls: string[] = []
  async function url(name: string) {
    const value = URL.createObjectURL(await read(name))
    urls.push(value)
    return value
  }
  try {
    if (directory)
      for (const [i, card] of manifest.cards.entries()) {
        media.push({
          still: await url(`scene-${i}.png`),
          audio: await url(`scene-${i}.wav`),
          candidate: card.candidate ? await url(`candidate-${i}.png`) : undefined,
        })
      }
    return { manifest, signature, notes, directory, media, urls }
  } catch (e) {
    urls.forEach((u) => URL.revokeObjectURL(u))
    throw e
  }
}

export async function saveNotes({ directory, notes, signature, manifest }: Review) {
  if (!directory) throw Error('Read only')
  const file = await directory.getFileHandle('notes.json', { create: true })
  const writer = await file.createWritable()
  await writer.write(
    JSON.stringify(
      {
        signature,
        episode_sha256: manifest.episode_sha256,
        candidate_theme: manifest.candidate_theme,
        complete: notes.every((n) => n.reviewed),
        notes,
      },
      null,
      2,
    ),
  )
  await writer.close()
}
