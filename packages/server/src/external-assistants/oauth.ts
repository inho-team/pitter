import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { ASSISTANT_CREDENTIAL, type AssistantApprovalCode, type AssistantConnection } from '@pitter/protocol'
import * as z from 'zod'
import { sameToken } from '../shared/http.js'
import { OneTimeCodes } from '../shared/one-time-codes.js'
import { newSecret, secretHash, type AssistantConnections } from './connections.js'

/** The only permission there is: hand over tasks and follow them. */
export const SCOPE = 'tasks'
const CODE_MS = 60_000
const ACCESS_MS = 60 * 60_000
const REFRESH_MS = 60 * 24 * 60 * 60_000
const UNUSED_CLIENT_MS = 24 * 60 * 60_000
const MAX_CLIENTS = 100

/** An error the client gets as is. Codes are from RFC 6749, 7591 and 8707. */
export class OAuthError extends Error {
  constructor(
    readonly code:
      | 'invalid_request'
      | 'invalid_client'
      | 'invalid_grant'
      | 'invalid_target'
      | 'invalid_redirect_uri'
      | 'unsupported_grant_type'
      | 'unsupported_response_type',
    message: string,
  ) {
    super(message)
  }
}

export const Registration = z.object({
  client_name: z.string().max(200).optional(),
  redirect_uris: z.array(z.string().max(2048)).min(1).max(5),
})

/** The host goes on the page and in its security policy, so it may hold only letters, digits, dots and hyphens. */
function isRedirect(value: string): boolean {
  const url = URL.parse(value)
  return (
    !!url &&
    url.protocol === 'https:' &&
    /^[a-z0-9.-]+$/.test(url.hostname) &&
    !url.username &&
    !url.password &&
    !value.includes('#')
  )
}

export type AuthorizeRequest = { client: string; redirectUri: string; challenge: string; resource: string }
type Approved = AuthorizeRequest & { connection: string; expiresAt: number; used: boolean; grant?: string }
type Params = Record<string, string | undefined>

/** Lets a connected assistant sign in with OAuth 2.1. Only someone who can open Pitter can approve it. */
export class AssistantOAuth {
  private readonly approvals = new OneTimeCodes<string>()
  /** Authorization codes by hash. They live for a minute, so a restart may forget them. */
  private readonly codes = new Map<string, Approved>()

  constructor(private readonly connections: AssistantConnections) {}

  private get db(): DatabaseSync {
    const db = this.connections.db
    if (!db) throw new OAuthError('invalid_request', 'No assistant is connected.')
    return db
  }

  /** The code the person reads in Pitter and types on the approval page. undefined if this one signs in with a key. */
  createApproval(connection: AssistantConnection): AssistantApprovalCode | undefined {
    if (ASSISTANT_CREDENTIAL[connection.service] !== 'oauth') return undefined
    this.approvals.drop((id) => id === connection.id)
    return this.approvals.create(connection.id)
  }

  dropApproval(connection: string): void {
    this.approvals.drop((id) => id === connection)
  }

  register(body: z.infer<typeof Registration>): string {
    if (!body.redirect_uris.every(isRedirect))
      throw new OAuthError('invalid_redirect_uri', 'Redirect addresses must be plain HTTPS addresses.')
    const { db } = this
    const now = Date.now()
    db.prepare('DELETE FROM oauth_clients WHERE approved IS NULL AND created < ?').run(now - UNUSED_CLIENT_MS)
    const count = Number(db.prepare('SELECT count(*) AS n FROM oauth_clients').get()!.n)
    // Anyone may register, so strangers push out only registrations that nobody signed in with.
    if (count >= MAX_CLIENTS)
      db.prepare(
        `DELETE FROM oauth_clients WHERE id IN (
          SELECT id FROM oauth_clients WHERE id NOT IN (SELECT client FROM oauth_grants)
          ORDER BY approved IS NOT NULL, created, rowid LIMIT ?)`,
      ).run(count - MAX_CLIENTS + 1)
    const id = randomBytes(16).toString('hex')
    db.prepare('INSERT INTO oauth_clients(id, redirects, created) VALUES(?,?,?)').run(
      id,
      JSON.stringify(body.redirect_uris),
      now,
    )
    return id
  }

  /** Whether this client registered exactly this address. Until this is true, nothing may be sent there. */
  redirectOf(p: Params): string | undefined {
    const row = this.db.prepare('SELECT redirects FROM oauth_clients WHERE id = ?').get(p.client_id ?? '')
    const known = row ? z.array(z.string()).parse(JSON.parse(String(row.redirects))) : []
    return known.find((uri) => uri === p.redirect_uri)
  }

  /** The rest of an authorization request, once its redirect address is known to be right. */
  readAuthorize(p: Params, redirectUri: string, resource: string): AuthorizeRequest {
    if (p.response_type !== 'code') throw new OAuthError('unsupported_response_type', 'Use response_type=code.')
    if (p.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(p.code_challenge ?? ''))
      throw new OAuthError('invalid_request', 'PKCE with S256 is required.')
    if (p.resource !== resource) throw new OAuthError('invalid_target', `Use resource=${resource}`)
    return { client: p.client_id!, redirectUri, challenge: p.code_challenge!, resource }
  }

