// 画像をクライアント側で正方形クロップ + 指定サイズに縮小し、WebP（失敗時 JPEG）の Blob として返す。
// アバター用途: 256×256 まで縮小、品質 0.85。
// 注意: SSR では使えない（document/createElement('canvas') を使う）。

export type ResizeOptions = {
  size?: number             // 出力辺長 (px)
  quality?: number          // 0..1
  preferWebp?: boolean      // 既定 true
}

export type ResizeResult = {
  blob: Blob
  extension: 'webp' | 'jpg'
  width: number
  height: number
  originalBytes: number
  outputBytes: number
}

export function resizeImageToSquare(file: File, opts: ResizeOptions = {}): Promise<ResizeResult> {
  return withTimeLimit(resizeToSquare(file, opts))
}

async function resizeToSquare(file: File, opts: ResizeOptions): Promise<ResizeResult> {
  const size = Math.max(32, Math.floor(opts.size ?? 256))
  const quality = Math.min(1, Math.max(0.1, opts.quality ?? 0.85))
  const preferWebp = opts.preferWebp ?? true

  // createImageBitmap は EXIF orientation を自動補正する（imageOrientation: 'from-image'）
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    // Safari 古版など fallback: HTMLImageElement 経由（EXIF 回転は失われる可能性あり）
    bitmap = await loadViaImage(file)
  }

  try {
    const srcW = bitmap.width
    const srcH = bitmap.height
    const cropSize = Math.min(srcW, srcH)
    const sx = Math.floor((srcW - cropSize) / 2)
    const sy = Math.floor((srcH - cropSize) / 2)

    // 元画像が出力サイズより小さければ縮小せず元辺長を維持（拡大はしない）
    const outSize = Math.min(size, cropSize)

    const canvas = document.createElement('canvas')
    canvas.width = outSize
    canvas.height = outSize
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d context が取得できません')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, sx, sy, cropSize, cropSize, 0, 0, outSize, outSize)

    let blob: Blob | null = null
    let extension: 'webp' | 'jpg' = 'jpg'
    if (preferWebp) {
      blob = await canvasToWebp(canvas, quality)
      if (blob) extension = 'webp'
    }
    if (!blob) {
      fillWhiteBehind(ctx, canvas)
      blob = await canvasToBlob(canvas, 'image/jpeg', quality)
      extension = 'jpg'
    }
    if (!blob) throw new Error('画像の変換に失敗しました')

    return {
      blob,
      extension,
      width: outSize,
      height: outSize,
      originalBytes: file.size,
      outputBytes: blob.size,
    }
  } finally {
    if ('close' in bitmap) bitmap.close()
  }
}

// 縦横比を保ったまま長辺を maxEdge に縮小（拡大はしない）。FreeFree 等の自由縦横画像用。
type AspectOptions = { maxEdge?: number; quality?: number; preferWebp?: boolean }

export function resizeImagePreserveAspect(file: File, opts: AspectOptions = {}): Promise<ResizeResult> {
  return withTimeLimit(resizePreserveAspect(file, opts))
}

async function resizePreserveAspect(file: File, opts: AspectOptions): Promise<ResizeResult> {
  const maxEdge = Math.max(64, Math.floor(opts.maxEdge ?? 1200))
  const quality = Math.min(1, Math.max(0.1, opts.quality ?? 0.82))
  const preferWebp = opts.preferWebp ?? true

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    bitmap = await loadViaImage(file)
  }

  try {
    const srcW = bitmap.width
    const srcH = bitmap.height
    const longEdge = Math.max(srcW, srcH)
    const scale = longEdge > maxEdge ? maxEdge / longEdge : 1
    const outW = Math.round(srcW * scale)
    const outH = Math.round(srcH * scale)

    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d context が取得できません')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, srcW, srcH, 0, 0, outW, outH)

    let blob: Blob | null = null
    let extension: 'webp' | 'jpg' = 'jpg'
    if (preferWebp) {
      blob = await canvasToWebp(canvas, quality)
      if (blob) extension = 'webp'
    }
    if (!blob) {
      fillWhiteBehind(ctx, canvas)
      blob = await canvasToBlob(canvas, 'image/jpeg', quality)
      extension = 'jpg'
    }
    if (!blob) throw new Error('画像の変換に失敗しました')

    return { blob, extension, width: outW, height: outH, originalBytes: file.size, outputBytes: blob.size }
  } finally {
    if ('close' in bitmap) bitmap.close()
  }
}

// 端末の中の変換が返ってこないことがあり、「読み取り中…」のまま止まっていた（2026-12-28）。待つ時間に上限を付ける
export const RESIZE_TIME_LIMIT_MS = 15_000

export function withTimeLimit<T>(work: Promise<T>, ms: number = RESIZE_TIME_LIMIT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('画像の準備に時間がかかりすぎたため、中止しました。もう一度お試しください。')),
      ms,
    )
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

// iPhone の Safari は WebP を書き出せず、WebP を頼んでも PNG を返す（null にはならない）。
// そのまま「WebP」として送ると、AI の読み取りが「形式が違う」と断る（2026-12-28）。中身を見て、違えば使わない
export async function canvasToWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const blob = await canvasToBlob(canvas, 'image/webp', quality)
  return blob?.type === 'image/webp' ? blob : null
}

// JPEG は透明を持てず、透明な所が黒くなる。書き出す前に、絵の後ろへ白を敷く
function fillWhiteBehind(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
  ctx.globalCompositeOperation = 'destination-over'
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality))
}

function loadViaImage(file: File): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = async () => {
      try {
        const bmp = await createImageBitmap(img)
        URL.revokeObjectURL(url)
        resolve(bmp)
      } catch (e) {
        URL.revokeObjectURL(url)
        reject(e)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('画像の読み込みに失敗しました'))
    }
    img.src = url
  })
}
