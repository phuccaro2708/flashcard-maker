import { expect, it } from 'vitest'
import { apiErrorSchema } from './api'

it('rejects an error code the client does not know', () => {
  expect(apiErrorSchema.safeParse({ error: 'something_else' }).success).toBe(false)
})
