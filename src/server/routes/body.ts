import type { Context } from 'hono'
import type { z } from 'zod'
import type { ApiError } from '../../shared/api'
import type { AppEnv } from '../auth/require-user'

/** Reads and validates JSON. Rejects early on the UTF-8 byte limit (an oversized body is not read in full). Does not log zod messages. */
export async function readBody<S extends z.ZodType>(
  c: Context<AppEnv>,
  schema: S,
  maxBytes: number,
): Promise<{ data: z.infer<S> } | { error: Response }> {
  const contentType = c.req.header('content-type') ?? ''
  if (!/^application\/json(?:\s*;|$)/i.test(contentType.trim())) {
    return { error: c.json<ApiError>({ error: 'unsupported_media_type' }, 415) }
  }
  const rawLength = c.req.header('content-length')
  if (rawLength !== undefined) {
    const trimmed = rawLength.trim()
    if (!/^\d+$/.test(trimmed)) return { error: c.json<ApiError>({ error: 'bad_request' }, 400) }
    if (Number(trimmed) > maxBytes) return { error: c.json<ApiError>({ error: 'payload_too_large' }, 413) }
  }
  const text = await readUtf8Limited(c.req.raw.body, maxBytes)
  if (text === null) return { error: c.json<ApiError>({ error: 'payload_too_large' }, 413) }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { error: c.json<ApiError>({ error: 'bad_request' }, 400) }
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success) return { error: c.json<ApiError>({ error: 'bad_request' }, 400) }
  return { data: parsed.data }
}

async function readUtf8Limited(stream: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<string | null> {
  if (!stream) return ''
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}
