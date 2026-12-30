import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function sampleGit(root: string) {
  const origin = join(dirname(root), 'origin.git')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: root,
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })

  git('init', '--bare', '-q', '-b', 'main', origin)
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'core.hooksPath', join(dirname(root), 'no-hooks'))
  git('config', 'commit.gpgsign', 'false')
  git('add', '-A')
  git('commit', '-q', '-m', 'Create the test repository')
  git('remote', 'add', 'origin', origin)
  // Give the history and branch screens something to show.
  for (let i = 1; i <= 60; i++)
    git('commit', '-q', '--allow-empty', '-m', `chore: test commit ${i}\n\nThis is body ${i}.`)
  git('branch', 'fix/typo')

  git('push', '-q', '-u', 'origin', 'main')
  git('push', '-q', 'origin', 'main:refs/heads/release')
  const paths: Record<string, string> = { main: root }
  for (const [id, branch] of Object.entries({
    tabs: 'feat/desktop-tabs',
    release: 'docs/release-0.3.1-result',
    upload: 'feat/upload',
  })) {
    const folder = join(dirname(root), id)
    git('worktree', 'add', '-q', '-b', branch, folder, 'main')
    paths[id] = folder
    git('push', '-q', '-u', 'origin', branch)
  }
  const app = join(root, 'src/app.ts')
  writeFileSync(app, readFileSync(app, 'utf8').replace('port: 47843', 'port: 47999'))
  git('add', 'src/app.ts')
  appendFileSync(app, '\n// Unstaged line\nexport const later = true\n')
  appendFileSync(join(root, 'README.md'), '\n## Changes\n\nTry committing from the phone.\n')
  writeFileSync(join(root, 'src/new-file.ts'), 'export const fresh = 1\n')
  rmSync(join(root, 'many/file-0.txt'))
  writeFileSync(
    join(root, 'data/unknown.bin'),
    Uint8Array.from({ length: 4096 }, (_, i) => (i * 7) % 256),
  )

  let conflicts = 0
  return {
    paths,
    failPush: (on: boolean) =>
      git('remote', 'set-url', '--push', 'origin', on ? join(dirname(root), 'offline.git') : origin),
    /** Edits the same line differently on another branch so the merge stops on a conflict. Uncommitted changes go into a stash. */
    makeConflict: () => {
      const other = `other-${++conflicts}`
      const edit = (who: string) => {
        writeFileSync(join(root, 'src/clash.ts'), `export const who = '${who}'\n`)
        git('add', 'src/clash.ts')
        git('commit', '-q', '-m', `feat: ${who} edits`)
      }
      git('stash', '-q', '-u')
      edit('base')
      git('switch', '-q', '-c', other)
      edit('theirs')
      git('switch', '-q', '-')
      edit('ours')
      try {
        git('merge', other)
      } catch {
        if (!git('diff', '--name-only', '--diff-filter=U').includes('src/clash.ts'))
          throw Error('Could not create the test conflict.')
      }
    },
  }
}
