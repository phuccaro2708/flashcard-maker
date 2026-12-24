import type { CardInput } from './cards'

/** A fill-in-the-blank card is a normal card with this blank on the front and the hidden word on the back. */
export const BLANK = '____'

/** Accepts both {{word}} and the Anki syntax {{c1::word::hint}}. In "x^{{{c1::2}}}" the outer braces belong to the math. */
const OPENING = /\{\{(?!\{c\d+::)(c\d+::)?/g

export const hasAnkiCloze = (text: string) => /\{\{c\d+::/.test(text)
/** Whether this position is inside a {{ }} pair that is not closed yet. */
export const isInsideHidden = (text: string, at: number) =>
  text.lastIndexOf('{{', at - 1) > text.lastIndexOf('}}', at - 1)

export const isCloze = (card: CardInput) => card.front.includes(BLANK)

/**
 * Where the }} that closes a blank is, or -1. LaTeX ends with braces of its own, as in {{\frac{1}{x^{2}}}}, so the }}
 * that leaves every { closed is taken; without one, the first }}. Another {{ ends the search.
 */
function findClosing(text: string, from: number): number {
  let depth = 0
  let first = -1
  for (let i = from; i < text.length && !text.startsWith('{{', i); i++) {
    if (first >= 0 && text[i] === '\n') break
    const escaped = i > from && text[i - 1] === '\\'
    if (i > from && text.startsWith('}}', i)) {
      if (first < 0) first = i
      if (depth === 0 && !escaped) return i
    }
    if (escaped) continue
    if (text[i] === '{') depth++
    else if (text[i] === '}' && depth > 0) depth--
  }
  return first
}

/** The marks of the math that is open at this position, so an answer cut out of a formula is a formula too. */
function openMath(text: string, start: number, end: number): [string, string] {
  const before = text.slice(0, start)
  if (before.lastIndexOf('\\(') > before.lastIndexOf('\\)') && text.includes('\\)', end)) return ['\\(', '\\)']
  if (before.split('$$').length % 2 === 0 && text.includes('$$', end)) return ['$$', '$$']
  return ['', '']
}

function findHidden(text: string) {
  const parts: { start: number; end: number; answer: string; hint: string; back: string }[] = []
  OPENING.lastIndex = 0
  for (let m = OPENING.exec(text); m; m = OPENING.exec(text)) {
    const from = OPENING.lastIndex
    const close = findClosing(text, from)
    if (close < 0) {
      OPENING.lastIndex = m.index + 1
      continue
    }
    const content = text.slice(from, close)
    // Only the Anki syntax has hints; {{std::vector}} is a whole answer.
    const [answer = '', hint = ''] = (m[1] ? content.split('::') : [content]).map((s) => s.trim())
    const end = close + 2
    const [open, shut] = openMath(text, m.index, end)
    parts.push({ start: m.index, end, answer, hint, back: answer && open + answer + shut })
    OPENING.lastIndex = end
  }
  return parts
}

/** Each blank becomes one card; the others show their text normally. */
export function clozeCards(text: string): CardInput[] {
  const parts = findHidden(text)
  const render = (hidden: number) => {
    let out = ''
    let at = 0
    parts.forEach((p, i) => {
      out += text.slice(at, p.start)
      out += i !== hidden ? p.answer : p.hint ? `${BLANK} (${p.hint})` : BLANK
      at = p.end
    })
    return (out + text.slice(at)).trim()
  }
  return parts.flatMap((p, i) => (p.answer ? [{ front: render(i), back: p.back }] : []))
}
