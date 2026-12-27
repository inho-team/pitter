import { globSync, readFileSync } from 'node:fs'

// Scan dictionary values, including continued lines, but leave comments alone.
const terms = /워크플로우|받은함|(?<!Linear )워크스페이스|krill Screen/
const formal = /(?:니다|니까|십시오|한다|된다|했다|됐다|있다|없다|이다|모른다)(?=[.?!…,:)'”\s]|$)/
for (const path of [...globSync('apps/{web,mobile}/src/i18n/**/*.ko.ts'), 'packages/protocol/src/push.ts']) {
  for (const [index, line] of readFileSync(path, 'utf8').split('\n').entries()) {
    if (line.trimStart().startsWith('//')) continue
    const match = terms.exec(line) ?? (path.endsWith('.ko.ts') && formal.exec(line))
    if (!match) continue
    console.error(`${path}:${index + 1}: use the Korean terminology and voice in DESIGN.md (${match[0]})`)
    process.exitCode = 1
  }
}
