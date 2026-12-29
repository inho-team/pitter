export const agentNames: Readonly<Record<string, string>> = {
  claude: 'Claude',
  'claude-agent-teams': 'Claude Agent Teams',
  codebuddy: 'CodeBuddy',
  openclaude: 'OpenClaude',
  codex: 'Codex',
  devin: 'Devin',
  ante: 'Ante',
  trae: 'Trae',
  muse: 'Muse',
  dsh: 'DeepSeek Harness',
  reasonix: 'Reasonix',
  zcode: 'ZCode',
  autohand: 'Autohand Code',
  opencode: 'OpenCode',
  opencode2: 'OpenCode 2',
  'mimo-code': 'MiMo Code',
  'minimax-code': 'MiniMax Code',
  pi: 'Pi',
  omp: 'OMP',
  'prime-agent': 'Prime Agent',
  qoder: 'Qoder CLI',
  'qoder-cn': 'Qoder CLI China',
  gemini: 'Gemini',
  antigravity: 'Antigravity',
  aider: 'Aider',
  goose: 'Goose',
  amp: 'Amp',
  kilo: 'Kilocode',
  kiro: 'Kiro',
  crush: 'Charm',
  aug: 'Auggie',
  cline: 'Cline',
  codebuff: 'Codebuff',
  freebuff: 'Freebuff',
  'command-code': 'Command Code',
  continue: 'Continue',
  cursor: 'Cursor',
  droid: 'Droid',
  kimi: 'Kimi',
  'mistral-vibe': 'Mistral Vibe',
  'qwen-code': 'Qwen Code',
  rovo: 'Rovo Dev',
  hermes: 'Hermes',
  openclaw: 'OpenClaw',
  copilot: 'GitHub Copilot',
  grok: 'Grok',
  jcode: 'Jcode',
}

const modifiers = new Map<string, 'mod' | 'meta' | 'control' | 'alt' | 'shift'>()
for (const [key, names] of [
  ['mod', 'mod cmdorctrl commandorcontrol'],
  ['meta', 'meta cmd command ⌘'],
  ['control', 'ctrl control ⌃'],
  ['alt', 'alt opt option ⌥'],
  ['shift', 'shift ⇧'],
] as const)
  for (const name of names.split(' ')) modifiers.set(name, key)

const codes = new Map<string, string>()
for (const [name, symbol] of Object.entries({
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
})) {
  codes.set(name.toLowerCase(), name)
  codes.set(symbol, name)
}

// Only single chords supported by the settings editor can be imported.
export function parseKeybinding(value: string) {
  const parts = value
    .toLowerCase()
    .split('+')
    .map((part) => part.trim())
  const raw = parts.pop()!
  const key = /^(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/.test(raw) ? raw.toUpperCase() : codes.get(raw)
  if (!key) return null
  const binding = { key, mod: false, control: false, meta: false, alt: false, shift: false }
  for (const part of parts) {
    const modifier = modifiers.get(part)
    if (!modifier) return null
    binding[modifier] = true
  }
  return binding
}
