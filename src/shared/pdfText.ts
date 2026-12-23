/** A scanned page usually has only a page number or a watermark, less than this. */
const MIN_LETTERS_ON_PAGE = 15

export interface PdfText {
  text: string
  /** Numbers of the pages with almost no text, usually scans or pictures. */
  pagesWithoutText: number[]
}

/** The parts of a pdf.js text item that are needed. */
interface TextItem {
  str: string
  hasEOL: boolean
  width: number
  height: number
  /** The last two numbers are the x, y position of the start of the text; y grows upwards. */
  transform: number[]
}

/** Joins the text items of a page. Some PDFs put a subscript (the "2" of CO₂) elsewhere in the list, so it is moved back after its letters. */
export function joinItems(items: readonly object[]): string {
  const texts = items.filter((i): i is TextItem => 'str' in i)
  const subscripts = new Map<TextItem, TextItem>()
  for (const item of texts) {
    if (!/^\d{1,2}$/.test(item.str)) continue
    const base = texts.find((b) => /\p{L}$/u.test(b.str) && !subscripts.has(b) && isSubscriptOf(item, b))
    if (base) subscripts.set(base, item)
  }
  const moved = new Set(subscripts.values())
  return texts
    .map((i) => (moved.has(i) ? '' : i.str) + (subscripts.get(i)?.str ?? '') + (i.hasEOL ? '\n' : ''))
    .join('')
}

/** Smaller, lower, and starting right where the other text ends. */
function isSubscriptOf(small: TextItem, base: TextItem): boolean {
  const [x = 0, y = 0] = small.transform.slice(4)
  const [baseX = 0, baseY = 0] = base.transform.slice(4)
  return (
    small.height < base.height * 0.85 &&
    Math.abs(x - (baseX + base.width)) <= base.height * 0.15 &&
    baseY > y &&
    baseY - y <= base.height * 0.5
  )
}

export function joinPages(pages: string[], firstPage: number): PdfText {
  const texts: string[] = []
  const pagesWithoutText: number[] = []
  removeRunningLines(pages.map(cleanPage)).forEach((text, i) => {
    if ((text.match(/[\p{L}\p{N}]/gu) ?? []).length < MIN_LETTERS_ON_PAGE) pagesWithoutText.push(firstPage + i)
    else texts.push(text)
  })
  return { text: texts.join('\n\n'), pagesWithoutText }
}

const EDGE_LINES = 2
const MIN_REPEATS = 3
const MIN_REPEAT_SHARE = 0.6

/**
 * Removes headers and footers: lines at the page edges that repeat on most pages, differing only in numbers.
 * They cut into sentences that span two pages, and may hold URLs that should not be sent to the AI.
 */
function removeRunningLines(pages: string[]): string[] {
  const key = (line: string) => line.replace(/\d+/g, '#')
  const split = pages.map((page) => {
    const lines = page.split('\n')
    const filled = lines.flatMap((line, i) => (line ? [i] : []))
    return { lines, edges: new Set([...filled.slice(0, EDGE_LINES), ...filled.slice(-EDGE_LINES)]) }
  })
  const counts = new Map<string, number>()
  for (const { lines, edges } of split) {
    for (const k of new Set([...edges].map((i) => key(lines[i]!)))) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const needed = Math.max(MIN_REPEATS, pages.filter(Boolean).length * MIN_REPEAT_SHARE)
  return split.map(({ lines, edges }) =>
    lines
      .filter((line, i) => !edges.has(i) || (counts.get(key(line)) ?? 0) < needed)
      .join('\n')
      .trim(),
  )
}

function cleanPage(text: string): string {
  return (
    text
      .normalize('NFC')
      // Control characters that some PDFs insert; tabs and newlines are kept.
      .replace(/[^\P{Cc}\t\n]/gu, '')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

/** Compacts page numbers: [1, 2, 3, 7] becomes "1–3, 7". */
export function formatPages(pages: number[]): string {
  const ranges: [number, number][] = []
  for (const p of pages) {
    const last = ranges.at(-1)
    if (last && last[1] === p - 1) last[1] = p
    else ranges.push([p, p])
  }
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ')
}
