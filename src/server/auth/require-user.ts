import { createMiddleware } from 'hono/factory'
import type { ApiError } from '../../shared/api'
import { isEmailAllowed } from './allowlist'
import { createAuth, isSignInConfigured } from './index'

export type SignedInUser = { id: string; email: string; name: string }
export type AppEnv = { Bindings: Env; Variables: { user: SignedInUser } }

/**
 * For routes that need sign-in. The email allowlist is checked again on every request, so removing an email from ALLOWED_EMAILS
 * blocks even an open session.
 */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  // 401, not 5xx: nobody can be signed in here, and that is not a server fault.
  if (!isSignInConfigured(c.env)) return c.json<ApiError>({ error: 'sign_in_not_configured' }, 401)
  const session = await createAuth(c.env, c.req.raw).api.getSession({ headers: c.req.raw.headers })
  if (!session) return c.json<ApiError>({ error: 'unauthorized' }, 401)
  const { id, email, name, emailVerified } = session.user
  if (!emailVerified || !isEmailAllowed(c.env.ALLOWED_EMAILS, email)) {
    return c.json<ApiError>({ error: 'forbidden' }, 403)
  }
  c.set('user', { id, email, name })
  await next()
})
