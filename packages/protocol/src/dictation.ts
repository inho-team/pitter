// Historical spacing rules and attribution are recorded in packages/core-runtime/PORTS.md.
const tightScript = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}、。ー・\u3000-\u303f\uff00-\uff9f\uffe0-\uffef]/u
const closing = new Set('.,:;!?%)]}”’»')
const opening = new Set('([{“‘«„')

function separator(prefix: string, suffix: string) {
  const end = /.$/su.exec(prefix)?.[0]
  const start = /^./su.exec(suffix)?.[0]
  if (!end || !start || opening.has(end) || closing.has(start)) return ''
  const pair = end + start
  return /\s/u.test(pair) || tightScript.test(pair) ? '' : ' '
}

export function spaceDictation(before: string, said: string, after: string) {
  const quotedStart = /(?:^|[\s({[])[`'"]$/u.test(before)
  const quotedEnd = /[`'"]/.test(before) && /^[`'"](?![\p{Letter}\p{Number}])/u.test(after)
  return [quotedStart ? '' : separator(before, said), said, quotedEnd ? '' : separator(said, after)].join('')
}
