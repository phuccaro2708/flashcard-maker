import { env } from 'cloudflare:test'
import { newId } from '../../shared/cards'

/** Creates a "user" row so that learning data has an owner (user_id foreign key, migration 0003). Returns the id. */
export async function createTestUser(id = newId()): Promise<string> {
  const now = new Date().toISOString()
  await env.DB.prepare(
    'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)',
  )
    .bind(id, 'Test', `${id}@test.invalid`, now, now)
    .run()
  return id
}
