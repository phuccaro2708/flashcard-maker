import { useCallback, useEffect, useState } from 'react'
import { parseDeckVoice, pickVoice, speakableText, type DeckVoice } from '../shared/speech'

// Read aloud with the Web Speech API. Only on-device voices are used; see src/shared/speech.ts.

const synth = (): SpeechSynthesis | undefined =>
  typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : undefined

/** The browser's voice list. Chrome loads voices after the page opens, so listen for voiceschanged. */
export function useVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => synth()?.getVoices() ?? [])
  useEffect(() => {
    const s = synth()
    if (!s) return
    const update = () => setVoices(s.getVoices())
    update()
    s.addEventListener?.('voiceschanged', update)
    return () => s.removeEventListener?.('voiceschanged', update)
  }, [])
  return voices
}

/** The on-device voice for a chosen language, or undefined (no button is shown). */
export function useVoice(lang: string | undefined): SpeechSynthesisVoice | undefined {
  return pickVoice(useVoices(), lang)
}

export function speak(text: string, chosen: SpeechSynthesisVoice): void {
  const s = synth()
  if (!s) return
  // Take the voice again from the current list (it may have changed since the button was drawn); recheck localService.
  const voice = s.getVoices().find((v) => v.voiceURI === chosen.voiceURI && v.name === chosen.name) ?? chosen
  if (!voice.localService) return
  s.cancel()
  const utterance = new SpeechSynthesisUtterance(speakableText(text))
  utterance.voice = voice
  // Keep the voice's exact code (including Android's vi_VN form): a browser that ignores voice and picks by lang still
  // gets this same voice, not an online one.
  utterance.lang = voice.lang
  s.speak(utterance)
}

/** Stops reading when the tab goes to the background, on app switch or on leaving the page (back/forward cache too). */
export function useStopSpeakingWhenHidden(): void {
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') stopSpeaking()
    }
    window.addEventListener('pagehide', stopSpeaking)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', stopSpeaking)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [])
}

export function stopSpeaking(): void {
  synth()?.cancel()
}

const key = (deckId: string) => `speech-lang:${deckId}`

/** Reading languages for a deck's two sides, kept on this device. If localStorage is denied, only while the page is open. */
export function useDeckVoice(deckId: string): [DeckVoice, (next: DeckVoice) => void] {
  const [choice, setChoice] = useState<DeckVoice>(() => {
    try {
      return parseDeckVoice(localStorage.getItem(key(deckId)))
    } catch {
      return {}
    }
  })
  const save = useCallback(
    (next: DeckVoice) => {
      setChoice(next)
      try {
        if (next.front || next.back) localStorage.setItem(key(deckId), JSON.stringify(next))
        else localStorage.removeItem(key(deckId))
      } catch {
        // Ignore.
      }
    },
    [deckId],
  )
  return [choice, save]
}
