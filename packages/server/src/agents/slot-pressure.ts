import { cpus, freemem, totalmem } from 'node:os'
import { statfs, readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { SlotStatus } from '@pitter/protocol'

type Pressure = SlotStatus['pressure']
type Metrics = { disk?: number; idle?: number; swap?: number; memory?: 'normal' | 'warning' | 'critical' }

export function pressure({ disk, idle, swap, memory }: Metrics): Pressure {
  if (memory === 'critical' || (disk !== undefined && disk < 50)) return 'critical'
  if (
    disk === undefined ||
    idle === undefined ||
    swap === undefined ||
    !memory ||
    ![disk, idle, swap].every(Number.isFinite)
  )
    return 'unknown'
  if (memory === 'warning' || disk < 100 || idle < 25 || swap >= 4) return 'busy'
  return idle >= 60 && swap < 2 && disk >= 120 ? 'idle' : 'normal'
}
const exec = promisify(execFile)
async function memory(): Promise<Metrics> {
  if (process.platform === 'darwin') {
    const read = async (key: string) => (await exec('/usr/sbin/sysctl', ['-n', key], { timeout: 3000 })).stdout.trim()
    const level = await read('kern.memorystatus_vm_pressure_level')
    const used = await read('vm.swapusage').catch(() => '')
    const value = /used\s*=\s*([\d.]+)([MG])/.exec(used)
    return {
      memory: level === '4' ? 'critical' : level === '2' ? 'warning' : level === '1' ? 'normal' : undefined,
      swap: value ? Number(value[1]) / (value[2] === 'M' ? 1024 : 1) : undefined,
    }
  }
  const ratio = freemem() / totalmem()
  const state = ratio < 0.03 ? 'critical' : ratio < 0.1 ? 'warning' : 'normal'
  if (process.platform !== 'linux') return { memory: state }
  const data = await readFile('/proc/meminfo', 'utf8')
  const kb = (key: string) => Number(new RegExp(key + ':\\s+(\\d+)').exec(data)?.[1])
  return { memory: state, swap: (kb('SwapTotal') - kb('SwapFree')) / 1048576 }
}
function cpu() {
  let idle = 0,
    total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    total += Object.values(times).reduce((a, b) => a + b, 0)
  }
  return { idle, total }
}

export function monitorSlots(dir: string, apply: (level: Pressure) => void) {
  let last = cpu()
  let closed = false
  let timer: NodeJS.Timeout | undefined
  async function sample() {
    const [disk, mem] = await Promise.all([
      statfs(dir)
        .then((s) => (s.bavail * s.bsize) / 1e9)
        .catch(() => undefined),
      memory().catch(() => ({})),
    ])
    if (closed) return
    const next = cpu()
    const idle = (100 * (next.idle - last.idle)) / (next.total - last.total)
    last = next
    apply(pressure({ ...mem, disk, idle }))
    timer = setTimeout(sample, 10000).unref()
  }
  void sample()
  return () => {
    closed = true
    clearTimeout(timer)
  }
}
