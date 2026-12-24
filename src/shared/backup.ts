import { z } from 'zod'
import { cardInputSchema, cardSourceSchema, deckNameSchema } from './cards'
import { BACKUP_FORMAT, DECK_FORMAT } from './fileFormats'
import { QUESTION_MODES } from './question'

/** Version 2 added the source of a card. Version 1 files are still read; an older app refuses version 2 with a clear message. */
const VERSION = 2
/** About 200 bytes per review, so enough for nearly a million reviews. */
export const MAX_BACKUP_BYTES = 200_000_000

const id = z.uuid()
/** The largest timestamp a JavaScript Date can represent. */
const time = z.number().int().min(0).max(8.64e15)
const count = z.number().int().min(0)

const deck = z.object({ id, name: deckNameSchema, createdAt: time, updatedAt: time })

const card = cardInputSchema.extend({ id, deckId: id, createdAt: time, updatedAt: time, ...cardSourceSchema.shape })

const cardState = z.object({
  cardId: id,
  deckId: id,
  due: time,
  stability: z.number().min(0),
  difficulty: z.number().min(0).max(10),
  scheduledDays: count,
  learningSteps: count,
  reps: count,
  lapses: count,
  state: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  lastReview: time.nullable(),
  fsrsVersion: count,
})

const review = z.object({
  id,
  cardId: id,
  deckId: id,
  rating: z.enum(['again', 'hard', 'good', 'easy']),
  mode: z.enum(QUESTION_MODES),
  scheduled: z.boolean(),
  reviewedAt: time,
})

const unique = (ids: string[]) => new Set(ids).size === ids.length

const backupSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.union([z.literal(1), z.literal(VERSION)]),
    exportedAt: time,
    decks: z.array(deck),
    cards: z.array(card),
    cardStates: z.array(cardState),
    reviews: z.array(review),
  })
  .refine((b) => {
    const decks = new Set(b.decks.map((d) => d.id))
    const deckOfCard = new Map(b.cards.map((c) => [c.id, c.deckId]))
    const belongs = (x: { cardId: string; deckId: string }) => deckOfCard.get(x.cardId) === x.deckId
    return (
      unique(b.decks.map((d) => d.id)) &&
      unique(b.cards.map((c) => c.id)) &&
      unique(b.cardStates.map((s) => s.cardId)) &&
      unique(b.reviews.map((r) => r.id)) &&
      b.cards.every((c) => decks.has(c.deckId)) &&
      b.cardStates.every(belongs) &&
      b.reviews.every(belongs)
    )
  })

export type Backup = z.infer<typeof backupSchema>
export type BackupData = Pick<Backup, 'decks' | 'cards' | 'cardStates' | 'reviews'>
export type Review = BackupData['reviews'][number]

export type ParsedBackup = { ok: true; backup: Backup } | { ok: false; reason: 'invalid' | 'newer' | 'deck' }

export function serializeBackup(data: BackupData, exportedAt: number): string {
  const { decks, cards, cardStates, reviews } = data
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: VERSION,
    exportedAt,
    decks,
    cards,
    cardStates,
    reviews,
  } satisfies Backup)
}

export function parseBackup(text: string): ParsedBackup {
  let json: unknown
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  const header = z.object({ format: z.string(), version: z.number() }).safeParse(json)
  if (header.data?.format === DECK_FORMAT) return { ok: false, reason: 'deck' }
  if (header.data?.format === BACKUP_FORMAT && header.data.version > VERSION) return { ok: false, reason: 'newer' }
  const result = backupSchema.safeParse(json)
  return result.success ? { ok: true, backup: result.data } : { ok: false, reason: 'invalid' }
}
