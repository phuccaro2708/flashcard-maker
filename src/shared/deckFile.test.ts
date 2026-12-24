import { describe, expect, it } from 'vitest'
import { serializeBackup, parseBackup } from './backup'
import { newId, type Card } from './cards'
import { deckFileName, parseDeckFile, serializeDeck } from './deckFile'

const deck = {
  name: 'Cells',
  cards: [
    { front: 'What makes energy?', back: 'Mitochondria' },
    { front: 'Plants use ____.', back: 'sunlight' },
  ],
}

describe('deck file', () => {
  it('returns the name and the cards in order', () => {
    expect(parseDeckFile(serializeDeck(deck))).toEqual({ ok: true, deck })
  })

  it('holds nothing but the name and the text of the cards', () => {
    const stored: Card[] = deck.cards.map((c) => ({
      ...c,
      id: newId(),
      deckId: newId(),
      createdAt: 1,
      updatedAt: 2,
      sourceQuote: 'From my notes.',
      sourceStatus: 'verified',
    }))
    expect(JSON.parse(serializeDeck({ name: deck.name, cards: stored }))).toEqual({
      format: 'flashcards-deck',
      version: 1,
      ...deck,
    })
  })

  it.each<[string, (text: string) => string]>([
    ['a cut-off file', (t) => t.slice(0, -5)],
    ['an empty answer', (t) => t.replace('Mitochondria', ' ')],
    ['a file with no cards', () => JSON.stringify({ format: 'flashcards-deck', version: 1, name: 'x', cards: [] })],
    ['another JSON file', () => '{"a":1}'],
    ['JSON that is not an object', () => 'null'],
  ])('refuses %s', (_, damage) => {
    expect(parseDeckFile(damage(serializeDeck(deck)))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('names a newer file and a full backup, and a backup screen names a deck file', () => {
    const newer = serializeDeck(deck).replace('"version":1', '"version":2')
    expect(parseDeckFile(newer)).toEqual({ ok: false, reason: 'newer' })
    const backup = serializeBackup({ decks: [], cards: [], cardStates: [], reviews: [] }, 0)
    expect(parseDeckFile(backup)).toEqual({ ok: false, reason: 'backup' })
    expect(parseBackup(serializeDeck(deck))).toEqual({ ok: false, reason: 'deck' })
  })

  it('makes a file name every system accepts', () => {
    expect(deckFileName('Biology: "cells" / 3?')).toBe('Biology cells 3.flashcards.json')
    expect(deckFileName('生物 Zoë')).toBe('生物 Zoë.flashcards.json')
    expect(deckFileName('../..')).toBe('deck.flashcards.json')
  })
})
