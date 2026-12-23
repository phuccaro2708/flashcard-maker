import { describe, expect, it } from 'vitest'
import { fitImage, jpegSize, parseTranscript, transcribeRequestSchema } from './aiImages'
import { fakeJpeg } from './fakeJpeg'

describe('fitImage', () => {
  it('shrinks and enlarges so the long side is 1200', () => {
    expect(fitImage(4000, 3000)).toEqual({ width: 1200, height: 900 })
    expect(fitImage(384, 512)).toEqual({ width: 900, height: 1200 })
    expect(fitImage(5000, 1)).toEqual({ width: 1200, height: 1 })
  })
})

describe('jpegSize', () => {
  it('reads the size from the frame header, skipping other segments', () => {
    expect(jpegSize(fakeJpeg(900, 1200))).toEqual({ width: 900, height: 1200 })
  })

  /** A JPEG assembled from the given bytes, after SOI. */
  const jpeg = (...bytes: number[]) => `data:image/jpeg;base64,${btoa(String.fromCharCode(0xff, 0xd8, ...bytes))}`
  const frame = (side: number) => [0xff, 0xc0, 0, 11, 8, side >> 8, side & 0xff, side >> 8, side & 0xff, 1, 1, 0x11, 0]
  const scan = [0xff, 0xda, 0, 2]

  it.each([
    // A marker without a length can shift the read position, letting a fake small frame hide the real large one.
    ['a marker without a length', jpeg(0xff, 0xd0, 0, 2, ...frame(100), ...scan)],
    ['a second frame', jpeg(...frame(100), ...frame(4000), ...scan)],
    ['a segment running past the end', jpeg(0xff, 0xe0, 0xff, 0xff, ...frame(100), ...scan)],
    ['a segment length below 2', jpeg(0xff, 0xe0, 0, 0, ...frame(100), ...scan)],
    ['no image data after the frame', jpeg(...frame(100))],
    ['another type', 'data:image/png;base64,iVBORw0KGgo='],
    ['not base64', 'data:image/jpeg;base64,%%%'],
    ['not a JPEG inside', `data:image/jpeg;base64,${btoa('hello world, not an image')}`],
    ['a web address', 'https://example.com/a.jpg'],
  ])('rejects %s', (_, url) => {
    expect(jpegSize(url)).toBeNull()
  })
})

describe('transcribeRequestSchema', () => {
  const requestId = 'b3b1c7de-7a1f-4a57-9d3e-2b1a0f4f6a10'

  it('accepts only a JPEG no larger than 1200 px', () => {
    expect(transcribeRequestSchema.safeParse({ requestId, image: fakeJpeg(1200, 800) }).success).toBe(true)
    expect(transcribeRequestSchema.safeParse({ requestId, image: fakeJpeg(1201, 800) }).success).toBe(false)
    expect(transcribeRequestSchema.safeParse({ requestId, image: 'data:image/png;base64,AAAA' }).success).toBe(false)
  })
})

describe('parseTranscript', () => {
  it('trims and removes a code fence around the whole answer', () => {
    expect(parseTranscript('  ```text\nline 1\nline 2\n```  ')).toBe('line 1\nline 2')
    expect(parseTranscript('a ``` b')).toBe('a ``` b')
  })
})
