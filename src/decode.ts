import { BinaryBitmap, EAN13Reader, GlobalHistogramBinarizer, RGBLuminanceSource } from '@zxing/library'
import { isIsbn } from '../shared/isbn.ts'

// Read a horizontal band, locally, at a bounded resolution. ZXing looks for
// candidate rows from the centre out, in both directions.
export function makeDecoder() {
  const reader = new EAN13Reader()
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas unavailable')
  return (video: HTMLVideoElement) => {
    if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return
    const width = Math.min(1280, video.videoWidth)
    const sourceHeight = Math.min(video.videoHeight, video.videoWidth * 0.32)
    const height = Math.round((sourceHeight * width) / video.videoWidth)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    ctx.drawImage(
      video,
      0,
      (video.videoHeight - sourceHeight) / 2,
      video.videoWidth,
      sourceHeight,
      0,
      0,
      width,
      height,
    )
    const pixels = ctx.getImageData(0, 0, width, height).data
    const grey = new Uint8ClampedArray(width * height)
    for (let i = 0; i < grey.length; i++)
      grey[i] = (pixels[4 * i] + 2 * pixels[4 * i + 1] + pixels[4 * i + 2]) >> 2
    const image = new BinaryBitmap(
      new GlobalHistogramBinarizer(new RGBLuminanceSource(grey, width, height)),
    )
    try {
      const code = reader.decode(image).getText()
      if (isIsbn(code)) return code
    } catch {
      /* No complete EAN-13 in this frame. */
    }
  }
}
