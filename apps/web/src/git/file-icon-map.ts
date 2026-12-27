// Selected Material Icon Theme associations (see NOTICE.md), plus Pitter directory aliases.
export const folderNames = new Map([
  ['.github', 'folder-github'],
  ['.vscode', 'folder-vscode'],
  ['apps', 'folder-app'],
  ['packages', 'folder-packages'],
  ['docs', 'folder-docs'],
  ['scripts', 'folder-scripts'],
  ['src', 'folder-src'],
  ['test', 'folder-test'],
  ['tests', 'folder-test'],
  ['__tests__', 'folder-test'],
  ['e2e', 'folder-test'],
  ['dist', 'folder-dist'],
  ['build', 'folder-dist'],
  ['node_modules', 'folder-node'],
  ['engine', 'folder-core'],
  ['spikes', 'folder-sandbox'],
  ['public', 'folder-public'],
  ['assets', 'folder-resource'],
  ['components', 'folder-components'],
  ['hooks', 'folder-hook'],
  ['utils', 'folder-utils'],
  ['config', 'folder-config'],
  ['storage', 'folder-database'],
  ['i18n', 'folder-i18n'],
  ['api', 'folder-api'],
  ['server', 'folder-server'],
  ['daemon', 'folder-server'],
  ['mobile', 'folder-mobile'],
  ['web', 'folder-client'],
  ['desktop', 'folder-desktop'],
  ['cli', 'folder-console'],
  ['target', 'folder-target'],
])

export const fileNames = new Map([
  ['readme.md', 'readme'],
  ['readme', 'readme'],
  ['license', 'license'],
  ['license.md', 'license'],
  ['notice', 'license'],
  ['notice.md', 'license'],
  ['package.json', 'nodejs'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['pnpm-workspace.yaml', 'pnpm'],
  ['.gitignore', 'git'],
  ['.gitattributes', 'git'],
  ['.editorconfig', 'editorconfig'],
  ['.prettierignore', 'prettier'],
  ['dockerfile', 'docker'],
  ['cargo.toml', 'rust'],
  ['claude.md', 'claude'],
  ['design.md', 'markdown'],
])

export const fileExtensions = new Map([
  ['ts', 'typescript'],
  ['mts', 'typescript'],
  ['cts', 'typescript'],
  ['tsx', 'react_ts'],
  ['js', 'javascript'],
  ['mjs', 'javascript'],
  ['cjs', 'javascript'],
  ['jsx', 'react'],
  ['json', 'json'],
  ['jsonc', 'json'],
  ['yaml', 'yaml'],
  ['yml', 'yaml'],
  ['toml', 'toml'],
  ['md', 'markdown'],
  ['mdx', 'mdx'],
  ['css', 'css'],
  ['scss', 'sass'],
  ['html', 'html'],
  ['htm', 'html'],
  ['rs', 'rust'],
  ['py', 'python'],
  ['sh', 'console'],
  ['bash', 'console'],
  ['zsh', 'console'],
  ['sql', 'database'],
  ['lock', 'lock'],
  ['svg', 'svg'],
  ['png', 'image'],
  ['jpg', 'image'],
  ['jpeg', 'image'],
  ['gif', 'image'],
  ['webp', 'image'],
  ['txt', 'document'],
  ['log', 'log'],
  ['woff2', 'font'],
  ['woff', 'font'],
  ['ttf', 'font'],
])

export const patterns: [RegExp, string][] = [
  [/^tsconfig.*\.json$/, 'tsconfig'],
  [/^\.prettierrc/, 'prettier'],
  [/^\.oxlintrc.*\.jsonc?$/, 'oxc'],
]

export function materialIcon(name: string, dir: boolean, open: boolean) {
  const lower = name.toLowerCase()
  if (dir) {
    const folder = folderNames.get(lower)
    return folder && open ? folder + '-opened' : folder
  }
  const dot = lower.lastIndexOf('.')
  return (
    fileNames.get(lower) ??
    patterns.find(([pattern]) => pattern.test(lower))?.[1] ??
    (dot < 0 ? undefined : fileExtensions.get(lower.slice(dot + 1)))
  )
}
