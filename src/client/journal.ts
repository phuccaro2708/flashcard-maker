import { entryId, parseEntry, type PendingEntry } from '../shared/journal'

// localStorage side of the pending writes (src/shared/journal.ts). One key per entry, so tabs never overwrite
// each other. A blocked localStorage only loses this safety net, so every error is ignored.

const PREFIX = 'pending:'

let leaving = false
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => (leaving = true))
  window.addEventListener('pageshow', () => (leaving = false))
}

export function keepPending(entry: PendingEntry): void {
  try {
    localStorage.setItem(PREFIX + entryId(entry), JSON.stringify(entry))
  } catch {
    // Ignored, see above.
  }
}

export function dropPending(entry: PendingEntry): void {
  try {
    localStorage.removeItem(PREFIX + entryId(entry))
  } catch {
    // Ignored.
  }
}

/** A write that failed is reported to the learner, who retries. One cut off by the page closing is replayed. */
export function dropFailed(entry: PendingEntry): void {
  if (!leaving) dropPending(entry)
}

function pendingKeys(): string[] {
  return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX))
}

/** Entries left behind, oldest first. Damaged ones are removed. */
export function readPending(): PendingEntry[] {
  try {
    const entries: PendingEntry[] = []
    for (const key of pendingKeys()) {
      const entry = parseEntry(localStorage.getItem(key) ?? '')
      if (entry) entries.push(entry)
      else localStorage.removeItem(key)
    }
    return entries.sort((a, b) => a.recordedAt - b.recordedAt)
  } catch {
    return []
  }
}

/**
 * Drops waiting answers that the one just saved replaces: older answers for the same card. A free-practice answer
 * does not replace a scheduled one, which still has to set the schedule.
 */
export function dropPendingAnswers(cardId: string, before: number, scheduled: boolean): void {
  for (const entry of readPending()) {
    if (entry.kind !== 'review' || entry.review.cardId !== cardId || entry.recordedAt >= before) continue
    if (scheduled || !entry.review.scheduled) dropPending(entry)
  }
}

/** Keeps waiting answers of a deck, but no longer lets them restore its free-practice session. */
export function forgetPendingPractice(deckId: string): void {
  for (const entry of readPending()) {
    if (entry.kind === 'review' && entry.review.deckId === deckId && entry.practice !== undefined) {
      keepPending({ ...entry, practice: undefined })
    }
  }
}

export function clearPending(): void {
  try {
    for (const key of pendingKeys()) localStorage.removeItem(key)
  } catch {
    // Ignored.
  }
}
