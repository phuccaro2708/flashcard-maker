# flashcard-maker

A flashcard web app: turn study material into cards, then review them on an FSRS schedule. Study data stays in the browser. Signing in, for allowed email addresses only, adds sync and AI card writing.

![A deck of four cards with its review and practice buttons](docs/screenshot.png)

Status: the planned features are finished. The app is not deployed yet.

## What it does
- **Make cards** by hand, or from pasted text, PDFs and text exports of Quizlet and Anki. "Copy prompt" uses the AI chat you already have. Signed in, AI also writes cards from notes, photos and scanned pages, and each card keeps the passage it came from.
- **Review** by flipping, multiple choice, typing or filling in blanks, on an FSRS schedule or as free practice. Voices on your device can read cards aloud.
- **Format** cards with `**bold**`, `*italic*`, `` `code` `` and math in LaTeX: `\(x^2\)` in a line, `$$x^2$$` on a line of its own.
- **Search** all cards on the device.
- **Keep and share:** back up everything to one file, or send a single deck as a file.

## Setup
Needs Node 24 or later.

```powershell
npm ci
```

```powershell
npm run dev
```

No Cloudflare account and no secrets are needed: the app runs in guest mode and says that sign-in is not set up. The "Missing required secrets" warning at start-up is expected then.

Before the first end-to-end run, download the browsers:

```powershell
npx playwright install chromium webkit
```

The end-to-end tests supply their own fake secrets and apply the local database migrations. If you have a `.dev.vars`, it is used instead, so it needs `AUTH_DEV_LOGIN=1` and `owner@example.com` among the allowed emails.

### Sign-in and sync (optional)
1. Copy `.dev.vars.example` to `.dev.vars`. Never commit it.
2. Fill in `BETTER_AUTH_SECRET` (a random string of at least 32 characters) and `ALLOWED_EMAILS` (comma separated; empty means nobody can sign in).
3. For the Google button, fill in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Without a Google client, `AUTH_DEV_LOGIN=1` allows a fake sign-in without a password through `POST /api/auth/dev/sign-in`. It answers on localhost and private network addresses, so anyone on your network who knows an allowed email can sign in if the app is reachable from there. It is off when `BETTER_AUTH_URL` points to a public address.
4. Create the local database before signing in:

```powershell
npx wrangler d1 migrations apply flashcard-maker --local
```

### Real AI (optional)
`npm run dev` does not connect to Workers AI, so AI requests answer with an error. To use real AI, log in to Cloudflare and start the app with `dev:ai`. Every call counts towards that account's allowance.

```powershell
npx wrangler login
```

```powershell
npm run dev:ai
```

## Self-hosting (not tested yet)
These steps have not been run from a clean account yet. Treat them as a checklist. You need a Cloudflare account and a Google OAuth client.

1. Log in: `npx wrangler login`.
2. Create the database with `npx wrangler d1 create flashcard-maker`, and add the returned `database_id` to the `d1_databases` entry in `wrangler.jsonc`.
3. Set `BETTER_AUTH_URL` in `wrangler.jsonc` to the address the app will have.
4. In the Google OAuth client, add the redirect URI `<app address>/api/auth/callback/google`.
5. Apply the migrations: `npx wrangler d1 migrations apply flashcard-maker --remote`.
6. Write the secrets to a file outside the repository, one `NAME=value` per line: `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS`, and `AUTH_DEV_LOGIN=0`.
7. Build and deploy: `npm run build`, then `npx wrangler deploy --secrets-file <path to that file>`. A first deploy without the secrets fails. Delete the file afterwards. Later changes go through `npx wrangler secret put <NAME>`.

AI requests count against your own account's Workers AI allowance.

### Updating a copy (not tested yet)
1. Export the database to a file outside the repository: `npx wrangler d1 export flashcard-maker --remote --output <path>`. It contains email addresses and sign-in tokens, so keep it private.
2. Get the new version, then run `npm ci`.
3. Apply new migrations **before** deploying: `npx wrangler d1 migrations apply flashcard-maker --remote`. They only add to the database, so the old version keeps working in the meantime.
4. Run `npm run build`, then `npx wrangler deploy`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Run the app locally, without AI |
| `npm run dev:ai` | The same with real Workers AI. Needs a Cloudflare login |
| `npm run check` | Typecheck, lint and unit tests |
| `npm run build` | Build the production bundle into `dist/` |
| `npm run test:e2e` | Build, then test in real browser engines |
| `npm run types` | Regenerate `worker-configuration.d.ts` after editing `wrangler.jsonc`. Commit the result |

## Maintenance
One person maintains this project in spare time. Expect security fixes and dependency updates, without a schedule. New features are not promised. You are welcome to fork it.

## License
[MIT](LICENSE). The licenses of the packages that ship with the app are served at `/third-party-licenses.txt`. To report a vulnerability, see [SECURITY](SECURITY.md).
