import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Includes strings embedded in a native executable or unpacked asar. Licenses and
// old setting values may still mention the former product by name.
const marker =
  /@pitter\/orca-client|orca-(?:terminal-host|client|source|runtime|entry|archive|extension-api|content-script-api)\b|PITTER_ORCA\w*|ORCA_(?:AGENT_SESSION_ID|CHAT_SCRATCH_DIR)|\borca\.(?:app|cmd|exe)\b|orca\.dev\/|github\.com\/stablyai\/orca\/(?:archive|releases)|\b(?:(?:import|from)\s*|(?:import|require|(?:spawn|execFile|exec)(?:Sync)?)\s*\(\s*)['"`]orca(?:['"`/\s]|\.js)/i
const launch = /\bCommand::new\(\s*"orca"|^[ \t]*(?:-[ \t]+)?(?:run:|exec)[ \t]+(?:exec[ \t]+)?orca(?:[ \t]|$)/im
const checkout = /github\.com[/:]stablyai\/orca\.git\b/i

export function checkContent(name, data) {
  const match = marker.exec(data) ?? launch.exec(data) ?? checkout.exec(data)
  if (match) throw new Error('Retired component in ' + name + ' (' + match[0] + ')')
}

async function scan(root) {
  let count = 0
  for (const item of await readdir(root, { withFileTypes: true })) {
    const path = join(root, item.name)
    checkContent(path, item.name)
    if (item.isDirectory()) {
      if (item.name !== 'windows-target') count += await scan(path)
      continue
    }
    if (item.isSymbolicLink()) continue
    if (!item.isFile()) throw new Error('Unexpected artifact: ' + path)
    count++
    let tail = ''
    for await (const chunk of createReadStream(path)) {
      const input = tail + chunk.toString('latin1')
      checkContent(path, input)
      if (input.includes('\0')) checkContent(path, input.replaceAll('\0', ''))
      tail = input.slice(-512)
    }
  }
  return count
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const roots = process.argv.slice(2)
  if (!roots.length) throw new Error('Provide at least one unpacked build directory.')
  for (const root of roots) {
    const files = await scan(root)
    if (!files) throw new Error('No artifacts in ' + root)
    console.log('Checked ' + files + ' files in ' + root)
  }
}
