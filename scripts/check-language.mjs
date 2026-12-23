// Finds Vietnamese in the files of this repository. Public files are written in English; the only exceptions are
// the lines of deliberate test data and examples listed in scripts/language-allowlist.json.
// Usage: `node scripts/check-language.mjs` (exit 1 on a new or stale line), `--write` to rebuild the list.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const LIST = 'scripts/language-allowlist.json'
// Letters with the marks Vietnamese uses; â, ê, é and the like also catch other languages, which is intended.
// Written with \u{…} so that this line is not itself reported.
const marked =
  /[\u{c0}-\u{c3}\u{c8}-\u{ca}\u{cc}\u{cd}\u{d2}-\u{d5}\u{d9}\u{da}\u{dd}\u{e0}-\u{e3}\u{e8}-\u{ea}\u{ec}\u{ed}\u{f2}-\u{f5}\u{f9}\u{fa}\u{fd}\u{102}\u{103}\u{110}\u{111}\u{128}\u{129}\u{168}\u{169}\u{1a0}\u{1a1}\u{1af}\u{1b0}\u{1ea0}-\u{1ef9}]/u

/** True also for text written as \uXXXX escapes. */
function isVietnamese(line) {
  const decoded = line.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  return marked.test(decoded.normalize('NFC'))
}

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\0')
  .filter((file) => file && file !== LIST)

const found = {}
for (const file of files) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    continue // Deleted but not yet staged.
  }
  if (text.includes('\0')) continue // Binary.
  const lines = text.split('\n').map((line) => line.trim()).filter(isVietnamese)
  if (lines.length) found[file] = lines
}

if (process.argv.includes('--write')) {
  writeFileSync(LIST, `${JSON.stringify(found, null, 2)}\n`)
  console.log(`Wrote ${LIST}`)
} else {
  const allowed = JSON.parse(readFileSync(LIST, 'utf8'))
  const problems = []
  for (const file of new Set([...Object.keys(found), ...Object.keys(allowed)])) {
    const left = [...(allowed[file] ?? [])]
    for (const line of found[file] ?? []) {
      const i = left.indexOf(line)
      if (i < 0) problems.push(`${file}: not on the list: ${line}`)
      else left.splice(i, 1)
    }
    for (const line of left) problems.push(`${file}: listed but gone: ${line}`)
  }
  for (const problem of problems) console.error(problem)
  console.log(problems.length ? `${problems.length} problem(s)` : 'No Vietnamese outside the listed test data.')
  process.exitCode = problems.length ? 1 : 0
}
