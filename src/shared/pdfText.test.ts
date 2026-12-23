import { describe, expect, it } from 'vitest'
import { formatPages, joinItems, joinPages } from './pdfText'

describe('joinPages', () => {
  it('joins pages, tidies spaces and reports pages without real text', () => {
    const result = joinPages(['Ti thể  tạo ra \t năng lượng.\n\n\n\nHết', '7', '', 'Ribosome tổng hợp protein.'], 5)
    expect(result.text).toBe('Ti thể tạo ra năng lượng.\n\nHết\n\nRibosome tổng hợp protein.')
    expect(result.pagesWithoutText).toEqual([6, 7])
  })

  it('composes Vietnamese accents and drops control characters', () => {
    const page = `Tế bào là đơn vị${String.fromCharCode(0, 2)} cơ bản`
    expect(joinPages([page.normalize('NFD')], 1).text).toBe('Tế bào là đơn vị cơ bản'.normalize('NFC'))
  })

  it('counts letters of every script', () => {
    expect(joinPages(['細胞は生命の基本単位であり、重要である'], 1).pagesWithoutText).toEqual([])
  })
})

it('formatPages shortens runs of pages', () => {
  expect(formatPages([1, 2, 3, 7, 9, 10])).toBe('1–3, 7, 9–10')
  expect(formatPages([])).toBe('')
})

describe('running headers and footers', () => {
  const page = (n: number, body: string) => `Biology 101 page ${n}\n${body}\nhttps://example.com/${n}`

  it('are removed when they repeat on most pages', () => {
    const bodies = ['Cells are the unit of life.', 'Mitochondria make energy.', 'Plants use sunlight.']
    expect(joinPages(bodies.map((b, i) => page(i + 1, b)), 1).text).toBe(bodies.join('\n\n'))
  })

  it('a title repeated on some slides stays', () => {
    const bodies = [
      'Reason comes before experience.',
      'Descartes doubts his senses.',
      'Locke disagrees with that.',
      'Hume goes further than Locke.',
      'Kant joins both of the views.',
      'Later thinkers moved on again.',
    ]
    const { text } = joinPages(bodies.map((b, i) => (i < 3 ? `RATIONALISM\n${b}` : b)), 1)
    expect(text.match(/RATIONALISM/g)).toHaveLength(3)
  })

  it('two pages are too few to tell', () => {
    const { text } = joinPages([page(1, 'Cells are the unit of life.'), page(2, 'Plants use sunlight.')], 1)
    expect(text).toContain('Biology 101')
  })
})

describe('joinItems', () => {
  const item = (str: string, x: number, y: number, height: number, width: number, hasEOL = false) => ({
    str,
    hasEOL,
    width,
    height,
    transform: [height, 0, 0, height, x, y],
  })

  it('puts a subscript that comes later in the list back after its letters', () => {
    // Coordinates taken from a real PDF.
    const items = [
      item('CO', 203, 636, 10, 15),
      item(' ', 218, 636, 0, 9),
      item('equivalent', 225, 636, 10, 50, true),
      item('1', 196, 640, 7, 4),
      item('2', 218, 635, 7, 4),
    ]
    expect(joinItems(items)).toBe('CO2 equivalent\n1')
  })

  it('leaves superscripts, ordinary numbers and other items alone', () => {
    const items = [
      { type: 'beginMarkedContent' },
      item('10 m', 0, 100, 10, 20),
      item('2', 20, 104, 6, 4),
      item('3', 60, 100, 10, 5),
    ]
    expect(joinItems(items)).toBe('10 m23')
  })
})
