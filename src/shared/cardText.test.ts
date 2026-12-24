import { describe, expect, it } from 'vitest'
import { checkAnswer } from './answer'
import { parseCardText, plainText, type CardNode } from './cardText'
import { buildQuestion } from './question'
import { indexCards, searchCards } from './search'
import { speakableText } from './speech'

/** A short form that is easy to read in a test: <b>, <i>, <c>, <pre>, <m> for math and <M> for math on its own line. */
const show = (nodes: CardNode[]): string =>
  nodes
    .map((n) => {
      if (n.kind === 'text') return n.text
      if ('children' in n) return n.kind === 'bold' ? `<b>${show(n.children)}</b>` : `<i>${show(n.children)}</i>`
      const tag = { code: 'c', codeBlock: 'pre', math: 'm', mathBlock: 'M' }[n.kind]
      return `<${tag}>${n.text}</${tag}>`
    })
    .join('')
const render = (text: string) => show(parseCardText(text))

describe('card text', () => {
  it.each([
    ['**bold** and *italic* and `code`', '<b>bold</b> and <i>italic</i> and <c>code</c>'],
    ['***both***', '<b><i>both</i></b>'],
    ['**bold with *italic* and `x*y`**', '<b>bold with <i>italic</i> and <c>x*y</c></b>'],
    ['(**a**), "*b*".', '(<b>a</b>), "<i>b</i>".'],
    ['**____** is the capital', '<b>____</b> is the capital'],
    ['日本語の**太字**です', '日本語の<b>太字</b>です'],
    ['`**not bold**`', '<c>**not bold**</c>'],
    ['Look:\n```js\nif (a) {\n  b()\n}\n```\ndone', 'Look:<pre>if (a) {\n  b()\n}</pre>done'],
    ['```\na\n```', '<pre>a</pre>'],
    ['So \\(a*b*c\\) and **\\(x\\)**', 'So <m>a*b*c</m> and <b><m>x</m></b>'],
    ['Area:\n$$\\pi r^2$$\nof a circle', 'Area:<M>\\pi r^2</M>of a circle'],
    ['$$\nx\n$$', '<M>\nx\n</M>'],
    ['`\\(x\\)` and `$$y$$`', '<c>\\(x\\)</c> and <c>$$y$$</c>'],
  ])('formats %j', (text, expected) => expect(render(text)).toBe(expected))

  // These cards existed before formatting did. If one of them changes, someone's deck looks different.
  it.each([
    '2*3*4 = 24',
    '5 * 3 * 2',
    'a ** b ** c',
    '2**3**4',
    'char *p = *q;',
    'Price* (*without tax)',
    'f(*) and g(*)',
    '* one\n* two',
    '*starts here\nends there*',
    'costs $5 and $10',
    '$x$',
    'cheap $, fine $$ or fancy $$$',
    '$$ and $$',
    '$$$x$$$',
    '$$open',
    'a \\( b',
    '\\( \\)',
    'snake_case_name and _this_ and __init__',
    '# not a title',
    '- item\n1. item',
    'The capital is ____.\n\nIt is ____ (hint).',
    '**',
    '****',
    '**open',
    'a ` lone tick',
    '` `',
    '``two``',
    '```\nnever closed',
    'inline ``` marks ```',
    '[link](https://example.com) ![image](x.png)',
    '<b>bold</b><img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    '[x](javascript:alert(1))',
    '\\*escaped\\*',
  ])('leaves %j as it is', (text) => {
    expect(parseCardText(text)).toEqual([{ kind: 'text', text }])
    expect(plainText(text)).toBe(text)
  })

  it('gives the text without the marks', () => {
    expect(plainText('**Big** *and* `small`')).toBe('Big and small')
    expect(plainText('Look:\n```js\na*b*c\n```\ndone')).toBe('Look:\na*b*c\ndone')
    expect(plainText('```\na\n```\n```\nb\n```')).toBe('a\nb')
    expect(plainText('Area:\n$$x^2$$\nor \\(y\\)')).toBe('Area:\nx^2\nor y')
  })

  it('stays quick with thousands of marks', () => {
    const started = performance.now()
    for (const part of ['*a ', '**a ', '*a **b ', '`a ', '***a* ', '\\(a ', '$$a ', '\\( ']) plainText(part.repeat(1000))
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('is used for answers, choices, reading aloud and search', () => {
    expect(checkAnswer('mitochondria', '**Mitochondria**')).toBe('correct')
    expect(checkAnswer('ls -l', '`ls -l`')).toBe('correct')
    expect(speakableText('The *capital* is **____**.')).toBe('The capital is … .')
    const card = { front: 'The **cell** wall', back: '`x`' }
    expect(searchCards(indexCards([card]), 'cell*')).toEqual([])
    expect(searchCards(indexCards([{ front: 'mito**chondria', back: '*a*b' }]), 'mito**')).toHaveLength(1)
    expect(searchCards(indexCards([{ front: '**to**', back: 'x' }]), '*')).toEqual([])

    const deck = ['one', '**one**', 'two', 'three', 'four'].map((back, i) => ({ front: `q${i}`, back }))
    const question = buildQuestion(deck[0]!, deck, 'choice', () => 0.5)
    expect(question.mode === 'choice' && [...question.options].sort()).toEqual(['four', 'one', 'three', 'two'])
  })

  it('asks a question by typing when only the marks make the answer long', () => {
    const word = { front: 'q', back: `**${'a'.repeat(98)}**` }
    expect(buildQuestion(word, [word], 'type', () => 0).mode).toBe('type')
  })
})
