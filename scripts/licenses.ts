// Collects the license texts of everything that ships with the app. vite.config.ts writes the result into
// public/, so every build serves it at /third-party-licenses.txt.
import { existsSync, readdirSync, readFileSync } from 'node:fs'

interface LockPackage {
  version?: string
  license?: string
  dev?: boolean
  devOptional?: boolean
  optional?: boolean
}

/** Development dependencies whose code still ends up in the build: the base CSS and the module preload helper. */
const ALSO_SHIPPED = ['node_modules/tailwindcss', 'node_modules/vite']

const readJson = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T

function licenseTexts(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => /^(licen[sc]e|copying|notice)/i.test(name))
    .sort()
    .map((name) => {
      // Vite appends the licenses of its own build-time dependencies, which do not ship.
      const text = readFileSync(`${dir}/${name}`, 'utf8').split('# Licenses of bundled dependencies')[0]!
      return text.trim()
    })
}

/**
 * pdfjs-dist carries core-js inside its own files, so neither the lockfile nor node_modules shows it.
 * core-js uses the MIT license; the permission text is the same as in this repository's LICENSE.
 */
function coreJs(): string {
  const source = readFileSync('node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'utf8')
  const copyright = /copyright: '© ([^']*Denis Pushkarev[^']*)'/.exec(source)?.[1]
  const version = /core-js\/blob\/v([\d.]+)\/LICENSE/.exec(source)?.[1]
  const permission = readFileSync('LICENSE', 'utf8').split(/^Copyright .*$/m)[1]
  if (!copyright || !version || !permission) throw new Error('Cannot build the core-js license notice')
  return `core-js ${version} (MIT), part of pdfjs-dist\n\nCopyright (c) ${copyright}\n\n${permission.trim()}`
}

export function thirdPartyLicenses(): string {
  const { packages } = readJson<{ packages: Record<string, LockPackage> }>('package-lock.json')
  const shipped = Object.keys(packages)
    .filter((path) => {
      const p = packages[path]!
      // Optional packages here are platform binaries of build tools.
      return path !== '' && !p.dev && !p.devOptional && !p.optional
    })
    .concat(ALSO_SHIPPED)
    .sort()

  // For a package that declares Apache-2.0 without including the text.
  const apache = licenseTexts('node_modules/dexie').find((text) => text.includes('Apache License'))

  const sections = shipped.map((path) => {
    const { version, license } = packages[path]!
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    let texts = licenseTexts(path)
    if (!texts.length && license === 'Apache-2.0' && apache) texts = [apache]
    if (!texts.length) throw new Error(`No license text for ${name}`)
    return `${name} ${version} (${license})\n\n${texts.join('\n\n')}`
  })

  sections.push(coreJs())

  const intro =
    'Third-party software shipped with Flashcard Maker.\n' +
    'The pdf.js character maps and image decoders keep their own licenses under /pdfjs/.'
  return `${[intro, ...sections].join(`\n\n${'-'.repeat(72)}\n\n`)}\n`
}
