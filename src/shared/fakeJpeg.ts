/** Test use only: the start of a JPEG of a given size, enough to read the size from. */
export function fakeJpeg(width: number, height: number): string {
  const word = (n: number) => [n >> 8, n & 0xff]
  const bytes = [
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0, 4, 0, 0, // another segment comes first
    0xff, 0xc0, 0, 11, 8, ...word(height), ...word(width), 1, 1, 0x11, 0,
    0xff, 0xda, 0, 2, // start of the image data
    0xff, 0xd9,
  ]
  return `data:image/jpeg;base64,${btoa(String.fromCharCode(...bytes))}`
}
