import { z } from 'zod'
import { practiceProgressSchema } from './practice'
import { QUESTION_MODES } from './question'

// Writes that may still be on their way to IndexedDB when a page closes. The browser keeps a copy that it can
// write synchronously, and applies it again on the next load. Applying an entry twice must change nothing.

const time = z.number().int().nonnegative()

const reviewEntrySchema = z.object({
  v: z.literal(1),
  kind: z.literal('review'),
  /** When the learner acted. Entries are replayed in this order. */
  recordedAt: time,
  review: z.object({
    id: z.string().min(1),
    cardId: z.string().min(1),
    deckId: z.string().min(1),
    rating: z.enum(['again', 'hard', 'good', 'easy']),
    mode: z.enum(QUESTION_MODES),
    scheduled: z.boolean(),
    reviewedAt: time,
  }),
  /** Free-practice progress after this answer. null: the round ended. Absent: a scheduled review. */
  practice: practiceProgressSchema.nullable().optional(),
})

const reversedEntrySchema = z.object({
  v: z.literal(1),
  kind: z.literal('reversed'),
  id: z.string().min(1),
  recordedAt: time,
  deckId: z.string().min(1),
  reversed: z.boolean(),
})

const entrySchema = z.discriminatedUnion('kind', [reviewEntrySchema, reversedEntrySchema])

export type ReviewEntry = z.infer<typeof reviewEntrySchema>
export type ReversedEntry = z.infer<typeof reversedEntrySchema>
export type PendingEntry = z.infer<typeof entrySchema>

export const entryId = (entry: PendingEntry) => (entry.kind === 'review' ? entry.review.id : entry.id)

/** Returns null for text that is not a valid entry. */
export function parseEntry(text: string): PendingEntry | null {
  try {
    const parsed = entrySchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** True when the saved practice session was written after this action, so replaying must not overwrite it. */
export function isSupersededBy(saved: unknown, recordedAt: number): boolean {
  const parsed = practiceProgressSchema.safeParse(saved)
  return parsed.success && parsed.data.savedAt > recordedAt
}
