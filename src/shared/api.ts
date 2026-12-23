import { z } from 'zod'

export const healthSchema = z.object({ status: z.literal('ok') })

export const apiErrorSchema = z.object({
  error: z.enum([
    'not_found',
    'internal_error',
    'unauthorized',
    /** This server has no sign-in secrets, so nobody can be signed in. Guest mode works. */
    'sign_in_not_configured',
    'forbidden',
    'bad_request',
    'future_timestamp',
    'conflict',
    'payload_too_large',
    'unsupported_media_type',
    'ai_failed',
    'ai_limit_day',
    'ai_limit_month',
    /** The server's card differs from the one the client shows, or does not exist yet: sync, then ask again. */
    'card_out_of_date',
  ]),
})

/** The signed-in user, returned by GET /api/me. */
export const meSchema = z.object({ email: z.string(), name: z.string() })

/** Response of POST /api/auth/sign-in/social: the address of the Google sign-in page. */
export const socialSignInSchema = z.object({ url: z.url() })

export type Health = z.infer<typeof healthSchema>
export type ApiError = z.infer<typeof apiErrorSchema>
export type Me = z.infer<typeof meSchema>
