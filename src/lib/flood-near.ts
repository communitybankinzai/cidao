// 冠水した道路の「近くの町」を求める（2026-12-07 事業主決定A）。
// 通れない冠水道路が追加されたとき、その地点から町の中心まで約1.5km以内の町を返す。
// その町をマイページで登録し、「近くの冠水道路を受け取る」を入れた会員にだけ知らせる（notify.ts の notifyFloodNearResidents）。
// クライアントの画面（マイページの説明）も読むので、サーバー専用の処理は置かない。
import { TOWN_CENTERS } from '@/lib/town-centers'

/** 町の中心から、この距離以内の冠水を「近く」とみなす */
export const FLOOD_NEAR_RADIUS_KM = 1.5

export type LatLon = readonly [number, number]

/** 2点間の距離（km・球面の近似） */
export function distanceKm(a: LatLon, b: LatLon): number {
  const R = 6371
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b[0] - a[0])
  const dLon = toRad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * 冠水の地点（線のときはその点すべて）のどれかから、中心が radiusKm 以内にある町名の一覧。
 * 座標の無い・おかしい点は無視する。
 */
export function townsNearPoints(points: readonly LatLon[], radiusKm = FLOOD_NEAR_RADIUS_KM): string[] {
  const valid = points.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
  if (valid.length === 0) return []
  const out: string[] = []
  for (const [town, center] of Object.entries(TOWN_CENTERS)) {
    if (valid.some((p) => distanceKm(p, center) <= radiusKm)) out.push(town)
  }
  return out
}
