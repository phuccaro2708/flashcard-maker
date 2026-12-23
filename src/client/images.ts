import { fitImage } from '../shared/aiImages'

/** One image waiting to be read: an image file or a scanned PDF page. Built only when its turn comes, to save memory. */
export type ImageJob = () => Promise<string>

/** Draws on a white canvas and exports JPEG, because a transparent background would turn black. */
export async function toJpeg(
  width: number,
  height: number,
  draw: (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => void | Promise<void>,
): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No canvas')
  // Phone photos are scaled down several-fold; the default 'low' loses the strokes of text.
  context.imageSmoothingQuality = 'high'
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  await draw(canvas, context)
  const url = canvas.toDataURL('image/jpeg', 0.85)
  // Free the memory right away: Safari limits the total canvas area.
  canvas.width = canvas.height = 0
  return url
}

/** An image the user picked, turned upright with its long side at 1,200 px. The image is not stored. */
export async function imageToJpeg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const { width, height } = fitImage(bitmap.width, bitmap.height)
    return await toJpeg(width, height, (_, context) => context.drawImage(bitmap, 0, 0, width, height))
  } finally {
    bitmap.close()
  }
}
