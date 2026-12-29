// Prebuilt files from node-pty and the Windows job addon pinned in scripts/pty.mjs.
export const PTY_DRIVER = 'bin/lib/pty.cjs'
export const CONOUT_WORKER = 'bin/lib/worker/conoutSocketWorker.js'
export const PTY_HASHES: Record<string, Record<string, string>> = {
  'darwin-arm64': {
    'bin/prebuilds/darwin-arm64/pty.node': '154126fa3e72ab0d6ae485979fc0b4a257fecdc77c673a46b7be972b2eca9d43',
    'bin/prebuilds/darwin-arm64/spawn-helper': '4e419a4b22cafb02773d564b1a5247208ca4de7fe2bef2baf1815ad65146937e',
  },
  'darwin-x64': {
    'bin/prebuilds/darwin-x64/pty.node': '488751fbf1866622a731ce11983d2d5b4ada2cdc840a270e41513d85eee8ce33',
    'bin/prebuilds/darwin-x64/spawn-helper': '53f41c374a81b4aa86c7e24ca4f387603df2b275289b0b17f07846854554dbdb',
  },
  'linux-arm64': {
    'bin/prebuilds/linux-arm64/pty.node': '19e94a4605aa6f02be788434400621fad0ff1b018f449920fbe363b12230f313',
  },
  'linux-x64': {
    'bin/prebuilds/linux-x64/pty.node': 'ab8de5ac0377b2695852c17189389aec041b1f3cb5ad5d7c6ad0dd3ae1c4df8d',
  },
  'win32-arm64': {
    'bin/prebuilds/win32-arm64/win-job.node': 'afaa17e15988f7c10742ea263391a69ec063f48e36e2d073699cea01e7a1bdcc',
    'bin/prebuilds/win32-arm64/conpty/OpenConsole.exe':
      '7fa560be0c9b6c81db5d1b855a4a6e0f3ee5a2ea75d36eebb3ae44443b8d4866',
    'bin/prebuilds/win32-arm64/conpty/conpty.dll': 'b3a9f975c51d5b9b96d290bf784e990e3f85203b063c21614457353f566266ff',
    'bin/prebuilds/win32-arm64/conpty.node': '035d196474c19a64df6f6c253a6dc9e1b8dfe16363298e32ded708c62c8fc9ff',
    'bin/prebuilds/win32-arm64/conpty_console_list.node':
      'fa3c4bfecd09698ac116040826c9253e0da7b0f6ccc5c6a6c0098bedfc813e11',
  },
  'win32-x64': {
    'bin/prebuilds/win32-x64/win-job.node': 'e8505da2480bf402cc14321995e26fa2973612216c9086d0b3f86c3426461738',
    'bin/prebuilds/win32-x64/conpty/OpenConsole.exe':
      '7f68c840226505004215c0b82d4e502c24b5bc3f4b93c4baaaa19bd679c0def8',
    'bin/prebuilds/win32-x64/conpty/conpty.dll': '3319b484b80bb53d1f4d0a9eb0ea60fd0f61da69db7280ca43b84215f19245ff',
    'bin/prebuilds/win32-x64/conpty.node': 'b1b023ece9192952fbd4e4b7138ed28fc7f48dddd669723653f904a60ba59f9f',
    'bin/prebuilds/win32-x64/conpty_console_list.node':
      '1af922b964b022f95e6b004f7e69decce932c957db3c9704dfd9eb8922f99565',
  },
}
