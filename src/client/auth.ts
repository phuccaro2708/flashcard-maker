import { apiErrorSchema, meSchema, socialSignInSchema, type Me } from '../shared/api'

// Calls the better-auth API directly with fetch, to keep the better-auth client out of the build.

export type Account =
  | { status: 'signedIn'; me: Me }
  | { status: 'signedOut' }
  /** The server has no sign-in secrets. Never a reason to clear anything on this device. */
  | { status: 'notConfigured' }
  /** There is a session but the email is not on the allowed list. */
  | { status: 'forbidden' }
  /** Network down or server error: do not assume signed out. */
  | { status: 'unknown' }

export async function fetchAccount(): Promise<Account> {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin' })
    if (res.status === 401) {
      const body = apiErrorSchema.safeParse(await res.json().catch(() => null))
      const notConfigured = body.success && body.data.error === 'sign_in_not_configured'
      return { status: notConfigured ? 'notConfigured' : 'signedOut' }
    }
    if (res.status === 403) return { status: 'forbidden' }
    if (!res.ok) return { status: 'unknown' }
    return { status: 'signedIn', me: meSchema.parse(await res.json()) }
  } catch {
    return { status: 'unknown' }
  }
}

/** Goes to the Google sign-in page; when done, Google sends the user back to the home page. */
export async function signInWithGoogle(): Promise<void> {
  const res = await fetch('/api/auth/sign-in/social', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'google', callbackURL: '/' }),
  })
  if (!res.ok) throw new Error(`sign-in failed: ${res.status}`)
  window.location.assign(socialSignInSchema.parse(await res.json()).url)
}

export async function signOut(): Promise<void> {
  const res = await fetch('/api/auth/sign-out', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!res.ok) throw new Error(`sign-out failed: ${res.status}`)
}
