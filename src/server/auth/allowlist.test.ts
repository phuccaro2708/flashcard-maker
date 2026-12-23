import { describe, expect, it } from 'vitest'
import { isEmailAllowed, parseAllowlist } from './allowlist'

describe('email allowlist', () => {
  it('matches regardless of case and surrounding spaces', () => {
    expect(isEmailAllowed(' Me@Example.com ;you@example.com', 'me@example.COM ')).toBe(true)
    expect(isEmailAllowed('me@example.com,\nyou@example.com', 'you@example.com')).toBe(true)
  })

  it('denies everyone when the list is missing or empty', () => {
    expect(isEmailAllowed(undefined, 'me@example.com')).toBe(false)
    expect(isEmailAllowed('', 'me@example.com')).toBe(false)
    expect(isEmailAllowed(' , ', 'me@example.com')).toBe(false)
  })

  it('denies emails that only look similar', () => {
    const list = 'me@example.com'
    expect(isEmailAllowed(list, 'me@example.com.evil.test')).toBe(false)
    expect(isEmailAllowed(list, 'xme@example.com')).toBe(false)
    expect(isEmailAllowed(list, '')).toBe(false)
    expect(isEmailAllowed(list, null)).toBe(false)
  })

  it('ignores entries that are not emails', () => {
    expect([...parseAllowlist('me@example.com, nonsense')]).toEqual(['me@example.com'])
  })
})
