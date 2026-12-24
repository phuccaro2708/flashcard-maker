import { plainText } from './cardText'

export type AnswerResult = 'correct' | 'close' | 'wrong'

/** An answer shorter than this must be typed exactly. */
const MIN_LETTERS_FOR_TYPO = 6
/** A word shorter than this must be exactly right: "hepatitis B"/"C", "War I"/"II" mean different things. */
const MIN_WORD_FOR_TYPO = 5

/** Ignores formatting, case, extra whitespace, quote style and trailing punctuation. */
export function normalizeAnswer(text: string): string {
  const base = plainText(text)
    .normalize('NFC')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/−/g, '-')
    // H2O and H₂O are the same. Exponents are not: 10² differs from 102.
    .replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
  let end = base.length
  while (end > 0 && '.,;:!?…。、，！？'.includes(base[end - 1]!)) {
    // Factorial: 5!, n!, (n-1)!
    if (base[end - 1] === '!' && /(^|[^\p{L}])\p{L}$|[\d)]$/u.test(base.slice(0, end - 1))) break
    end--
  }
  // An answer made only of punctuation is kept as it is.
  return base.slice(0, end).trim() || base
}

export function checkAnswer(given: string, expected: string): AnswerResult {
  const a = normalizeAnswer(given)
  const b = normalizeAnswer(expected)
  if (a === b) return 'correct'
  // A wrong diacritic ("bàn"/"bán", "ano"/"año") changes the meaning; it is not a typo.
  if (withoutMarks(a) === withoutMarks(b)) return 'wrong'
  return allowsTypo(b) && isOneTypo([...a], [...b]) ? 'close' : 'wrong'
}

/** Expects lowercase text. */
export function withoutMarks(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
    .replace(/ı/g, 'i')
}

function allowsTypo(answer: string): boolean {
  const letters = answer.match(/\p{L}/gu) ?? []
  return letters.length >= MIN_LETTERS_FOR_TYPO && letters.every((c) => /\p{Script=Latin}/u.test(c))
}

/** Exactly one extra, missing or different character, and not a digit or a symbol (1945/1946, 5/-5). */
function isOneTypo(a: string[], b: string[]): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const changed = [...a.slice(start, endA), ...b.slice(start, endB)]
  if (endA - start > 1 || endB - start > 1 || !changed.every((c) => /[\p{L} ']/u.test(c))) return false
  // Only an extra or missing space, as in "icecream".
  if (changed.length === 1 && changed[0] === ' ') return true

  const inWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{M}']/u.test(c)
  let wordStart = start
  while (inWord(b[wordStart - 1])) wordStart--
  let wordEnd = endB
  while (inWord(b[wordEnd])) wordEnd++
  // The shorter word of the two sides, since the sides differ only in the part just found.
  return wordEnd - wordStart - Math.max(0, endB - endA) >= MIN_WORD_FOR_TYPO
}
