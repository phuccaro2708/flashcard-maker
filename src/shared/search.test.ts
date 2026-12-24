import { describe, expect, it } from 'vitest'
import { indexCards, searchCards } from './search'

const card = (front: string, back: string) => ({ front, back })
const find = (query: string, ...cards: { front: string; back: string }[]) =>
  searchCards(indexCards(cards), query).map((c) => c.front)

describe('search', () => {
  it('looks at both sides and ignores case', () => {
    const cards = [card('Capital of France', 'Paris'), card('Capital of Japan', 'Tokyo')]
    expect(find('PARIS', ...cards)).toEqual(['Capital of France'])
    expect(find('capital', ...cards)).toEqual(['Capital of France', 'Capital of Japan'])
  })

  it('needs every word, in any order and on either side', () => {
    const cards = [card('Capital of France', 'Paris'), card('Capital of Japan', 'Tokyo')]
    expect(find('paris capital', ...cards)).toEqual(['Capital of France'])
    expect(find('paris tokyo', ...cards)).toEqual([])
  })

  it('ignores the Unicode form', () => {
    expect(find('bàn'.normalize('NFD'), card('bàn'.normalize('NFC'), 'x'))).toHaveLength(1)
    expect(find('bàn'.normalize('NFC'), card('bàn'.normalize('NFD'), 'x'))).toHaveLength(1)
    expect(find('h2o', card('H₂O', 'water'))).toHaveLength(1)
  })

  it('finds words with marks from a word without them, but not the other way round', () => {
    const cards = [card('bàn', 'table'), card('bán', 'sell'), card('ban', 'forbid'), card('đá', 'stone')]
    expect(find('ban', ...cards)).toEqual(['bàn', 'bán', 'ban'])
    expect(find('bàn', ...cards)).toEqual(['bàn'])
    expect(find('da', ...cards)).toEqual(['đá'])
    expect(find('đa', ...cards)).toEqual([])
  })

  it('decides about marks for each word on its own', () => {
    const cards = [card('cà phê', 'coffee'), card('ca phê', 'x')]
    expect(find('cà phe', ...cards)).toEqual(['cà phê'])
  })

  it('keeps whole Korean syllables', () => {
    expect(find('가', card('각', 'x'), card('가방', 'bag'))).toEqual(['가방'])
  })

  it('takes symbols literally and matches nothing for an empty query', () => {
    expect(find('.*', card('a.*b', 'x'), card('ab', 'x'))).toEqual(['a.*b'])
    expect(find('  ', card('a', 'b'))).toEqual([])
  })
})
