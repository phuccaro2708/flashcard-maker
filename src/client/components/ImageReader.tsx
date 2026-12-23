import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_AI_IMAGES } from '../../shared/aiCards'
import { imageToJpeg } from '../images'
import { fileInput, quiet } from './styles'
import type { useImageReading } from './useImageReading'

/** Pick photos of notebooks or books; reading status (scanned PDF pages too) is also shown here. */
export function ImageReader({ reading }: { reading: ReturnType<typeof useImageReading> }) {
  const { t } = useTranslation()
  const [tooMany, setTooMany] = useState(false)
  const { status } = reading
  const busy = status.step === 'reading'

  return (
    <div className="mt-3">
      <label htmlFor="image-files" className="block text-sm font-bold">
        {t('images.file')}
      </label>
      <input
        id="image-files"
        type="file"
        accept="image/*"
        multiple
        disabled={busy}
        aria-describedby="image-help"
        className={`${fileInput} mt-1`}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length === 0) return
          setTooMany(files.length > MAX_AI_IMAGES)
          void reading.read(files.slice(0, MAX_AI_IMAGES).map((file) => () => imageToJpeg(file)))
        }}
      />
      <p id="image-help" className="mt-1 text-sm text-muted">
        {t('images.help', { max: MAX_AI_IMAGES })}
      </p>
      {tooMany && <p className="mt-1 text-sm">{t('images.tooMany', { max: MAX_AI_IMAGES })}</p>}
      <p role="status" className="mt-2">
        {status.step === 'reading' && t('images.reading', { current: status.current, total: status.total })}
        {status.step === 'done' && status.added && t('images.done')}
        {status.step === 'done' && status.someEmpty && ` ${t(status.added ? 'images.empty' : 'images.none')}`}
        {status.step === 'done' && status.truncated && ` ${t('images.truncated')}`}
      </p>
      {busy && (
        <button type="button" className={quiet} onClick={reading.cancel}>
          {t('common.cancel')}
        </button>
      )}
      <p role="alert" className="text-danger">
        {status.step === 'failed' &&
          t(status.problem === 'badImage' || status.problem === 'failed' ? `images.${status.problem}` : `ai.${status.problem}`)}
      </p>
    </div>
  )
}
