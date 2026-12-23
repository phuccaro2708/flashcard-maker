import { applyD1Migrations, env } from 'cloudflare:test'

// Applies migrations to the test D1 before each test file. Already applied ones are skipped.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
