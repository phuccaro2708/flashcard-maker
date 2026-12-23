import { describe, expect, it } from 'vitest'
import { cardsMessage, isQuoteInSource, MAX_AI_CARDS, parseAiCards } from './aiCards'
import { joinPages } from './pdfText'

const card = { front: 'Q', back: 'A', quote: 'some passage' }

describe('parseAiCards', () => {
  it('reads JSON, also inside a code fence', () => {
    expect(parseAiCards('```json\n' + JSON.stringify({ cards: [card] }) + '\n```')).toEqual({ cards: [card], invalid: 0 })
  })

  it('drops only the broken cards and counts them', () => {
    expect(parseAiCards(JSON.stringify({ cards: [card, { front: 'Q', back: '' }, 5] }))).toEqual({ cards: [card], invalid: 2 })
  })

  it('returns null for text that is not the expected JSON', () => {
    for (const answer of ['Sorry, I cannot.', '', '{"items":[]}']) expect(parseAiCards(answer)).toBeNull()
  })

  it('saves the good cards when one character of the JSON is wrong', () => {
    const good = JSON.stringify({ ...card, back: 'set {a, b}' })
    const saved = { ...card, back: 'set {a, b}' }
    expect(parseAiCards(`{"cards":[${good},${good}`)).toEqual({ cards: [saved, saved], invalid: 0 })
    expect(parseAiCards(`{"cards":[${good},{"front":"Q","back":"A",quote":"x"},${good}]}`)).toEqual({ cards: [saved, saved], invalid: 1 })
    expect(parseAiCards(`{"cards":[${good},{"front":"Q","back`)).toEqual({ cards: [saved], invalid: 1 })
  })

  it('keeps at most the card limit', () => {
    expect(parseAiCards(JSON.stringify({ cards: Array(MAX_AI_CARDS + 5).fill(card) }))?.cards).toHaveLength(MAX_AI_CARDS)
  })
})

describe('isQuoteInSource', () => {
  it('ignores line breaks, quote marks and composed or decomposed accents', () => {
    const source = 'Quang hợp là quá trình\nthực vật “tạo ra”  chất hữu cơ.'
    expect(isQuoteInSource('quá trình thực vật "tạo ra" chất hữu cơ'.normalize('NFD'), source)).toBe(true)
  })

  it('handles a hyphen at the end of a line both ways', () => {
    expect(isQuoteInSource('photosynthesis is', 'photo-\nsynthesis is')).toBe(true)
    expect(isQuoteInSource('a well-known fact', 'a well-\nknown fact')).toBe(true)
  })

  it('joins Japanese lines without a space', () => {
    expect(isQuoteInSource('光合成は植物が行う', '光合成は\n植物が行う')).toBe(true)
  })

  it('ignores bullets at the start of a line', () => {
    const source = '• Induction: to general claims\n• Deduction: to specific claims\n\uF0B4Light\n\uF0B4Speed'
    expect(isQuoteInSource('Induction: to general claims\nDeduction: to specific claims', source)).toBe(true)
    expect(isQuoteInSource('• Deduction: to specific claims Light Speed', source)).toBe(true)
  })

  it('rejects invented, reordered, shortened and trivially short quotes', () => {
    const source = 'The cell makes energy. Energy is stored as ATP in 2-3 steps.'
    for (const quote of ['The cell stores energy', 'Energy is stored. The cell makes energy.', 'The cell ... as ATP', 'in 23 steps', 'The']) {
      expect(isQuoteInSource(quote, source), quote).toBe(false)
    }
  })

  it('does not confuse Vietnamese words that differ only by tone', () => {
    expect(isQuoteInSource('cái bán học', 'cái bàn học')).toBe(false)
  })
})

describe('quotes from Vietnamese PDFs', () => {
  const header = (n: number) => `Sinh học 10 – Chương 2 trang ${n}`
  const footer = (n: number) => `https://example.com/bai?x=${n}`
  const bodies = [
    'Ti thể tạo ra năng lượng cho tế bào, và quá trình này cần',
    'oxy từ không khí. Lục lạp có ở tế bào thực vật.',
    'Đường phân diễn ra ở bào tương.',
  ]
  const source = joinPages(bodies.map((body, i) => [header(i + 1), body, footer(i + 1)].join('\n')), 1).text

  it('are found across a page break, without the page header and footer', () => {
    expect(source).not.toContain('example.com')
    expect(isQuoteInSource('quá trình này cần oxy từ không khí.', source)).toBe(true)
  })

  it('are found when the accents are stored differently', () => {
    expect(isQuoteInSource('Ti thể tạo ra năng lượng cho tế bào'.normalize('NFD'), source)).toBe(true)
    expect(isQuoteInSource('Ti thể tạo ra năng lượng cho tế bào', source.normalize('NFD'))).toBe(true)
  })

  it('are not found when a tone is wrong or the passage is made up', () => {
    expect(isQuoteInSource('Ti thể tạo ra năng lượng cho tế báo', source)).toBe(false)
    expect(isQuoteInSource('Lục lạp tạo ra năng lượng cho tế bào', source)).toBe(false)
  })
})

describe('cardsMessage', () => {
  it('asks for fewer cards outside the material', () => {
    expect(cardsMessage('Cells', 10)).toBe('Write at most 10 cards.\n<material>\nCells\n</material>')
    expect(cardsMessage('Cells')).toBe('<material>\nCells\n</material>')
  })
})
