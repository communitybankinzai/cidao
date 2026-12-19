// 雨の前のお知らせ（2026-12-19 事業主決定B「気象庁の雨雲で30分前」）。判定の部品。
// 気象庁の高解像度降水ナウキャスト（5分ごと・60分先まで・地図の画素はおよそ120m）を、登録された町の中心で読む。
// 「いま降っていない町」に「30分以内に1mm/h以上の雨」が来る見込みなら、その町の希望者へ1回だけ知らせる（3時間は重ねない）。
// - 入口は気象庁ホームページの地図が使っている JSON とタイル画像（公開の API ではない）。形が変わったら例外を投げ、送らない
// - 出典は「気象庁ホームページ」。町ごとの判定は CiDAO が加工したもの（/tenki に明記）
// - 送るのは /api/cron/rain-notify（vercel.json・10分おき・夜22時〜朝6時は送らない）
import { TOWN_CENTERS } from '@/lib/town-centers'

export const JMA_NOWC_BASE = 'https://www.jma.go.jp/bosai/jmatile/data/nowc'
export const JMA_NOWC_PAGE_URL = 'https://www.jma.go.jp/bosai/nowc/'
/** タイルの細かさ。気象庁の地図は 10 まで（11 以上は空の画像が返る：2026-12-19 実測） */
export const NOWC_ZOOM = 10
/** 何分先までを「まもなく」とみなすか */
export const RAIN_LOOKAHEAD_MIN = 30
/** 同じ町へ重ねて送らない時間 */
export const RAIN_RENOTIFY_HOURS = 3
/** 知らせる雨の強さ（mm/h）。これ未満（0〜1mm/h の色）は知らせない */
export const RAIN_MIN_MMH = 1
/** 夜は送らない（日本時間・この時刻から朝の QUIET_END まで） */
export const QUIET_START_HOUR = 22
export const QUIET_END_HOUR = 6

/** ナウキャストの色 → 雨の強さの下限（mm/h）。気象庁の凡例と同じ8段階（2026-12-19 実測で色を確かめた） */
const PALETTE: { rgb: [number, number, number]; minMmh: number }[] = [
  { rgb: [242, 242, 255], minMmh: 0 },
  { rgb: [160, 210, 255], minMmh: 1 },
  { rgb: [33, 140, 255], minMmh: 5 },
  { rgb: [0, 65, 255], minMmh: 10 },
  { rgb: [250, 245, 0], minMmh: 20 },
  { rgb: [255, 153, 0], minMmh: 30 },
  { rgb: [255, 40, 0], minMmh: 50 },
  { rgb: [180, 0, 104], minMmh: 80 },
]

/** 1画素の色から雨の強さの下限（mm/h）を返す。透明・知らない色は null（雨なし） */
export function mmhOfPixel(r: number, g: number, b: number, a: number): number | null {
  if (a === 0) return null
  for (const p of PALETTE) if (p.rgb[0] === r && p.rgb[1] === g && p.rgb[2] === b) return p.minMmh
  return null
}

/** 気象庁の呼び方（やや強い雨＝10mm/h 以上 など） */
export function rainLabel(mmh: number): string {
  if (mmh >= 80) return '猛烈な雨'
  if (mmh >= 50) return '非常に激しい雨'
  if (mmh >= 30) return '激しい雨'
  if (mmh >= 20) return '強い雨'
  if (mmh >= 10) return 'やや強い雨'
  return '雨'
}

export type TilePixel = { x: number; y: number; px: number; py: number }

/** 緯度経度 → タイル番号と、タイルの中の画素（Web メルカトル・256画素） */
export function tilePixelOf(lat: number, lon: number, z = NOWC_ZOOM): TilePixel {
  const n = 2 ** z
  const fx = ((lon + 180) / 360) * n
  const r = (lat * Math.PI) / 180
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n
  const x = Math.floor(fx)
  const y = Math.floor(fy)
  return { x, y, px: Math.min(255, Math.floor((fx - x) * 256)), py: Math.min(255, Math.floor((fy - y) * 256)) }
}

/** "20261219093500"（UTC）→ Date */
export function parseJmaTime(s: string): Date {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s)
  if (!m) throw new Error(`nowcast time: ${s}`)
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]))
}

/** 日本時間の時（0〜23） */
export function jstHour(d: Date): number {
  return (d.getUTCHours() + 9) % 24
}

export function isQuietHour(d: Date): boolean {
  const h = jstHour(d)
  return h >= QUIET_START_HOUR || h < QUIET_END_HOUR
}

/** 日本時間の「H時MM分」 */
export function jstClock(d: Date): string {
  const h = jstHour(d)
  const m = d.getUTCMinutes()
  return `${h}時${String(m).padStart(2, '0')}分`
}

export type NowcastTime = { basetime: string; validtime: string; elements?: string[] }

