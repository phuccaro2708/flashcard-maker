import { describe, expect, it } from 'vitest'
import { keepSource, withText } from './cards'

const plain = { front: 'Q', back: 'A' }
const quoted = { ...plain, sourceQuote: 'The passage.', sourceStatus: 'verified' as const }

describe('the source of a card', () => {
  it('stops being verified when either side changes', () => {
    expect(withText(quoted, { front: 'Q2', back: 'A' })).toEqual({ ...quoted, front: 'Q2', sourceStatus: 'edited' })
    expect(withText(quoted, { front: 'Q', back: 'A2' })).toEqual({ ...quoted, back: 'A2', sourceStatus: 'edited' })
  })

  it('is left alone when a card is saved unchanged, or never had one', () => {
    expect(withText(quoted, plain)).toEqual(quoted)
    expect(withText(plain, { front: 'Q2', back: 'A' })).toEqual({ front: 'Q2', back: 'A' })
  })

  it('survives an older row that does not know about sources', () => {
    expect(keepSource(plain, quoted)).toEqual(quoted)
    expect(keepSource({ front: 'Q2', back: 'A' }, quoted)).toEqual({ ...quoted, front: 'Q2', sourceStatus: 'edited' })
    expect(keepSource(plain, plain)).toEqual(plain)
    expect(keepSource(plain, undefined)).toEqual(plain)
  })

  it('is replaced by a row that brings its own, even "none"', () => {
    const other = { ...plain, sourceQuote: 'Another.', sourceStatus: 'not_found' as const }
    expect(keepSource(other, quoted)).toEqual(other)
    const none = { ...plain, sourceQuote: null, sourceStatus: null }
    expect(keepSource(none, quoted)).toEqual(none)
  })
})
