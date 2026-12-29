import type { OrcaConnection } from '../orca/client.js'
import type { OrcaDeps } from '../orca/orca-deps.js'

export type BoundPort<T, C = OrcaConnection | undefined> = {
  [K in keyof T]: T[K] extends (connection: OrcaConnection, ...args: infer A) => infer R
    ? (connection: C, ...args: A) => R
    : never
}
export type ProjectPorts = {
  conn: OrcaConnection | undefined
  git: BoundPort<OrcaDeps['git']>
  files: BoundPort<OrcaDeps['files']>
}

export function bindRemote<T extends object>(conn: OrcaConnection, source: T) {
  return Object.fromEntries(
    Object.entries(source).map(([key, method]) => [
      key,
      (_: unknown, ...args: unknown[]) => method.call(source, conn, ...args),
    ]),
  ) as BoundPort<T>
}

// Bind the saved connection here. Local ports have no transport and ignore the first argument.
export function remotePorts(conn: OrcaConnection, deps: Pick<OrcaDeps, 'git' | 'files'>): ProjectPorts {
  return { conn, git: bindRemote(conn, deps.git), files: bindRemote(conn, deps.files) }
}
