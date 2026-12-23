// Emails allowed to sign in. The value is in the Worker secret ALLOWED_EMAILS,
// not in the repo. If it is missing or empty, nobody gets in (fail closed).

/** Compare case-insensitively and trim surrounding spaces. */
function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** Splits a list separated by commas, semicolons or spaces. */
export function parseAllowlist(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(/[\s,;]+/)
      .map(normalizeEmail)
      .filter((e) => e.includes('@')),
  )
}

export function isEmailAllowed(raw: string | undefined, email: string | null | undefined): boolean {
  if (!email) return false
  return parseAllowlist(raw).has(normalizeEmail(email))
}
