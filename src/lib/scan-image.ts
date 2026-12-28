// AI に読ませて掲載にも使う写真を、サーバー側で JPEG にそろえる（2026-12-28）。
//
// iPhone から届く画像は、名乗る形式（image/webp）と中身（PNG）が違うことがあり、AI が 400 で断っていた。
// 名乗りを信じずに中身から読み直し、向きを直し、位置情報などの付随情報も落とす（sharp は既定で書き出さない）。

import sharp from 'sharp'

const MAX_EDGE = 1600

export async function toScanJpeg(input: Buffer): Promise<Buffer> {
  return sharp(input)
    .rotate() // 撮影時の向きを反映してから、向きの情報ごと落とす
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85 })
    .toBuffer()
}
