import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const quiet = { stdio: 'ignore' } as const

/** Creates text, code, a large log, images, a PDF, a video and unknown formats. Files that need a missing tool are skipped. */
export function sampleFiles(root: string) {
  const put = (path: string, content: string | Uint8Array) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  put(
    'README.md',
    '# Test repository\n\nFor opening **files** on the phone.\n\n- Text and code\n- Images, PDF, video\n\n```sh\npnpm check\n```\n',
  )
  put(
    'src/app.ts',
    [
      "import { readFile } from 'node:fs/promises'",
      '',
      '/** Reads the settings. Uses the defaults if there are none. */',
      'export async function loadConfig(path: string): Promise<Config> {',
      '  const text = await readFile(path, "utf8").catch(() => undefined)',
      '  if (text === undefined) return { port: 47843, name: `pitter-${Date.now()}` }',
      '  return JSON.parse(text) as Config',
      '}',
      '',
      '/*',
      ' * A comment over several lines',
      ' * keeps its color too.',
      ' */',
      `const veryLongLine = [${Array.from({ length: 60 }, (_, i) => `"value ${i}"`).join(', ')}]`,
      '\texport const tabbed = true',
      ...Array.from({ length: 400 }, (_, i) => `export const n${i} = ${i} // line ${i}`),
    ].join('\n') + '\n',
  )
  put('src/한글 이름.py', 'def 인사(이름):\n    """문서 문자열"""\n    return f"안녕, {이름}"\n')
  put('src/empty.txt', '')
  put(
    'logs/big.log',
    Array.from({ length: 60_000 }, (_, i) => `${i + 1} 한글과 abc 줄을 길게 찍는다 ${'='.repeat(i % 40)}`).join('\n') +
      '\n',
  )
  put(
    'data/unknown.bin',
    Uint8Array.from({ length: 4096 }, (_, i) => i % 256),
  )
  for (let i = 0; i < 300; i++) put(`many/file-${i}.txt`, `${i}\n`)
  mkdirSync(join(root, 'media'), { recursive: true })
  try {
    execFileSync(
      'ffmpeg',
      ['-f', 'lavfi', '-i', 'testsrc=size=1600x900:rate=1', '-frames:v', '1', join(root, 'media/shot.png')],
      quiet,
    )
    execFileSync(
      'ffmpeg',
      [
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=640x360:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440',
        '-t',
        '8',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        join(root, 'media/clip.mp4'),
      ],
      quiet,
    )
  } catch {
    console.log('ffmpeg is missing, so no images or video were created.')
  }
  try {
    put('media/pages.txt', Array.from({ length: 200 }, (_, i) => `PDF line ${i + 1}`).join('\n'))
    put(
      'media/doc.pdf',
      execFileSync('cupsfilter', [join(root, 'media/pages.txt')], { stdio: ['ignore', 'pipe', 'ignore'] }),
    )
  } catch {
    console.log('cupsfilter is missing, so no PDF was created.')
  }
}
