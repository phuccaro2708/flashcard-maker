// The small part of Markdown that cards understand: **bold**, *italic*, `code` and a block of code between lines of
// ```, and math in LaTeX: \(inline\) and $$on its own line$$. Anything else, HTML and links included, is ordinary text.
// Cards written before this existed must look the same, so a mark counts only where it can hardly mean something else
// ("2*3*4", "5 * 3 * 2" and "$5" stay as they are), and a mark without its partner is shown as typed. `_` has no
// meaning outside math, which also keeps the blank `____` safe.

export type CardNode =
  | { kind: 'text' | 'code' | 'codeBlock'; text: string }
  /** `source` includes the marks around the math; it is shown when the math cannot be. */
  | { kind: 'math' | 'mathBlock'; text: string; source: string }
  | { kind: 'bold' | 'italic'; children: CardNode[] }

const CODE_BLOCK = /^```[^`\n]*\n([\s\S]*?)\n```[ \t]*$/gm
const CODE = /`([^`\n]*[^`\s][^`\n]*)`(?!`)/y
/** \(…\) and $$…$$. The second may not touch another $ or start with a space, so "$$$" and "$$ or $$" stay text. */
const MATH = /\\\((?!\s*\\\))([^\n]*?)\\\)|(?<!\$)\$\$(?!\$)((?! )[^$]*[^$ ])\$\$(?!\$)/y
/** Letters and digits of languages that put spaces between words. In the others, a mark may touch the next word. */
const IN_WORD = /(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{N}]/u

export function parseCardText(text: string): CardNode[] {
  if (!/[*`]|\\\(|\$\$/.test(text)) return [{ kind: 'text', text }]
  const nodes: CardNode[] = []
  let at = 0
  for (const block of text.matchAll(CODE_BLOCK)) {
    // The line breaks around a block belong to the block: it is on lines of its own anyway.
    if (block.index > at) nodes.push(...parseInline(text.slice(at, block.index).replace(/\n$/, '')))
    nodes.push({ kind: 'codeBlock', text: block[1]! })
    at = block.index + block[0].length
    if (text[at] === '\n') at++
  }
  if (at < text.length) nodes.push(...parseInline(text.slice(at)))
  return nodes
}

function parseInline(text: string): CardNode[] {
  const nodes: CardNode[] = []
  let plain = ''
  const flush = () => {
    if (plain) nodes.push({ kind: 'text', text: plain })
    plain = ''
  }
  /** Where a search for the closing mark of 1, 2 or 3 stars already failed, so that many lone marks stay cheap. */
  const noClose = [0, 0, 0, 0]
  let i = 0
  while (i < text.length) {
    const code = codeAt(text, i)
    if (code) {
      flush()
      nodes.push({ kind: 'code', text: code[1]! })
      i += code[0].length
      continue
    }
    const math = mathAt(text, i)
    if (math) {
      const block = math[1] === undefined
      // Like a block of code, it is on a line of its own and takes the line breaks around it.
      if (block) plain = plain.replace(/\n$/, '')
      flush()
      nodes.push({ kind: block ? 'mathBlock' : 'math', text: math[1] ?? math[2]!, source: math[0] })
      i += math[0].length
      if (block && text[i] === '\n') i++
      continue
    }
    if (text[i] !== '*') {
      plain += text[i++]
      continue
    }
    const stars = starsAt(text, i)
    if (stars <= 3 && canOpen(text, i, stars) && i >= noClose[stars]!) {
      const { close, end } = findClose(text, i + stars, stars)
      if (close > 0) {
        flush()
        const children = parseInline(text.slice(i + stars, close))
        const inner: CardNode[] = stars === 3 ? [{ kind: 'italic', children }] : children
        nodes.push({ kind: stars === 1 ? 'italic' : 'bold', children: inner })
        i = close + stars
        continue
      }
      noClose[stars] = end
    }
    plain += '*'.repeat(stars)
    i += stars
  }
  flush()
  return nodes
}

function codeAt(text: string, i: number): RegExpExecArray | null {
  if (text[i] !== '`' || text[i - 1] === '`') return null
  CODE.lastIndex = i
  return CODE.exec(text)
}

/** The math that starts exactly here. */
export function mathAt(text: string, i: number): RegExpExecArray | null {
  if (text[i] !== '\\' && text[i] !== '$') return null
  MATH.lastIndex = i
  return MATH.exec(text)
}

function starsAt(text: string, i: number): number {
  let n = 0
  while (text[i + n] === '*') n++
  return n
}

const inWord = (char: string | undefined) => char !== undefined && IN_WORD.test(char)

function canOpen(text: string, i: number, stars: number): boolean {
  const next = text[i + stars]
  return next !== undefined && !/[\s)\]},.;:!?]/.test(next) && !inWord(text[i - 1]) && text[i - 1] !== '\\'
}

function canClose(text: string, i: number, stars: number): boolean {
  return !/[\s([{\\]/.test(text[i - 1]!) && !inWord(text[i + stars])
}

/** The closing mark on the same line, or 0 and the end of the line. */
function findClose(text: string, from: number, stars: number): { close: number; end: number } {
  let i = from
  while (i < text.length && text[i] !== '\n') {
    const whole = codeAt(text, i) ?? mathAt(text, i)
    if (whole) {
      i += whole[0].length
    } else if (text[i] === '*') {
      const found = starsAt(text, i)
      if (found === stars && canClose(text, i, stars)) return { close: i, end: i }
      i += found
    } else i++
  }
  return { close: 0, end: i }
}

export function hasMath(text: string): boolean {
  const has = (nodes: CardNode[]): boolean =>
    nodes.some((n) => ('children' in n ? has(n.children) : n.kind === 'math' || n.kind === 'mathBlock'))
  return has(parseCardText(text))
}

/**
 * The text as a reader sees it, without the marks; math becomes its LaTeX. Everything that is not the card itself uses it: checking answers,
 * choices, reading aloud, labels for screen readers and search.
 */
export function plainText(text: string): string {
  const nodes = parseCardText(text)
  return nodes
    .map((node, i) => {
      const own = nodeText(node)
      // Bring back the line breaks that a block took.
      const breakBefore = i > 0 && (isBlock(node) || isBlock(nodes[i - 1]!))
      return breakBefore ? `\n${own}` : own
    })
    .join('')
}

const isBlock = (node: CardNode) => node.kind === 'codeBlock' || node.kind === 'mathBlock'

const nodeText =(node: CardNode): string =>
  'children' in node ? node.children.map(nodeText).join('') : node.text
