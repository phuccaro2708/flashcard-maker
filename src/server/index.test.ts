import { env } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { DrizzleQueryError } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiErrorSchema, healthSchema } from '../shared/api'
import app from './index'

afterEach(() => vi.restoreAllMocks())

function expectSecurityHeaders(res: Response) {
  expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'")
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
}

describe('API', () => {
  it.each<[number, string, RequestInit]>([
    [200, '/api/health', {}],
    [200, '/api/auth/get-session', {}],
    [401, '/api/me', {}],
    [403, '/api/sync/push', { method: 'POST', headers: { origin: 'http://evil.example' } }],
    [404, '/api/nope', {}],
  ])('sends the security headers with a %i from %s', async (status, path, init) => {
    const res = await app.request(`http://localhost${path}`, init, env)
    expect(res.status).toBe(status)
    expectSecurityHeaders(res)
  })

  it('reports healthy when D1 answers', async () => {
    const res = await exports.default.fetch('https://example.com/api/health')
    expect(res.status).toBe(200)
    expect(healthSchema.parse(await res.json())).toEqual({ status: 'ok' })
  })

  it('lets a write through from the origin being browsed or the configured origin, and blocks others', async () => {
    // No session: passing the CSRF layer gives requireUser's 401, being blocked gives 403.
    const push = (origin: string, BETTER_AUTH_URL: string) =>
      app.request(
        'http://10.1.2.3/api/sync/push',
        { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' },
        { ...env, BETTER_AUTH_URL },
      )
    expect((await push('http://10.1.2.3', 'http://localhost:4173')).status).toBe(401)
    expect((await push('http://localhost:4173', 'http://localhost:4173')).status).toBe(401)
    expect((await push('http://evil.example', 'http://localhost:4173')).status).toBe(403)
    expect((await push('http://10.1.2.3:3000', '')).status).toBe(403)
  })

  it('returns a JSON 404 for an unknown API route', async () => {
    const res = await exports.default.fetch('https://example.com/api/nope')
    expect(res.status).toBe(404)
    expect(apiErrorSchema.parse(await res.json())).toEqual({ error: 'not_found' })
  })

  it('hides query parameters from the response and the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const brokenEnv = {
      get DB(): D1Database {
        throw new DrizzleQueryError('insert ?', ['private note'], new Error('D1 is down'))
      },
    }
    const res = await app.request('/api/health', {}, brokenEnv)

    expect(res.status).toBe(500)
    expectSecurityHeaders(res)
    expect(await res.json()).toEqual({ error: 'internal_error' })
    expect(log).toHaveBeenCalledWith('Unhandled error:', 'D1 is down')
    expect(JSON.stringify(log.mock.calls)).not.toContain('private note')
  })
})
