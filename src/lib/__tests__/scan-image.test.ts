import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { toScanJpeg } from '../scan-image'
import { canvasToWebp, withTimeLimit } from '../image-resize'

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()

describe('toScanJpeg', () => {
  it('中身が PNG の画像を JPEG にし、長辺を 1600 に収める', async () => {
    const meta = await sharp(await toScanJpeg(await png(3200, 1600))).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1600, 800])
  })
  it('小さい画像は拡大しない・透明な所は白にする', async () => {
    const { data, info } = await sharp(await toScanJpeg(await png(40, 20))).raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height, data[0] > 250]).toEqual([40, 20, true])
  })
  it('撮影時の向きを反映し、付随情報（EXIF）を残さない', async () => {
    const src = await sharp({ create: { width: 60, height: 30, channels: 3, background: '#336699' } })
      .withExif({ IFD0: { Copyright: 'secret' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    expect((await sharp(src).metadata()).exif).toBeDefined()
    const meta = await sharp(await toScanJpeg(src)).metadata()
    expect([meta.width, meta.height, meta.exif]).toEqual([30, 60, undefined])
  })
  it('画像でないものは失敗にする', async () => {
    await expect(toScanJpeg(Buffer.from('not an image'))).rejects.toThrow()
  })
})

describe('canvasToWebp', () => {
  const canvas = (type: string) =>
    ({ toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['x'], { type })) }) as unknown as HTMLCanvasElement
  it('WebP を頼んで PNG が返ったとき（iPhone の Safari）は使わない', async () => {
    expect(await canvasToWebp(canvas('image/png'), 0.8)).toBeNull()
  })
  it('本当に WebP ならそのまま使う', async () => {
    expect((await canvasToWebp(canvas('image/webp'), 0.8))?.type).toBe('image/webp')
  })
})

describe('withTimeLimit', () => {
  afterEach(() => vi.useRealTimers())
  it('返ってこない処理は、時間が来たら打ち切る', async () => {
    vi.useFakeTimers()
    const p = expect(withTimeLimit(new Promise(() => {}), 1000)).rejects.toThrow('時間がかかりすぎた')
    await vi.advanceTimersByTimeAsync(1000)
    await p
  })
  it('間に合えば結果を返す', async () => {
    expect(await withTimeLimit(Promise.resolve(1), 1000)).toBe(1)
  })
})
