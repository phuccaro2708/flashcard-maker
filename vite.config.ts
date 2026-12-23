import { cpSync, writeFileSync } from 'node:fs'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { thirdPartyLicenses } from './scripts/licenses.ts'

// Chinese, Japanese and Korean character maps and scanned-image decoders for pdf.js; the browser loads only the files it needs.
for (const dir of ['cmaps', 'wasm']) cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, { recursive: true })
writeFileSync('public/third-party-licenses.txt', thirdPartyLicenses())

// The AI binding has no local version, and connecting it needs a Cloudflare login.
// It stays disconnected unless `--mode ai` (npm run dev:ai) asks for it. The build output keeps the binding.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), cloudflare({ remoteBindings: mode === 'ai' })],
}))
