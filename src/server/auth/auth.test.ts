import { env } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiErrorSchema, meSchema } from '../../shared/api'
import { newId } from '../../shared/cards'
import app from '../index'

// Test bindings (vitest.config.ts): ALLOWED_EMAILS = "Owner@Example.com, second@example.com", AUTH_DEV_LOGIN = "1".
const ORIGIN = 'http://localhost'

afterEach(() => vi.restoreAllMocks())

function devSignIn(email: string, overrides: Partial<Env> = {}, origin = ORIGIN) {
  return app.request(
    `${origin}/api/auth/dev/sign-in`,
    { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email }) },
    { ...env, ...overrides },
  )
}

/** Session cookie taken from Set-Cookie, sent back the way a browser does. */
function cookieOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
}

function me(cookie: string | null, overrides: Partial<Env> = {}) {
  return app.request(`${ORIGIN}/api/me`, { headers: cookie ? { cookie } : {} }, { ...env, ...overrides })
}

async function userRows(email: string): Promise<number> {
  const row = await env.DB.prepare('SELECT count(*) AS n FROM "user" WHERE email = ?').bind(email).first<{ n: number }>()
  return row?.n ?? 0
}

describe('a server with no sign-in secrets', () => {
  // A fresh clone: no `.dev.vars`, and possibly no local database migration yet.
  const none: Partial<Env> = { BETTER_AUTH_SECRET: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', AUTH_DEV_LOGIN: '' }

  it.each(['/api/me', '/api/sync', '/api/ai/status', '/api/auth/get-session'])(
    'answers %s with "not set up" and logs nothing',
    async (path) => {
      const log = vi.spyOn(console, 'error')
      const res = await app.request(`${ORIGIN}${path}`, {}, { ...env, ...none })
      expect(res.status).toBe(401)
      expect(apiErrorSchema.parse(await res.json()).error).toBe('sign_in_not_configured')
      expect(log).not.toHaveBeenCalled()
    },
  )

  it('treats a secret without any way to sign in as not set up', async () => {
    const res = await me(null, { ...none, BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET })
    expect(apiErrorSchema.parse(await res.json()).error).toBe('sign_in_not_configured')
  })

  it('still says "unauthorized" to a signed-out visitor when set up', async () => {
    const res = await me(null)
    expect(apiErrorSchema.parse(await res.json()).error).toBe('unauthorized')
  })
})

describe('sign-in allowlist (checked on the server)', () => {
  it('lets an allowed email sign in and read /api/me', async () => {
    const res = await devSignIn('owner@example.com')
    expect(res.status).toBe(200)
    const cookie = cookieOf(res)
    expect(cookie).toContain('session_token')

    const who = await me(cookie)
    expect(who.status).toBe(200)
    expect(meSchema.parse(await who.json())).toMatchObject({ email: 'owner@example.com' })
  })

  it('matches the allowlist regardless of case and spaces', async () => {
    const res = await devSignIn('  SECOND@example.COM ')
    expect(res.status).toBe(200)
    expect((await me(cookieOf(res))).status).toBe(200)
  })

  it('refuses another account and never stores it', async () => {
    const email = `stranger-${newId()}@example.com`
    const res = await devSignIn(email)
    expect(res.status).toBe(403)
    expect(cookieOf(res)).not.toContain('session_token=')
    expect(await userRows(email)).toBe(0)
  })

  it('refuses everyone when ALLOWED_EMAILS is empty', async () => {
    const res = await devSignIn('owner@example.com', { ALLOWED_EMAILS: '' })
    expect(res.status).toBe(403)
    expect(cookieOf(res)).not.toContain('session_token=')
  })

  it('cuts off an open session once the email leaves the list', async () => {
    const cookie = cookieOf(await devSignIn('second@example.com'))
    expect((await me(cookie)).status).toBe(200)

    const res = await me(cookie, { ALLOWED_EMAILS: 'owner@example.com' })
    expect(res.status).toBe(403)
    expect(apiErrorSchema.parse(await res.json())).toEqual({ error: 'forbidden' })
  })

  it('stops a removed user from starting a new session', async () => {
    await devSignIn('second@example.com')
    const res = await devSignIn('second@example.com', { ALLOWED_EMAILS: 'owner@example.com' })
    expect(res.status).toBe(403)
    expect(cookieOf(res)).not.toContain('session_token=')
  })

  it('answers 401 without a session and with a forged cookie', async () => {
    expect((await me(null)).status).toBe(401)
    const forged = await me('better-auth.session_token=forged.value')
    expect(forged.status).toBe(401)
    expect(apiErrorSchema.parse(await forged.json())).toEqual({ error: 'unauthorized' })
  })
})

describe('dev sign-in route', () => {
  it('does not exist when AUTH_DEV_LOGIN is not "1"', async () => {
    const res = await devSignIn('owner@example.com', { AUTH_DEV_LOGIN: '0' })
    expect(res.status).toBe(404)
    expect(cookieOf(res)).toBe('')
  })

  it('refuses requests to a public host even when enabled', async () => {
    const site = 'https://flashcards.example.com'
    const res = await devSignIn('owner@example.com', { BETTER_AUTH_URL: site }, site)
    expect(res.status).toBe(404)
    expect(cookieOf(res)).toBe('')
  })

  it('refuses localhost requests when BETTER_AUTH_URL is a public origin', async () => {
    const site = 'https://flashcards.example.com'
    const res = await devSignIn('owner@example.com', { BETTER_AUTH_URL: site }, ORIGIN)
    expect(res.status).toBe(404)
    expect(cookieOf(res)).toBe('')
  })
})

describe('auth config', () => {
  it('refuses to run on a public host without BETTER_AUTH_URL', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await devSignIn('owner@example.com', {}, 'https://flashcards.example.com')
    expect(res.status).toBe(500)
    expect(cookieOf(res)).toBe('')
  })

  it('marks the session cookie Secure only over https', async () => {
    const site = 'https://flashcards.example.com'
    const local = await devSignIn('owner@example.com')
    expect(local.headers.getSetCookie().join('\n')).not.toMatch(/;\s*Secure/i)
    // Dev sign-in is blocked on a public host, so check the state cookie of the Google flow.
    const google = await app.request(
      `${site}/api/auth/sign-in/social`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: site },
        body: JSON.stringify({ provider: 'google', callbackURL: '/' }),
      },
      { ...env, BETTER_AUTH_URL: site },
    )
    expect(google.status).toBe(200)
    expect(google.headers.getSetCookie().join('\n')).toMatch(/;\s*Secure/i)
  })

  it('validates the email', async () => {
    const res = await devSignIn('not-an-email')
    expect(res.status).toBe(400)
  })
})

describe('Google sign-in', () => {
  it('starts the OAuth redirect to Google', async () => {
    const res = await exports.default.fetch(`${ORIGIN}/api/auth/sign-in/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ provider: 'google', callbackURL: '/' }),
    })
    expect(res.status).toBe(200)
    const { url } = (await res.json()) as { url: string }
    expect(new URL(url).hostname).toBe('accounts.google.com')
    expect(new URL(url).searchParams.get('client_id')).toBe('test-client-id')
  })
})
