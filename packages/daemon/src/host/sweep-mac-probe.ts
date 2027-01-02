// Keep the original argument and environment bytes inside the macOS helper.
export const macMarkerReader = String.raw`
SCOPE_KEY = 'PITTER_SCOPE='
RUNTIME_KEY = 'PITTER_RUNTIME='

def read_markers(data, length, pointer_size, scopes)
  argc = data.unpack1('i')
  path_end = data.index("\0", 4)
  return unless argc > 0 && argc < length && path_end && path_end > 4 && path_end < length

  # The saved executable path is padded to the target's pointer size.
  padded = ((path_end - 4 + pointer_size) / pointer_size) * pointer_size
  cursor = 4 + padded
  return if cursor >= length || data.getbyte(cursor).zero?
  return unless data.byteslice(path_end, cursor - path_end) == "\0" * (cursor - path_end)

  argc.times do
    ending = data.index("\0", cursor)
    return unless ending && ending < length
    cursor = ending + 1
  end

  # macOS can successfully return just argv for a protected executable.
  return if cursor >= length || (length - 4) % pointer_size != 0

  markers = { runtime: false, protected: false }
  scope_seen = false
  readable = false
  while cursor < length
    ending = data.index("\0", cursor)
    return unless ending && ending < length
    size = ending - cursor
    readable ||= size > 0
    if size >= SCOPE_KEY.bytesize && data.byteslice(cursor, SCOPE_KEY.bytesize) == SCOPE_KEY
      return if scope_seen
      scope_seen = true
      index = scopes[data.byteslice(cursor + SCOPE_KEY.bytesize, size - SCOPE_KEY.bytesize)]
      if index
        markers[:scopeIndex] = index
      else
        markers[:protected] = true
      end
    elsif size >= RUNTIME_KEY.bytesize && data.byteslice(cursor, RUNTIME_KEY.bytesize) == RUNTIME_KEY
      return if markers[:runtime] || size != RUNTIME_KEY.bytesize + 1 || data.getbyte(ending - 1) != '1'.ord
      markers[:runtime] = true
      markers[:protected] = true
    end
    cursor = ending + 1
  end
  markers if readable
end
`

