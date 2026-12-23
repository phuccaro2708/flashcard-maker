import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        // Runs in the real Workers environment (workerd) with a local D1, migrations applied.
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: './wrangler.jsonc' },
            // Tests must not call the real AI, and CI is not signed in to Cloudflare.
            remoteBindings: false,
            miniflare: {
              bindings: {
                TEST_MIGRATIONS: await readD1Migrations('src/server/db/migrations'),
                // Fake values used only in tests; .dev.vars is not read, so CI on another machine can run.
                BETTER_AUTH_SECRET: 'test-secret-only-for-vitest-0123456789abcdef',
                GOOGLE_CLIENT_ID: 'test-client-id',
                GOOGLE_CLIENT_SECRET: 'test-client-secret',
                ALLOWED_EMAILS: 'Owner@Example.com, second@example.com',
                AUTH_DEV_LOGIN: '1',
              },
            },
          })),
        ],
        test: {
          name: 'server',
          include: ['src/server/**/*.test.ts'],
          setupFiles: ['src/server/test/apply-migrations.ts'],
        },
      },
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/{shared,client}/**/*.test.ts'],
        },
      },
    ],
  },
})
