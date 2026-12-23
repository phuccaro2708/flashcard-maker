import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { z } from 'zod'

// Dev sign-in for local machines and tests, when there is no real Google OAuth client yet.
// Loaded only when AUTH_DEV_LOGIN = "1" (see auth/index.ts), and accepts only requests to localhost or a home network IP.
// Creates the user and session through better-auth's internalAdapter, so the email allowlist hook still runs.

const bodySchema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) })

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/

export function isLocalHost(hostname: string): boolean {
  return LOCAL_HOST.test(hostname)
}

export const devLogin = () =>
  ({
    id: 'dev-login',
    endpoints: {
      devSignIn: createAuthEndpoint('/dev/sign-in', { method: 'POST', body: bodySchema }, async (ctx) => {
        const url = ctx.request ? new URL(ctx.request.url) : null
        if (!url || !isLocalHost(url.hostname)) throw new APIError('NOT_FOUND')

        const { email } = ctx.body
        const { internalAdapter } = ctx.context
        // When the hook returns false, better-auth returns null instead of throwing.
        const user =
          (await internalAdapter.findUserByEmail(email))?.user ??
          ((await internalAdapter.createUser(
            { email, name: email.split('@')[0] ?? email, emailVerified: true },
            { method: 'dev-login' },
          )) as Awaited<ReturnType<typeof internalAdapter.createUser>> | null)
        if (!user) throw new APIError('FORBIDDEN')
        const session = (await internalAdapter.createSession(user.id)) as Awaited<
          ReturnType<typeof internalAdapter.createSession>
        > | null
        if (!session) throw new APIError('FORBIDDEN')
        await setSessionCookie(ctx, { session, user })
        return ctx.json({ ok: true })
      }),
    },
  }) satisfies BetterAuthPlugin