  /** Trades the code from Pitter for an authorization code. undefined when the code from Pitter is wrong. */
  approve(request: AuthorizeRequest, typed: string, sender: string): string | undefined {
    const connection = this.approvals.take(typed.replace(/[\s-]/g, '').toUpperCase(), sender)
    if (!connection || !this.connections.get(connection)) return undefined
    const now = Date.now()
    for (const [key, item] of this.codes) if (item.expiresAt <= now) this.codes.delete(key)
    const code = randomBytes(32).toString('base64url')
    this.codes.set(secretHash(code), { ...request, connection, expiresAt: now + CODE_MS, used: false })
    return code
  }

  token(p: Params, resource: string) {
    // The sign-in is already bound to one address. A client that names another one is refused.
    if (p.resource !== undefined && p.resource !== resource)
      throw new OAuthError('invalid_target', `Use resource=${resource}`)
    if (p.grant_type === 'authorization_code') return this.exchange(p, resource)
    if (p.grant_type === 'refresh_token') return this.refresh(p, resource)
    throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.')
  }

  private exchange(p: Params, resource: string) {
    const bad = new OAuthError('invalid_grant', 'This code is not valid. Start again.')
    const saved = this.codes.get(secretHash(p.code ?? ''))
    if (!saved || saved.expiresAt <= Date.now()) throw bad
    if (saved.used) {
      // Someone else has the code too. Take back what it gave out.
      if (saved.grant) this.revoke(saved.grant)
      throw bad
    }
    saved.used = true
    const verifier = p.code_verifier ?? ''
    if (
      saved.client !== p.client_id ||
      saved.redirectUri !== p.redirect_uri ||
      saved.resource !== resource ||
      !/^[\w.~-]{43,128}$/.test(verifier) ||
      !sameToken(createHash('sha256').update(verifier).digest('base64url'), saved.challenge) ||
      !this.connections.get(saved.connection)
    )
      throw bad
    return this.atOnce((db) => {
      const grant = randomBytes(16).toString('hex')
      // One connection belongs to one assistant. Approving again replaces the earlier sign-in.
      db.prepare('DELETE FROM oauth_grants WHERE connection = ?').run(saved.connection)
      db.prepare('INSERT INTO oauth_grants VALUES(?,?,?,?)').run(grant, saved.connection, saved.client, resource)
      db.prepare('UPDATE oauth_clients SET approved = ? WHERE id = ?').run(Date.now(), saved.client)
      this.connections.touch(saved.connection)
      saved.grant = grant
      return this.issue(db, grant)
    })
  }

  private refresh(p: Params, resource: string) {
    const bad = new OAuthError('invalid_grant', 'This sign-in is no longer valid. Connect again.')
    const hash = secretHash(p.refresh_token ?? '')
    const row = this.db
      .prepare(
        `SELECT t.used, t.expires, g.id, g.client, g.resource FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id
         WHERE t.hash = ? AND t.kind = 'refresh'`,
      )
      .get(hash)
    if (!row || Number(row.expires) <= Date.now() || row.client !== p.client_id || row.resource !== resource) throw bad
    const grant = String(row.id)
    if (row.used) {
      this.revoke(grant)
      throw bad
    }
    return this.atOnce((db) => {
      db.prepare('UPDATE oauth_tokens SET used = 1 WHERE hash = ?').run(hash)
      return this.issue(db, grant)
    })
  }

  /** The connection of an access token that was given out for this address. */
  connectionOf(token: string, resource: string): AssistantConnection | undefined {
    const row = this.connections.db
      ?.prepare(
        `SELECT g.connection FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id
         WHERE t.hash = ? AND t.kind = 'access' AND t.expires > ? AND g.resource = ?`,
      )
      .get(secretHash(token), Date.now(), resource)
    return row && this.connections.get(String(row.connection))
  }

  private issue(db: DatabaseSync, grant: string) {
    const now = Date.now()
    const access = newSecret('access')
    const refresh = newSecret('refresh')
    db.prepare('DELETE FROM oauth_tokens WHERE expires <= ?').run(now)
    const add = db.prepare('INSERT INTO oauth_tokens(hash, grant_id, kind, expires) VALUES(?,?,?,?)')
    add.run(secretHash(access), grant, 'access', now + ACCESS_MS)
    add.run(secretHash(refresh), grant, 'refresh', now + REFRESH_MS)
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_MS / 1000,
      refresh_token: refresh,
      scope: SCOPE,
    }
  }

  /** The tokens go with it. */
  private revoke(grant: string): void {
    this.db.prepare('DELETE FROM oauth_grants WHERE id = ?').run(grant)
  }

  private atOnce<T>(change: (db: DatabaseSync) => T): T {
    const { db } = this
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = change(db)
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
}
