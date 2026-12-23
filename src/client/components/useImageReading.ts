import { useEffect, useRef, useState } from 'react'
import { newId } from '../../shared/cards'
import { requestTranscript, type AiProblem } from '../ai'
import type { ImageJob } from '../images'

export type ImageStatus =
  | { step: 'idle' }
  | { step: 'reading'; current: number; total: number }
  | { step: 'done'; added: boolean; someEmpty: boolean; truncated: boolean }
  | { step: 'failed'; problem: AiProblem | 'badImage' }

/** Reads images one by one, one request each. Text is added as each finishes, so a later error loses nothing. */
export function useImageReading(onText: (text: string) => void, onFinished: () => Promise<void>) {
  const [status, setStatus] = useState<ImageStatus>({ step: 'idle' })
  const job = useRef<AbortController | null>(null)
  /** Uses whose result is unknown, per image. Reading again reuses this id, at no extra use. */
  const pending = useRef(new Map<string, string>())
  /** Images already transcribed in an unfinished run (error or Cancel). Rerunning skips them, to not repeat text. */
  const added = useRef(new Set<string>())
  useEffect(() => () => job.current?.abort(), [])

  async function read(jobs: ImageJob[]) {
    job.current?.abort()
    const { signal } = (job.current = new AbortController())
    const result = { added: false, someEmpty: false, truncated: false }
    let problem: AiProblem | 'badImage' | null = null
    for (const [i, load] of jobs.entries()) {
      setStatus({ step: 'reading', current: i + 1, total: jobs.length })
      let image: string
      try {
        image = await load()
      } catch {
        problem = 'badImage'
        break
      }
      if (signal.aborted) break
      if (added.current.has(image)) {
        result.added = true
        continue
      }
      const requestId = pending.current.get(image) ?? newId()
      pending.current.set(image, requestId)
      const outcome = await requestTranscript({ requestId, image })
      // Cancel was pressed: keep the id so reading again gets the server's existing result at no extra use.
      if (signal.aborted) break
      const unknownResult = 'problem' in outcome && (outcome.problem === 'offline' || outcome.problem === 'busy')
      if (!unknownResult) pending.current.delete(image)
      if ('problem' in outcome) {
        problem = outcome.problem
        break
      }
      if (outcome.truncated) result.truncated = true
      if (outcome.text) {
        onText(outcome.text)
        added.current.add(image)
        result.added = true
      } else result.someEmpty = true
    }
    // Whole run done: the next image pick is a new request, even if the user has deleted the old text.
    if (!signal.aborted && !problem) added.current.clear()
    // If aborted, cancel() or a newer read has already set the status.
    if (!signal.aborted) setStatus(problem ? { step: 'failed', problem } : { step: 'done', ...result })
    await onFinished()
  }

  function cancel() {
    job.current?.abort()
    setStatus({ step: 'idle' })
  }

  /** The notes were cleared: reading old images again adds their text again. */
  function forget() {
    added.current.clear()
  }

  return { status, read, cancel, forget }
}
