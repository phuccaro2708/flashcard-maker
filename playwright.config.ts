import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://localhost:4173'

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } } },
    // Safari's browser engine. Only Chromium can create the sample PDF, so pdf.spec is skipped.
    { name: 'iphone', use: { ...devices['iPhone 13'] }, testIgnore: 'pdf.spec.ts' },
  ],
  // Test against the build, the same as what gets deployed.
  webServer: {
    command:
      'npx wrangler d1 migrations apply flashcard-maker --local && npm run build && npm run preview -- --port 4173 --strictPort',
    url: baseURL,
    // Fake values, only for this local server. A `.dev.vars` file, if there is one, is used instead.
    env: {
      BETTER_AUTH_SECRET: 'test-secret-only-for-e2e-0123456789abcdef',
      GOOGLE_CLIENT_ID: 'test-client-id',
      GOOGLE_CLIENT_SECRET: 'test-client-secret',
      ALLOWED_EMAILS: 'owner@example.com',
      AUTH_DEV_LOGIN: '1',
    },
    timeout: 120_000,
  },
})
