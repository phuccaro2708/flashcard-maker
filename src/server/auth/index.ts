import { betterAuth } from 'better-auth'
import { isEmailAllowed } from './allowlist'
import { devLogin, isLocalHost } from './dev-login'

// better-auth is built per request from the Worker's env; it is not created at module top, so other routes do not depend on the secrets.
// Sign-in is Google only, emails in ALLOWED_EMAILS only. Checked in three places: before creating a user,
// before creating a session, and on every request that needs sign-in (requireUser in require-user.ts).

/**
 * False when the secrets are missing or empty, as in a fresh clone or a `.dev.vars` copied without filling it in.
 * Callers answer "sign-in is not set up" before touching the database, and nothing is logged.
 */
export function isSignInConfigured(env: Env): boolean {
  const google = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
  return Boolean(env.BETTER_AUTH_SECRET) && (google || env.AUTH_DEV_LOGIN === '1')
}

export function createAuth(env: Env, request: Request) {
  if (!env.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET is not set')
  const requestUrl = new URL(request.url)
  // In production, do not let the OAuth redirect URL and trusted origins follow the Host header.
  if (!env.BETTER_AUTH_URL && !isLocalHost(requestUrl.hostname)) throw new Error('BETTER_AUTH_URL is not set')
  const baseURL = env.BETTER_AUTH_URL || requestUrl.origin
  const allowed = (email: string | null | undefined, verified: boolean) =>
    verified && isEmailAllowed(env.ALLOWED_EMAILS, email)

  return betterAuth({
    appName: 'Flashcard Maker',
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    telemetry: { enabled: false },
    socialProviders: {
      google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
    },
    user: { additionalFields: { timezone: { type: 'string', required: false, input: false } } },
    // Errors in the Google flow (including a disallowed email) return to the home page with ?error=…
    onAPIError: { errorURL: '/' },
    advanced: {
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      // Secure cookies only over https; over http on a home network, the browser would drop a Secure cookie.
      useSecureCookies: baseURL.startsWith('https://'),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => allowed(user.email, user.emailVerified),
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            const user = await ctx?.context.internalAdapter.findUserById(session.userId)
            return allowed(user?.email, user?.emailVerified ?? false)
          },
        },
      },
    },
    plugins: env.AUTH_DEV_LOGIN === '1' && isLocalOrigin(baseURL) ? [devLogin()] : [],
  })
}

function isLocalOrigin(origin: string): boolean {
  try {
    return isLocalHost(new URL(origin).hostname)
  } catch {
    return false
  }
}
