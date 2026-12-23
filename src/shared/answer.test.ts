import { describe, expect, it } from 'vitest'
import { checkAnswer, type AnswerResult } from './answer'

describe('checkAnswer', () => {
  it.each<[given: string, expected: string, result: AnswerResult]>([
    // Case, whitespace, trailing punctuation
    ['  PARIS ', 'Paris', 'correct'],
    ['new   york', 'New York.', 'correct'],
    ['don’t', "don't", 'correct'],
    ['H2O', 'H₂O', 'correct'],
    ['102', '10²', 'wrong'],
    ['-5', '−5', 'correct'],
    ['?', '?', 'correct'],
    ['!', '?', 'wrong'],
    // Same letters, different Unicode encoding
    ['bàn'.normalize('NFD'), 'bàn'.normalize('NFC'), 'correct'],
    // A wrong diacritic is always wrong, even in a long answer
    ['bàn', 'bán', 'wrong'],
    ['ano', 'año', 'wrong'],
    ['duong cao tốc', 'đường cao tốc', 'wrong'],
    ['trường hơp', 'trường hợp', 'wrong'],
    // One wrong character
    ['mitochondia', 'mitochondria', 'close'],
    ['mitochondrria', 'mitochondria', 'close'],
    ['mitachondria', 'mitochondria', 'close'],
    ['icecream', 'ice cream', 'close'],
    ['mitachondia', 'mitochondria', 'wrong'],
    ['mitochnodria', 'mitochondria', 'wrong'],
    ['houze', 'house', 'wrong'],
    ['the mitochondia', 'the mitochondria', 'close'],
    // One letter in a short word changes the meaning
    ['World War I', 'World War II', 'wrong'],
    ['World War II', 'World War I', 'wrong'],
    ['hepatitis C', 'hepatitis B', 'wrong'],
    ['vitamin A', 'vitamin K', 'wrong'],
    // A factorial is not punctuation
    ['5', '5!', 'wrong'],
    ['n', 'n!', 'wrong'],
    ['(n-1)', '(n-1)!', 'wrong'],
    ['5!', '5!', 'correct'],
    ['stop', 'Stop!', 'correct'],
    // Numbers and symbols are never typos
    ['world war 1', 'World War 2', 'wrong'],
    ['5 degrees', '-5 degrees', 'wrong'],
    // Non-Latin text must match exactly
    ['東京', '東京', 'correct'],
    ['достопримечательностя', 'достопримечательности', 'wrong'],
    ['', 'Paris', 'wrong'],
  ])('%j for %j is %s', (given, expected, result) => {
    expect(checkAnswer(given, expected)).toBe(result)
  })
})
