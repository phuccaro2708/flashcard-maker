import { describe, expect, it } from 'vitest'
import { localLanguages, normalizeLang, parseDeckVoice, pickVoice, speakableText, type VoiceInfo } from './speech'

const voice = (name: string, lang: string, localService = true, isDefault = false): VoiceInfo => ({
  name,
  lang,
  localService,
  default: isDefault,
})

const voices = [
  voice('Online English', 'en-US', false, true),
  voice('Samantha', 'en-US'),
  voice('Daniel', 'en-GB', true, true),
  voice('Linh', 'vi_VN'),
  voice('Online Vietnamese', 'vi-VN', false),
  voice('Online Japanese', 'ja-JP', false),
]

describe('normalizeLang', () => {
  it('turns Android and lower-case tags into en-US form', () => {
    expect(normalizeLang('en_US')).toBe('en-US')
    expect(normalizeLang('VI-vn')).toBe('vi-VN')
    expect(normalizeLang('zh-Hant-TW')).toBe('zh-Hant-TW')
    expect(normalizeLang('fr')).toBe('fr')
  })
})

describe('localLanguages', () => {
  it('lists only languages that have a voice on the device', () => {
    expect(localLanguages(voices)).toEqual(['en-GB', 'en-US', 'vi-VN'])
    expect(localLanguages([])).toEqual([])
  })
})

describe('pickVoice', () => {
  it('never picks a voice that is not local', () => {
    expect(pickVoice(voices, 'ja-JP')).toBeUndefined()
    expect(pickVoice(voices, 'en-US')?.name).toBe('Samantha')
    expect(pickVoice([voice('Online', 'en-US', false)], 'en-US')).toBeUndefined()
  })

  it('prefers the exact tag, then the default voice, then another region of the same language', () => {
    expect(pickVoice(voices, 'en-GB')?.name).toBe('Daniel')
    expect(pickVoice(voices, 'en-AU')?.name).toBe('Daniel')
    expect(pickVoice(voices, 'vi')?.name).toBe('Linh')
    expect(pickVoice(voices, 'vi-VN')?.name).toBe('Linh')
  })

  it('gives nothing when no language is chosen', () => {
    expect(pickVoice(voices, undefined)).toBeUndefined()
    expect(pickVoice(voices, '')).toBeUndefined()
  })
})

describe('speakableText', () => {
  it('reads a blank as a pause and keeps the hint, never the answer', () => {
    expect(speakableText('Water boils at ____ °C.')).toBe('Water boils at … °C.')
    expect(speakableText('The ____ (organ) pumps blood')).toBe('The … (organ) pumps blood')
    expect(speakableText('  plain\ntext ')).toBe('plain text')
  })
})

describe('parseDeckVoice', () => {
  it('reads saved choices and ignores broken data', () => {
    expect(parseDeckVoice('{"front":"en-US","back":"vi-VN"}')).toEqual({ front: 'en-US', back: 'vi-VN' })
    expect(parseDeckVoice('{"front":"en-US"}')).toEqual({ front: 'en-US' })
    expect(parseDeckVoice(null)).toEqual({})
    expect(parseDeckVoice('not json')).toEqual({})
    expect(parseDeckVoice('{"front":5}')).toEqual({})
  })
})