/** いまの観測（N1 の先頭）と、その発表の30分先までの予報（N2）を選ぶ */
export function pickTimes(n1: NowcastTime[], n2: NowcastTime[], lookaheadMin = RAIN_LOOKAHEAD_MIN): { now: NowcastTime; ahead: NowcastTime[] } {
  const now = n1[0]
  if (!now || !now.basetime || !now.validtime) throw new Error('nowcast N1 empty')
  const base = parseJmaTime(now.basetime).getTime()
  const ahead = n2
    .filter((t) => t.basetime === now.basetime)
    .filter((t) => {
      const dt = parseJmaTime(t.validtime).getTime() - base
      return dt > 0 && dt <= lookaheadMin * 60_000
    })
    .sort((a, b) => a.validtime.localeCompare(b.validtime))
  return { now, ahead }
}

export function tileUrl(t: NowcastTime, x: number, y: number, z = NOWC_ZOOM): string {
  return `${JMA_NOWC_BASE}/${t.basetime}/none/${t.validtime}/surf/hrpns/${z}/${x}/${y}.png`
}

/** タイル画像を RGBA に読んだもの（256×256） */
export type RgbaTile = { width: number; height: number; data: Uint8Array | Buffer }

/** 町の中心のまわり（3×3画素＝およそ360m四方）でいちばん強い雨（mm/h）。雨なしは null */
export function maxMmhAround(tile: RgbaTile, px: number, py: number, radius = 1): number | null {
  let best: number | null = null
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = px + dx
      const y = py + dy
      if (x < 0 || y < 0 || x >= tile.width || y >= tile.height) continue
      const i = (y * tile.width + x) * 4
      const v = mmhOfPixel(tile.data[i], tile.data[i + 1], tile.data[i + 2], tile.data[i + 3])
      if (v !== null && (best === null || v > best)) best = v
    }
  }
  return best
}

export type TownRain = {
  town: string
  /** いま（観測）の雨の強さの下限。雨なしは null */
  nowMmh: number | null
  /** 30分以内に RAIN_MIN_MMH 以上になる最初の時刻（無ければ null） */
  startAt: Date | null
  /** 30分以内でいちばん強い雨（mm/h） */
  peakMmh: number | null
}

/** 町ごとの「いま」と「30分以内」を読む。fetchTile は 1枚を RGBA で返す（同じタイルは1回だけ読む） */
export async function readTownRain(
  towns: string[],
  times: { now: NowcastTime; ahead: NowcastTime[] },
  fetchTile: (url: string) => Promise<RgbaTile>,
): Promise<TownRain[]> {
  const cache = new Map<string, Promise<RgbaTile>>()
  const get = (t: NowcastTime, x: number, y: number) => {
    const url = tileUrl(t, x, y)
    let p = cache.get(url)
    if (!p) {
      p = fetchTile(url)
      cache.set(url, p)
    }
    return p
  }
  const out: TownRain[] = []
  for (const town of towns) {
    const c = TOWN_CENTERS[town]
    if (!c) continue
    const tp = tilePixelOf(c[0], c[1])
    const nowMmh = maxMmhAround(await get(times.now, tp.x, tp.y), tp.px, tp.py)
    let startAt: Date | null = null
    let peakMmh: number | null = null
    for (const t of times.ahead) {
      const v = maxMmhAround(await get(t, tp.x, tp.y), tp.px, tp.py)
      if (v === null || v < RAIN_MIN_MMH) continue
      if (!startAt) startAt = parseJmaTime(t.validtime)
      if (peakMmh === null || v > peakMmh) peakMmh = v
    }
    out.push({ town, nowMmh, startAt, peakMmh })
  }
  return out
}

/**
 * 知らせる町を選ぶ。
 * - いま降っていない（RAIN_MIN_MMH 未満）
 * - 30分以内に RAIN_MIN_MMH 以上の雨の見込み
 * - その町へ RAIN_RENOTIFY_HOURS 以内に送っていない（lastNotified は町名→最後に送った時刻）
 */
export function pickTownsToNotify(rains: TownRain[], lastNotified: Map<string, Date>, now: Date): TownRain[] {
  const limit = now.getTime() - RAIN_RENOTIFY_HOURS * 3600_000
  return rains.filter((r) => {
    if (!r.startAt) return false
    if (r.nowMmh !== null && r.nowMmh >= RAIN_MIN_MMH) return false
    const last = lastNotified.get(r.town)
    return !last || last.getTime() < limit
  })
}

/** お知らせの文面。町名は受け取る本人にしか見えない */
export function rainNotice(r: TownRain): { title: string; body: string } {
  const label = rainLabel(r.peakMmh ?? RAIN_MIN_MMH)
  return {
    title: `☔ まもなく${label}（${r.town}）`,
    body: `${r.startAt ? jstClock(r.startAt) : 'まもなく'}ごろから降りだす見込みです。気象庁の降水ナウキャストをもとにした目安です。`,
  }
}
