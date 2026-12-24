import { withoutMarks } from './answer'
import type { CardInput } from './cards'
import { plainText } from './cardText'

// Search over every card on the device. The rule: a card matches when each word of the query is somewhere on either
// side. Case and Unicode form never matter. A word typed without marks also finds words with them ("ban" finds "bàn",
// "bán" and "ban", "d" finds "đ"), but a word typed with marks finds only that spelling, because in Vietnamese the
// marks make it another word.

export interface Indexed<T> {
  item: T
  exact: string
  plain: string
}

/** NFKC, so that H₂O is found by "h2o" and full-width letters by normal ones. */
const fold = (text: string) => text.normalize('NFKC').replace(/[‘’]/g, "'").toLowerCase()

/** Composed again, or the Korean syllable "가" would be found inside "각". */
const bare = (text: string) => withoutMarks(text).normalize('NFC')

/** The slow part, done once for all cards; searching is then only substring checks. */
export function indexCards<T extends CardInput>(cards: T[]): Indexed<T>[] {
  return cards.map((item) => {
    // A word has no line break, so it cannot match across the two sides.
    const exact = fold(`${plainText(item.front)}\n${plainText(item.back)}`)
    return { item, exact, plain: bare(exact) }
  })
}

/** The matching cards, in the order given. An empty query matches nothing. */
export function searchCards<T>(index: Indexed<T>[], query: string): T[] {
  const words = fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({ word, side: bare(word) === word ? ('plain' as const) : ('exact' as const) }))
  if (words.length === 0) return []
  return index.filter((entry) => words.every(({ word, side }) => entry[side].includes(word))).map(({ item }) => item)
}
