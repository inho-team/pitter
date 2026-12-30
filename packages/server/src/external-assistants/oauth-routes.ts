import { randomBytes } from 'node:crypto'
import { koreanText } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { html } from 'hono/html'
import { Attempts, senderOf } from './attempts.js'
import { OAuthError, Registration, SCOPE, type AssistantOAuth } from './oauth.js'

const REGISTRATIONS_PER_MINUTE = 10
const WRONG_PER_MINUTE = 20

export type OAuthDeps = { oauth: AssistantOAuth; address(): string; resource(): string }

const FIELDS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'resource',
  'scope',
  'state',
] as const
type Params = Record<string, string | undefined>

function busy(c: Context) {
  c.header('Retry-After', '60')
  return c.json({ error: 'temporarily_unavailable', error_description: 'Too many attempts. Wait a minute.' }, 429)
}

/** Sign-in for assistants that accept only OAuth. */
export function mountOAuth(app: Hono, { oauth, address, resource }: OAuthDeps): void {
  const registrations = new Attempts(REGISTRATIONS_PER_MINUTE)
  const wrong = new Attempts(WRONG_PER_MINUTE)

  const protectedResource = (c: Context) =>
    c.json({
      resource: resource(),
      resource_name: 'Pitter',
      authorization_servers: [address()],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ['header'],
    })
  app.get('/.well-known/oauth-protected-resource', protectedResource)
  app.get('/.well-known/oauth-protected-resource/mcp', protectedResource)
  app.get('/.well-known/oauth-authorization-server', (c) =>
    c.json({
      issuer: address(),
      authorization_endpoint: `${address()}/oauth/authorize`,
      token_endpoint: `${address()}/oauth/token`,
      registration_endpoint: `${address()}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [SCOPE],
      authorization_response_iss_parameter_supported: true,
    }),
  )

  app.post('/oauth/register', async (c) => {
    if (!registrations.allow(senderOf(c))) return busy(c)
    const body = Registration.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ error: 'invalid_client_metadata', error_description: 'redirect_uris is required.' }, 400)
    try {
      return c.json(
        {
          client_id: oauth.register(body.data),
          client_id_issued_at: Math.floor(Date.now() / 1000),
          ...body.data,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope: SCOPE,
        },
        201,
      )
    } catch (e) {
      return failed(c, e)
    }
  })

  /** Checks the request again on every step, because the form comes back through the browser. */
  const authorize = (
    c: Context,
    params: Params,
    then: (r: ReturnType<AssistantOAuth['readAuthorize']>) => Response,
  ) => {
    const redirectUri = oauth.redirectOf(params)
    if (redirectUri === undefined) return invalidPage(c)
    try {
      return then(oauth.readAuthorize(params, redirectUri, resource()))
    } catch (e) {
      if (!(e instanceof OAuthError)) throw e
      return back(c, redirectUri, { error: e.code, error_description: e.message, state: params.state })
    }
  }
  const back = (c: Context, redirectUri: string, answer: Params) => {
    const url = new URL(redirectUri)
    for (const [key, value] of Object.entries({ ...answer, iss: address() }))
      if (value !== undefined) url.searchParams.set(key, value)
    c.header('Referrer-Policy', 'no-referrer')
    return c.redirect(url.href, 303)
  }

  app.get('/oauth/authorize', (c) => {
    const params = c.req.query()
    return authorize(c, params, (r) => consentPage(c, params, r.redirectUri))
  })
  app.post('/oauth/authorize', async (c) => {
    const params: Params = Object.fromEntries(new URLSearchParams(await c.req.text()))
    return authorize(c, params, (r) => {
      if (params.decision === 'deny') return back(c, r.redirectUri, { error: 'access_denied', state: params.state })
      const code = oauth.approve(r, params.pitter_code ?? '', senderOf(c))
      if (code === undefined) return consentPage(c, params, r.redirectUri, true)
      return back(c, r.redirectUri, { code, state: params.state })
    })
  })

  app.post('/oauth/token', async (c) => {
    const params: Params = Object.fromEntries(new URLSearchParams(await c.req.text()))
    try {
      return c.json(oauth.token(params, resource()))
    } catch (e) {
      return wrong.allow(senderOf(c)) ? failed(c, e) : busy(c)
    }
  })
}

function failed(c: Context, e: unknown) {
  if (!(e instanceof OAuthError)) throw e
  return c.json({ error: e.code, error_description: e.message }, 400)
}

type Page = ReturnType<typeof html>

/** A page in the language of the browser. The text passed to `t` has its Korean line in packages/protocol/src/i18n. */
function page(c: Context, status: 200 | 400, body: (t: (en: string) => string) => Page, sendsTo = ''): Response {
  const korean = /^ko\b/i.test(c.req.header('accept-language') ?? '')
  const t = korean ? koreanText : (en: string) => en
  const nonce = randomBytes(16).toString('base64')
  // Browsers apply form-action to the redirect after the form too, so the address it goes to must be allowed.
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self' ${sendsTo}; base-uri 'none'; frame-ancestors 'none'`,
  )
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Frame-Options', 'DENY')
  return c.html(
    html`<!doctype html>
      <html lang="${korean ? 'ko' : 'en'}">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>${t('Connect to Pitter')}</title>
          <style nonce="${nonce}">
            :root {
              color-scheme: light dark;
            }
            body {
              font:
                16px/1.6 system-ui,
                sans-serif;
              max-width: 26rem;
              margin: 12vh auto;
              padding: 0 20px;
              word-break: keep-all;
              overflow-wrap: anywhere;
            }
            h1 {
              font-size: 1.4rem;
            }
            label,
            input {
              display: block;
              width: 100%;
              box-sizing: border-box;
            }
            input,
            button {
              font: inherit;
              padding: 10px 12px;
            }
            input {
              margin: 6px 0 16px;
              letter-spacing: 0.1em;
              text-transform: uppercase;
            }
            button {
              margin-right: 8px;
            }
          </style>
        </head>
        <body>
          <main>
            <h1>${t('Connect to Pitter')}</h1>
            ${body(t)}
          </main>
        </body>
      </html>`,
    status,
  ) as Response
}

const invalidPage = (c: Context) =>
  page(c, 400, (t) => html`<p>${t('This connection link does not work. Start again from the assistant.')}</p>`)

function consentPage(c: Context, params: Params, redirectUri: string, wrongCode = false): Response {
  const { host, origin } = new URL(redirectUri)
  return page(
    c,
    wrongCode ? 400 : 200,
    (t) => html`
      <p>
        ${t(`${host} asks to hand tasks to the bots in your Pitter project, read their replies and answer their questions.`)}
      </p>
      <p>${t('Enter a code only if you started this connection yourself. You can get the code in Pitter settings.')}</p>
      ${
        wrongCode
          ? html`<p role="alert">${t('The code is wrong or has expired. Get a new code in Pitter settings.')}</p>`
          : ''
      }
      <form method="post" action="/oauth/authorize">
        ${FIELDS.flatMap((name) => {
          const value = params[name]
          return value === undefined ? [] : [html`<input type="hidden" name="${name}" value="${value}" />`]
        })}
        <label for="pitter_code">${t('Code from Pitter')}</label>
        <input id="pitter_code" name="pitter_code" autocomplete="off" autocapitalize="characters" autofocus />
        <button type="submit">${t('Allow this access')}</button>
        <button type="submit" name="decision" value="deny">${t('Do not allow')}</button>
      </form>
    `,
    origin,
  )
}
