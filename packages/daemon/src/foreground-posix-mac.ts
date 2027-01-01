import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'

const run = promisify(execFile)

const foreground = z.object({
  pid: z.number().int().positive(),
  name: z.string().min(1),
  argv: z.array(z.string()).min(1),
  cwd: z.string().nullable(),
})
const snapshot = z.record(z.string(), foreground.nullable())
type Foreground = z.infer<typeof foreground>

// macOS ps prints a flattened command line and does not expose the POSIX session ID.
// Use the macOS system Ruby and its built-in Fiddle to call libproc and libc in one child.
const probe = String.raw`
require 'fiddle'
require 'json'

LIBSYSTEM = Fiddle.dlopen('/usr/lib/libSystem.B.dylib')
LIBPROC = Fiddle.dlopen('/usr/lib/libproc.dylib')
INT = Fiddle::TYPE_INT
PTR = Fiddle::TYPE_VOIDP
SIZE = Fiddle::TYPE_LONG
SYSCTL = Fiddle::Function.new(LIBSYSTEM['sysctl'], [PTR, INT, PTR, PTR, PTR, SIZE], INT)
GETSID = Fiddle::Function.new(LIBSYSTEM['getsid'], [INT], INT)
PROC_PIDINFO = Fiddle::Function.new(LIBPROC['proc_pidinfo'], [INT, INT, Fiddle::TYPE_LONG_LONG, PTR, INT], INT)

# From macOS sys/proc_info.h. The structures have fixed-width fields.
PROC_PIDTBSDINFO = 3
PROC_BSDINFO_SIZE = 136
PROC_FLAG_INEXIT = 0x04
PROC_FLAG_LP64 = 0x10
PROC_FLAG_CONTROLT = 0x80
SZOMB = 5
NODEV = 0xffffffff
PROC_PIDVNODEPATHINFO = 9
VNODE_INFO_SIZE = 152
MAXPATHLEN = 1024
PROC_VNODEPATHINFO_SIZE = 2 * (VNODE_INFO_SIZE + MAXPATHLEN)

def utf8(bytes)
  bytes.force_encoding(Encoding::UTF_8).scrub
end

def c_string(bytes)
  end_at = bytes.index("\0")
  utf8(bytes.byteslice(0, end_at)) if end_at && end_at > 0
end

def read_process(pid)
  bsd = "\0" * PROC_BSDINFO_SIZE
  return unless PROC_PIDINFO.call(pid, PROC_PIDTBSDINFO, 0, bsd, bsd.bytesize) == bsd.bytesize

  flags, status, _, observed_pid = bsd.unpack('L4')
  group, _, terminal, foreground_group = bsd.byteslice(100, 16).unpack('L4')
  started = bsd.byteslice(120, 16).unpack('Q2')
  return unless observed_pid == pid && status > 0 && status != SZOMB && (flags & PROC_FLAG_INEXIT).zero?
  return unless (flags & PROC_FLAG_CONTROLT) != 0 && terminal != NODEV
  return unless group > 0 && foreground_group > 0 && foreground_group <= 0x7fffffff && started.first > 0

  session = GETSID.call(pid)
  return unless session > 0

  name = c_string(bsd.byteslice(64, 32)) || c_string(bsd.byteslice(48, 16))
  return unless name

  { name: name, group: group, terminal: terminal, foreground: foreground_group,
    session: session, started: started, pointer_size: (flags & PROC_FLAG_LP64).zero? ? 4 : 8 }
end

def read_cwd(pid)
  paths = "\0" * PROC_VNODEPATHINFO_SIZE
  return unless PROC_PIDINFO.call(pid, PROC_PIDVNODEPATHINFO, 0, paths, paths.bytesize) == paths.bytesize

  c_string(paths.byteslice(VNODE_INFO_SIZE, MAXPATHLEN))
end

# See macOS sys/sysctl.h. KERN_PROCARGS2 returns argc and the original string area,
# which also contains environment entries. Only the argc argument strings leave this process.
CTL_KERN = 1
KERN_ARGMAX = 8
KERN_PROCARGS2 = 49

def argument_capacity
  value = "\0" * 4
  size = [value.bytesize].pack('J')
  return unless SYSCTL.call([CTL_KERN, KERN_ARGMAX].pack('i*'), 2, value, size, nil, 0).zero?

  capacity = value.unpack1('i')
  capacity + 4 if capacity > 0 && capacity <= 1024 * 1024
end

def read_argv(pid, capacity, pointer_size)
  data = "\0" * capacity
  size = [capacity].pack('J')
  return unless SYSCTL.call([CTL_KERN, KERN_PROCARGS2, pid].pack('i*'), 3, data, size, nil, 0).zero?

  length = size.unpack1('J')
  return unless length > 4 && length < capacity

  data = data.byteslice(0, length)
  argc = data.unpack1('i')
  path_end = data.index("\0", 4)
  return unless argc > 0 && argc < length && path_end && path_end > 4

  # argc precedes the aligned string area. The path padding may precede an empty argv[0].
  path_size = path_end - 4 + 1
  cursor = 4 + ((path_size + pointer_size - 1) / pointer_size) * pointer_size
  return unless data.byteslice(path_end, cursor - path_end) == "\0" * (cursor - path_end)

  argv = []
  argc.times do
    next_nul = data.index("\0", cursor)
    return unless next_nul

    argv << utf8(data.byteslice(cursor, next_nul - cursor))
    cursor = next_nul + 1
  end
  argv
end

def inspect_foreground(root_pid, capacity)
  root = read_process(root_pid)
  return unless root

  pid = root[:foreground]
  leader = pid == root_pid ? root : read_process(pid)
  return unless leader && leader[:group] == pid && leader[:foreground] == pid
  return unless leader[:session] == root[:session] && leader[:terminal] == root[:terminal]

  argv = read_argv(pid, capacity, leader[:pointer_size])
  return unless argv

  cwd = read_cwd(pid)
  return unless read_process(root_pid) == root
  return unless pid == root_pid || read_process(pid) == leader

  { pid: pid, name: leader[:name], argv: argv, cwd: cwd }
end

capacity = argument_capacity
results = {}
ARGV.each do |value|
  results[value] = inspect_foreground(Integer(value, 10), capacity) if capacity
end
STDOUT.write(JSON.generate(results))
`

type ResolveForeground = (result: Foreground | null) => void
let pending = new Map<number, ResolveForeground[]>()
let reading = false

async function readBatch(roots: number[]): Promise<Record<string, Foreground | null>> {
  try {
    const { stdout } = await run('/usr/bin/ruby', ['--disable-gems', '-e', probe, '--', ...roots.map(String)], {
      env: {},
      timeout: 350,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024 * 1024,
    })
    return snapshot.parse(JSON.parse(stdout))
  } catch {
    return {}
  }
}

async function drain() {
  const requested = pending
  pending = new Map()
  const results = await readBatch([...requested.keys()])
  for (const [pid, resolveAll] of requested) {
    for (const resolve of resolveAll) resolve(results[String(pid)] ?? null)
  }
  if (pending.size) setImmediate(drain)
  else reading = false
}

export async function readMacForeground(rootPid: number): Promise<Foreground | null> {
  if (!Number.isSafeInteger(rootPid) || rootPid <= 0 || rootPid > 0x7fffffff) return null
  return new Promise((resolve) => {
    const queued = pending.get(rootPid)
    if (queued) queued.push(resolve)
    else pending.set(rootPid, [resolve])
    if (reading) return
    reading = true
    setImmediate(drain)
  })
}
