import { foreignKey, integer, primaryKey, real, sqliteTable, text, uniqueIndex, index } from 'drizzle-orm/sqlite-core'
import type { SourceStatus } from '../../shared/cards'

// Learning tables. Must match migrations/0001_learning.sql and 0003_learning_user_fk.sql;
// the repo tests run through both, so a mismatch is an error.
// All times are in milliseconds (integers), like the data on the device.

/**
 * The better-auth user table (migrations/0002_auth.sql). better-auth reads and writes it itself;
 * only the columns needed for references and reads are declared here.
 */
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  timezone: text('timezone'),
})

const owner = () => text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' })

export const deck = sqliteTable(
  'deck',
  {
    id: text('id').primaryKey(),
    userId: owner(),
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    // Target of the composite foreign key from card: a card can only point at a deck of the same user.
    uniqueIndex('deck_id_user').on(t.id, t.userId),
    index('deck_user').on(t.userId),
  ],
)

/** A fill-in-the-blank card is stored as an ordinary card, so there is no card type column. The source columns come from 0007_source_quote.sql. */
export const card = sqliteTable(
  'card',
  {
    id: text('id').primaryKey(),
    userId: owner(),
    deckId: text('deck_id').notNull(),
    front: text('front').notNull(),
    back: text('back').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
    sourceQuote: text('source_quote'),
    sourceStatus: text('source_status').$type<SourceStatus>(),
  },
  (t) => [
    foreignKey({ columns: [t.deckId, t.userId], foreignColumns: [deck.id, deck.userId] }).onDelete('cascade'),
    uniqueIndex('card_id_user').on(t.id, t.userId),
    index('card_user_deck').on(t.userId, t.deckId),
  ],
)

/** FSRS state, created at the first review. */
export const cardState = sqliteTable(
  'card_state',
  {
    userId: owner(),
    cardId: text('card_id').notNull(),
    due: integer('due').notNull(),
    stability: real('stability').notNull(),
    difficulty: real('difficulty').notNull(),
    scheduledDays: integer('scheduled_days').notNull(),
    learningSteps: integer('learning_steps').notNull(),
    reps: integer('reps').notNull(),
    lapses: integer('lapses').notNull(),
    state: integer('state').notNull(),
    lastReview: integer('last_review'),
    fsrsVersion: integer('fsrs_version').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.cardId] }),
    foreignKey({ columns: [t.cardId, t.userId], foreignColumns: [card.id, card.userId] }).onDelete('cascade'),
  ],
)

/**
 * AI explanation of a card (migrations/0006_explanation.sql). A trigger in the migration deletes the row when the card's
 * content changes or it is soft-deleted, so a row that is still here always matches the current card on the server.
 */
export const explanation = sqliteTable(
  'explanation',
  {
    userId: owner(),
    cardId: text('card_id').notNull(),
    text: text('text').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.cardId] }),
    foreignKey({ columns: [t.cardId, t.userId], foreignColumns: [card.id, card.userId] }).onDelete('cascade'),
  ],
)

/** Append-only. The client creates the id; resending the same id drops the whole batch. */
export const reviewBatch = sqliteTable(
  'review_batch',
  {
    id: text('id').primaryKey(),
    userId: owner(),
    localDay: text('local_day').notNull(),
    reviewCount: integer('review_count').notNull(),
    /** JSON of 1–50 reviews with their study mode. */
    reviews: text('reviews').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('review_batch_user_day').on(t.userId, t.localDay)],
)

export const dailyStat = sqliteTable(
  'daily_stat',
  {
    userId: owner(),
    localDay: text('local_day').notNull(),
    xp: integer('xp').notNull().default(0),
    reviewCount: integer('review_count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.localDay] })],
)

/** AI cost ledger (migrations/0004_ai_usage.sql). Read and written only through services/quota.ts. */
export const aiUsage = sqliteTable(
  'ai_usage',
  {
    id: text('id').primaryKey(),
    /** null once the user has been deleted; the cost still counts toward the cap. */
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    /** Created by the client, so that resending is not charged again. */
    requestId: text('request_id').notNull(),
    status: text('status', { enum: ['reserved', 'done', 'failed'] }).notNull(),
    reservedNeurons: integer('reserved_neurons').notNull(),
    /** null while the real number is unknown; the cap then uses the reserved number. */
    actualNeurons: integer('actual_neurons'),
    createdAt: integer('created_at').notNull(),
    /** JSON of the AI result (cards, transcript or explanation), deleted after 24 hours (migrations/0005_ai_result.sql). */
    result: text('result'),
  },
  (t) => [uniqueIndex('ai_usage_user_request').on(t.userId, t.requestId), index('ai_usage_created').on(t.createdAt)],
)
