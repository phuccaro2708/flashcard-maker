import { z } from 'zod'
import { plainText } from './cardText'
import { BLANK } from './cloze'

// Read aloud. Only voices with localService = true are used, meaning voices that run on the device: card content
// is not sent to the browser's online speech service.

/** The parts of SpeechSynthesisVoice that are needed, so tests can run without a browser. */
export interface VoiceInfo {
  lang: string
  localService: boolean
  default?: boolean
  name: string
}

/** Android returns `en_US`, and some browsers return lowercase; normalize to `en-US`. */
export function normalizeLang(lang: string): string {
  const [language = '', ...rest] = lang.trim().replace(/_/g, '-').split('-')
  return [language.toLowerCase(), ...rest.map((p) => (p.length === 2 ? p.toUpperCase() : p))].filter(Boolean).join('-')
}

const primary = (lang: string) => normalizeLang(lang).split('-')[0]!

/** Languages with at least one on-device voice, each code once, sorted. */
export function localLanguages(voices: VoiceInfo[]): string[] {
  const langs = new Set(voices.filter((v) => v.localService && v.lang.trim()).map((v) => normalizeLang(v.lang)))
  return [...langs].sort()
}

/**
 * The on-device voice for a language: the exact code first (default voice first), then the same language in another region.
 * undefined when there is none, and the read button is not shown.
 */
export function pickVoice<T extends VoiceInfo>(voices: T[], lang: string | undefined): T | undefined {
  if (!lang) return undefined
  const local = voices.filter((v) => v.localService)
  const best = (list: T[]) => list.find((v) => v.default) ?? list[0]
  const wanted = normalizeLang(lang)
  return (
    best(local.filter((v) => normalizeLang(v.lang) === wanted)) ??
    best(local.filter((v) => primary(v.lang) === primary(wanted)))
  )
}

/** The text to read. The blank of a fill-in-the-blank card is read as a pause; the answer is never read. */
export function speakableText(text: string): string {
  return plainText(text).replaceAll(BLANK, ' … ').replace(/\s+/g, ' ').trim()
}

/** Reading languages for the two sides of a deck, stored on the device (localStorage), not synced. */
export const deckVoiceSchema = z.object({
  front: z.string().min(1).max(35).optional(),
  back: z.string().min(1).max(35).optional(),
})
export type DeckVoice = z.infer<typeof deckVoiceSchema>

/** Reads the saved value; a corrupt one counts as nothing chosen. */
export function parseDeckVoice(raw: string | null): DeckVoice {
  if (!raw) return {}
  try {
    const parsed = deckVoiceSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}
