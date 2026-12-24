import { DrizzleQueryError, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Hono } from 'hono'
import type { ApiError, Health, Me } from '../shared/api'
import { createAuth, isSignInConfigured } from './auth'
import { requireUser, type AppEnv } from './auth/require-user'
import { ai } from './routes/ai'
import { sync } from './routes/sync'

const app = new Hono<AppEnv>().basePath('/api')

/** Security headers for the API; `public/_headers` covers only the static files. Registered first, so every route gets them. */
app.use('*', async (c, next) => {
  await next()
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
  c.header('X-Content-Type-Options', 'nosniff')
})

app.get('/health', async (c) => {
  await drizzle(c.env.DB).run(sql`select 1`)
  return c.json<Health>({ status: 'ok' })
})

app.on(['GET', 'POST'], '/auth/*', (c) => {
  if (!isSignInConfigured(c.env)) return c.json<ApiError>({ error: 'sign_in_not_configured' }, 401)
  return createAuth(c.env, c.req.raw).handler(c.req.raw)
})

app.get('/me', requireUser, (c) => {
  const { email, name } = c.get('user')
  return c.json<Me>({ email, name })
})

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Blocks same-site CSRF (another port on localhost/LAN or another subdomain) for every data-changing route outside better-auth. */
app.use('*', async (c, next) => {
  if (!MUTATING_METHODS.has(c.req.method) || c.req.path.startsWith('/api/auth/')) return next()
  const fetchSite = c.req.header('sec-fetch-site')?.toLowerCase()
  if (fetchSite === 'cross-site' || fetchSite === 'same-site') {
    return c.json<ApiError>({ error: 'forbidden' }, 403)
  }
  // Origin must be the address being browsed, or the app's official address (BETTER_AUTH_URL). Comparing only with
  // BETTER_AUTH_URL would give 403 on every sync when the app is opened by a home network IP or a secondary domain.
  const origin = c.req.header('origin')
  if (origin && origin !== new URL(c.req.url).origin && origin !== configuredOrigin(c.env.BETTER_AUTH_URL)) {
    return c.json<ApiError>({ error: 'forbidden' }, 403)
  }
  return next()
})

function configuredOrigin(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).origin : undefined
  } catch {
    return undefined
  }
}

app.route('/', sync)
app.route('/', ai)

app.notFound((c) => c.json<ApiError>({ error: 'not_found' }, 404))

app.onError((err, c) => {
  // DrizzleQueryError.message contains SQL parameters; take only err.cause (the SQLite error). For other errors log only the name, so document content/emails do not leak.
  const detail = err instanceof DrizzleQueryError ? (err.cause?.message ?? err.name) : err.name
  console.error('Unhandled error:', detail)
  return c.json<ApiError>({ error: 'internal_error' }, 500)
})

export default app
