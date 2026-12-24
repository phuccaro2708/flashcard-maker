import { describe, expect, it } from 'vitest'
import type { CardInput } from './cards'
import { clozeCards, isInsideHidden } from './cloze'
import { buildQuestion, seededRandom, type PreferredMode } from './question'

const card = (front: string, back: string): CardInput => ({ front, back })
const capitals = [
  card('France', 'Paris'),
  card('Japan', 'Tokyo'),
  card('Vietnam', 'Hà Nội'),
  card('Peru', 'Lima'),
  card('Kenya', 'Nairobi'),
]
const ask = (c: CardInput, deck: CardInput[], mode: PreferredMode, seed = 1) =>
  buildQuestion(c, deck, mode, seededRandom(seed))

describe('buildQuestion', () => {
  it('offers the right answer among 4 different ones, in varying positions', () => {
    const positions = new Set<number>()
    for (let seed = 0; seed < 40; seed++) {
      const q = ask(capitals[0]!, capitals, 'choice', seed)
      if (q.mode !== 'choice') throw new Error('expected multiple choice')
      expect(new Set(q.options).size).toBe(4)
      positions.add(q.options.indexOf('Paris'))
    }
    expect([...positions].sort()).toEqual([0, 1, 2, 3])
  })

  it('never offers an option that is also right or looks the same', () => {
    const deck = [
      card('A vowel', 'a'),
      card('a vowel', 'e'),
      card('x', 'A.'),
      card('y', 'b'),
      card('z', 'c'),
      card('w', 'd'),
    ]
    for (let seed = 0; seed < 20; seed++) {
      const q = ask(deck[0]!, deck, 'choice', seed)
      expect(q.mode === 'choice' && [...q.options].sort()).toEqual(['a', 'b', 'c', 'd'])
    }
  })

  it.each([1, 2, 3])('falls back to flipping in a deck of %i cards', (size) => {
    expect(ask(capitals[0]!, capitals.slice(0, size), 'choice')).toEqual({ mode: 'flip' })
    for (let seed = 0; seed < 20; seed++) {
      expect(ask(capitals[0]!, capitals.slice(0, size), 'mixed', seed).mode).not.toBe('choice')
    }
  })

  it('asks a fill-in card by typing, never as multiple choice', () => {
    const [gap] = clozeCards('The {{heart}} pumps blood.')
    expect(ask(gap!, [gap!, ...capitals], 'choice')).toEqual({ mode: 'type' })
    expect(ask(gap!, [gap!, ...capitals], 'flip')).toEqual({ mode: 'flip' })
  })

  it('does not ask to type long or multi-line answers', () => {
    expect(ask(card('q', 'x'.repeat(101)), [], 'type')).toEqual({ mode: 'flip' })
    expect(ask(card('q', 'a\nb'), [], 'type')).toEqual({ mode: 'flip' })
    expect(ask(card('q', 'a'), [], 'type')).toEqual({ mode: 'type' })
  })

  it('uses every type when mixed', () => {
    const modes = new Set(Array.from({ length: 40 }, (_, seed) => ask(capitals[0]!, capitals, 'mixed', seed).mode))
    expect([...modes].sort()).toEqual(['choice', 'flip', 'type'])
  })
})

describe('clozeCards', () => {
  it('makes one card for each hidden part', () => {
    expect(clozeCards('The {{heart}} pumps {{ blood }}.')).toEqual([
      { front: 'The ____ pumps blood.', back: 'heart' },
      { front: 'The heart pumps ____.', back: 'blood' },
    ])
  })

  it('reads Anki numbers and hints', () => {
    expect(clozeCards('{{c1::Paris::city}} is in {{c2::France}}')).toEqual([
      { front: '____ (city) is in France', back: 'Paris' },
      { front: 'Paris is in ____', back: 'France' },
    ])
  })

  it('keeps :: in an answer unless it uses the Anki syntax', () => {
    expect(clozeCards('Use {{std::vector}} here')).toEqual([{ front: 'Use ____ here', back: 'std::vector' }])
  })

  it.each([
    ['Half is {{\\(\\frac{1}{x^{2}}\\)}}.', 'Half is ____.', '\\(\\frac{1}{x^{2}}\\)'],
    ['$$\\frac{1}{ {{c1::x^{2}}} }$$', '$$\\frac{1}{ ____ }$$', '$$x^{2}$$'],
    ['\\(x^{{{c1::2}}}\\) is a square', '\\(x^{____}\\) is a square', '\\(2\\)'],
    ['\\(a\\) then {{c1::b}} then \\(c\\)', '\\(a\\) then ____ then \\(c\\)', 'b'],
    ['The set {{\\(\\{1\\}\\)}} is small', 'The set ____ is small', '\\(\\{1\\}\\)'],
    ['A lone brace: {{a{b}} end', 'A lone brace: ____ end', 'a{b'],
  ])('finds the end of a blank with braces in it: %s', (text, front, back) => {
    expect(clozeCards(text)).toEqual([{ front, back }])
  })

  it('never asks for math by typing', () => {
    const [card] = clozeCards('Half is {{\\(\\frac{1}{2}\\)}}.')
    for (const mode of ['type', 'choice', 'mixed'] as const) {
      expect(buildQuestion(card!, [card!], mode, () => 0.99).mode).toBe('flip')
    }
    const costs = { front: 'Price?', back: '$5 or $$$' }
    expect(buildQuestion(costs, [costs], 'type', () => 0).mode).toBe('type')
  })

  it('knows when a position is already hidden', () => {
    const text = 'a {{bcd}} e {{f}}'
    expect([0, 5, 10, 14].map((at) => isInsideHidden(text, at))).toEqual([false, true, false, true])
  })

  it('ignores text without hidden parts and empty ones', () => {
    expect(clozeCards('Nothing here')).toEqual([])
    expect(clozeCards('a {{ }} b {{')).toEqual([])
  })
})
