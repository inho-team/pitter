import type { EventEmitter } from 'node:events'

function rejection(reason: unknown) {
  console.error('Unhandled rejection', reason)
}

function exception(error: Error) {
  console.error('Uncaught exception', error)
}

// Register once even if the desktop restarts the server in this process.
// Observe exceptions without overriding the default Node exit behavior.
export function installProcessErrorLogging(runtime: EventEmitter = process) {
  if (!runtime.listeners('unhandledRejection').includes(rejection)) runtime.on('unhandledRejection', rejection)
  if (!runtime.listeners('uncaughtExceptionMonitor').includes(exception))
    runtime.on('uncaughtExceptionMonitor', exception)
}

export function createServerLogger(logs: { own(line: string): void }, output?: (line: string) => void) {
  const write = output ?? ((line: string) => console.log(`[pitter] ${line}`))
  return (line: string) => {
    logs.own(line)
    write(line)
  }
}
