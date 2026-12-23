import { and, eq, gte, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { newId } from '../../shared/cards'
import type { Db } from '../db/repo'
import { aiUsage } from '../db/schema'

// AI spending cap. The AI may be called only after reserveAi returns 'reserved'.
// The cap is shared by the whole app, not per user: money and the free allowance are counted per Cloudflare account.

export interface AiLimits {
  dailyNeurons: number
  monthlyNeurons: number
}

/** Cloudflare gives 10,000 free neurons a day; 10% is held back for error. */
export const AI_LIMITS: AiLimits = { dailyNeurons: 9_000, monthlyNeurons: 150_000 }

export type AiUsageStatus = 'reserved' | 'done' | 'failed'

export type Reservation =
  | { status: 'reserved'; id: string }
  /** request_id already used: do not call the AI again. */
  | { status: 'duplicate'; state: AiUsageStatus; createdAt: number; result: string | null }
  | { status: 'limit'; period: 'day' | 'month' }

/** Reserves `neurons` (worked out for the worst case) for one call. */
export async function reserveAi(
  db: Db,
  userId: string,
  requestId: string,
  neurons: number,
  now: number,
  limits: AiLimits = AI_LIMITS,
): Promise<Reservation> {
  const id = newId()
  const cost = Math.ceil(neurons)
  // NaN becomes NULL in SQL and would be wrongly reported as the limit being reached.
  if (!(cost > 0)) throw new RangeError('AI cost must be positive')
  const { day, month } = periodStarts(now)

  // Check and write in one statement, so parallel requests cannot all slip into the last free slot.
  const inserted = await db.all<{ id: string }>(sql`
    INSERT INTO ai_usage (id, user_id, request_id, status, reserved_neurons, created_at)
    SELECT ${id}, ${userId}, ${requestId}, 'reserved', ${cost}, ${now}
    WHERE ${spentSince(day)} + ${cost} <= ${limits.dailyNeurons}
      AND ${spentSince(month)} + ${cost} <= ${limits.monthlyNeurons}
    ON CONFLICT (user_id, request_id) DO NOTHING
    RETURNING id`)
  if (inserted.length > 0) return { status: 'reserved', id }

  const [existing] = await db
    .select({ state: aiUsage.status, createdAt: aiUsage.createdAt, result: aiUsage.result })
    .from(aiUsage)
    .where(and(eq(aiUsage.userId, userId), eq(aiUsage.requestId, requestId)))
  if (existing) return { status: 'duplicate', ...existing }

  const [monthly] = await db.select({ spent: spent() }).from(aiUsage).where(gte(aiUsage.createdAt, month))
  return { status: 'limit', period: (monthly?.spent ?? 0) + cost > limits.monthlyNeurons ? 'month' : 'day' }
}

/**
 * Settles a reserved call. If the real number is unknown, omit `neurons`: the reserved number still counts toward the cap,
 * because it may have been billed. The same goes for a stuck call that never finishes.
 * Returns false if the call does not exist or is already settled.
 */
export async function settleAi(
  db: Db,
  id: string,
  outcome: { status: 'done' | 'failed'; neurons?: number; result?: string },
): Promise<boolean> {
  const rows = await db
    .update(aiUsage)
    .set({
      status: outcome.status,
      actualNeurons: outcome.neurons === undefined ? null : Math.ceil(outcome.neurons),
      result: outcome.result ?? null,
    })
    .where(and(eq(aiUsage.id, id), eq(aiUsage.status, 'reserved')))
    .returning({ id: aiUsage.id })
  return rows.length > 0
}

const RESULT_TTL_MS = 24 * 3_600_000

/** Deletes kept results older than 24 hours, or of deleted users. The cost is kept. */
export async function deleteOldResults(db: Db, now: number): Promise<void> {
  await db
    .update(aiUsage)
    .set({ result: null })
    .where(and(isNotNull(aiUsage.result), or(lt(aiUsage.createdAt, now - RESULT_TTL_MS), isNull(aiUsage.userId))))
}

/** Percentage of today's limit still usable, taking the monthly cap into account. */
export async function aiPercentLeft(db: Db, now: number, limits: AiLimits = AI_LIMITS): Promise<number> {
  const { day, month } = periodStarts(now)
  const [row] = await db.all<{ daily: number; monthly: number }>(
    sql`SELECT ${spentSince(day)} AS daily, ${spentSince(month)} AS monthly`,
  )
  const left = Math.min(limits.dailyNeurons - row!.daily, limits.monthlyNeurons - row!.monthly)
  return Math.max(0, Math.floor((left / limits.dailyNeurons) * 100))
}

/** Day and month in UTC, because Cloudflare resets the free allowance at 00:00 UTC. */
function periodStarts(now: number) {
  const date = new Date(now)
  return {
    day: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    month: Date.UTC(date.getUTCFullYear(), date.getUTCMonth()),
  }
}

const spent = () => sql<number>`coalesce(sum(coalesce(actual_neurons, reserved_neurons)), 0)`
const spentSince = (start: number) => sql`(SELECT ${spent()} FROM ai_usage WHERE created_at >= ${start})`