// Use the system Ruby and Fiddle, as the foreground process reader does.
export const macSweepProbe = String.raw`
require 'fiddle'
require 'json'

LIBSYSTEM = Fiddle.dlopen('/usr/lib/libSystem.B.dylib')
LIBPROC = Fiddle.dlopen('/usr/lib/libproc.dylib')
INT = Fiddle::TYPE_INT
PTR = Fiddle::TYPE_VOIDP
SIZE = Fiddle::TYPE_LONG
LONG_LONG = Fiddle::TYPE_LONG_LONG
LIST_PIDS = Fiddle::Function.new(LIBPROC['proc_listpids'], [INT, INT, PTR, INT], INT)
PID_INFO = Fiddle::Function.new(LIBPROC['proc_pidinfo'], [INT, INT, LONG_LONG, PTR, INT], INT)
PID_RUSAGE = Fiddle::Function.new(LIBPROC['proc_pid_rusage'], [INT, INT, PTR], INT)
MACH_TIME = Fiddle::Function.new(LIBSYSTEM['mach_absolute_time'], [], LONG_LONG)
SYSCTL = Fiddle::Function.new(LIBSYSTEM['sysctl'], [PTR, INT, PTR, PTR, PTR, SIZE], INT)

# Layouts from sys/proc_info.h, sys/resource.h and sys/sysctl.h.
PROC_UID_ONLY = 4
PROC_PIDTBSDINFO = 3
BSD_SIZE = 136
PROC_FLAG_SYSTEM = 1
PROC_FLAG_INEXIT = 4
PROC_FLAG_LP64 = 0x10
PROC_FLAG_PSUGID = 0x2000
SZOMB = 5
RUSAGE_INFO_V0 = 0
RUSAGE_V0_SIZE = 96
RUSAGE_START_OFFSET = 80
CTL_KERN = 1
KERN_ARGMAX = 8
KERN_PROCARGS2 = 49

${macMarkerReader}

def stamp(raw)
  # Reserve enough bits for a JavaScript safe integer. Keep raw ticks for PID revalidation.
  raw >> 11
end

def own_pids(uid)
  demand = LIST_PIDS.call(PROC_UID_ONLY, uid, nil, 0)
  return [] unless demand > 0
  capacity = demand * 2
  data = "\0" * capacity
  length = LIST_PIDS.call(PROC_UID_ONLY, uid, data, capacity)
  return [] unless length > 0 && length < capacity && length % 4 == 0
  data.unpack('i*').take(length / 4).uniq
end

def describe(pid, uid)
  bsd = "\0" * BSD_SIZE
  return {} unless PID_INFO.call(pid, PROC_PIDTBSDINFO, 0, bsd, BSD_SIZE) == BSD_SIZE
  flags, status, _, observed, parent, effective, _, real, _, saved = bsd.unpack('L10')
  return {} unless observed == pid
  return nil if status == SZOMB || (flags & PROC_FLAG_INEXIT) != 0

  process = { ppid: parent }
  return process if status.zero? || (flags & (PROC_FLAG_SYSTEM | PROC_FLAG_PSUGID)) != 0
  return process unless effective == uid && real == uid && saved == uid

  usage = "\0" * RUSAGE_V0_SIZE
  return process unless PID_RUSAGE.call(pid, RUSAGE_INFO_V0, usage).zero?
  ticks, exited = usage.byteslice(RUSAGE_START_OFFSET, 16).unpack('Q2')
  return process unless exited.zero? && stamp(ticks) > 0
  process.merge(ticks: ticks, pointer_size: (flags & PROC_FLAG_LP64).zero? ? 4 : 8)
end

def argument_buffer
  argmax = "\0" * 4
  size = [4].pack('J')
  return unless SYSCTL.call([CTL_KERN, KERN_ARGMAX].pack('i*'), 2, argmax, size, nil, 0).zero?
  return unless size.unpack1('J') == 4
  limit = argmax.unpack1('i')
  "\0" * (limit + 4) if limit > 0 && limit <= 1024 * 1024
end

def markers_for(pid, pointer_size, buffer, scopes)
  return unless buffer
  size = [buffer.bytesize].pack('J')
  return unless SYSCTL.call([CTL_KERN, KERN_PROCARGS2, pid].pack('i*'), 3, buffer, size, nil, 0).zero?
  length = size.unpack1('J')
  return unless length > 4 && length < buffer.bytesize
  buffer.setbyte(length, 0)
  read_markers(buffer, length, pointer_size, scopes)
end

def inspect_process(pid, oldest, uid, buffer, scopes)
  process = describe(pid, uid)
  return unless process
  row = { pid: pid, ppid: process.fetch(:ppid, 0), started: 0, runtime: false, protected: true }
  ticks = process[:ticks]
  return row unless ticks
  started = stamp(ticks)
  return if started < oldest

  markers = markers_for(pid, process[:pointer_size], buffer, scopes)
  return row.merge(started: started) unless markers && describe(pid, uid) == process
  row.merge(started: started, identity: ticks.to_s).merge(markers)
end

def survey(request, uid)
  mode = request.fetch('mode')
  return stamp(MACH_TIME.call) if mode == 'stamp'

  scopes = request.fetch('scopes').each_with_index.to_h
  buffer = argument_buffer
  if mode == 'same'
    inspect_process(request.fetch('pid'), 0, uid, buffer, scopes)
  else
    oldest = request.fetch('oldest')
    own_pids(uid).map do |pid|
      next if pid < 2 || pid == Process.pid || pid == Process.ppid
      inspect_process(pid, oldest, uid, buffer, scopes)
    end.compact
  end
end

# A root or setuid helper could otherwise read another UID during a PID race.
uid = Process.uid
Process.setrlimit(:CORE, 0, 0)
result = survey(JSON.parse(STDIN.read), uid) if uid > 0 && uid == Process.euid
STDOUT.write(JSON.generate(result))
`
