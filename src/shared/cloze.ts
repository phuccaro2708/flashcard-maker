import type { CardInput } from './cards'

/** A fill-in-the-blank card is a normal card with this blank on the front and the hidden word on the back. */
export const BLANK = '____'

/** Accepts both {{word}} and the Anki syntax {{c1::word::hint}}. */
const HIDDEN = /\{\{(c\d+::)?((?:(?!\{\{).)+?)\}\}/gs

export const hasAnkiCloze = (text: string) => /\{\{c\d+::/.test(text)
/** Whether this position is inside a {{ }} pair that is not closed yet. */
export const isInsideHidden = (text: string, at: number) =>
  text.lastIndexOf('{{', at - 1) > text.lastIndexOf('}}', at - 1)

export const isCloze = (card: CardInput) => card.front.includes(BLANK)

/** Each blank becomes one card; the others show their text normally. */
export function clozeCards(text: string): CardInput[] {
  const parts = [...text.matchAll(HIDDEN)].map((m) => {
    // Only the Anki syntax has hints; {{std::vector}} is a whole answer.
    const [answer = '', hint = ''] = m[1] ? m[2]!.split('::') : [m[2]!]
    return { start: m.index, end: m.index + m[0].length, answer: answer.trim(), hint: hint.trim() }
  })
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
  return parts.flatMap((p, i) => (p.answer ? [{ front: render(i), back: p.answer }] : []))
}
