import { useTranslation } from 'react-i18next'
import { speak } from '../speech'
import { quiet } from './styles'

/** Button that reads one side aloud. Rendered only when there is an on-device voice for that side's language. */
export function SpeakButton({
  text,
  voice,
  side,
}: {
  text: string
  voice: SpeechSynthesisVoice | undefined
  side: 'front' | 'back'
}) {
  const { t } = useTranslation()
  if (!voice) return null
  return (
    <button
      type="button"
      className={`${quiet} min-h-11 min-w-11 self-center`}
      aria-label={t(side === 'front' ? 'speech.readQuestion' : 'speech.readAnswer')}
      onClick={() => speak(text, voice)}
    >
      <span aria-hidden>🔊</span>
    </button>
  )
}
