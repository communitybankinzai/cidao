// 食レポ飲食店マップ（CBIサイト site/gourmet-map）の入力の検査。
// 市民が SNS の食レポの URL を飲食店のピンに付ける。写真は「自分の投稿」のときだけ1枚。
// 2026-11-06 事業主決定：お店＝OpenStreetMap＋市民の登録（＋FreeFreeの飲食の掲載）／すぐ公開・運営が伏せる／匿名で貼れる
// ／他人の投稿も貼れる（写真は出さずリンクだけ）。

import { GOURMET_AREAS, type GourmetAreaKind } from '@/lib/gourmet-areas'

// 登録できる範囲＝印西市（inzai）＋周辺の市町（near：白井・栄町・柏・我孫子・成田・佐倉）の市域（2026-11-13 事業主決定・案2）。
// 以前は緯度・経度の四角形で、八千代・船橋・富里などが混ざっていた。市町は site/gourmet-map/pipeline/make_areas.py の NEAR で決め、
// 同じスクリプトが gourmet-areas.ts を書き出す（手で直さない）。食レポマップの地図の一覧（osm-shops.json の area）とそろう

export const MAX_COMMENT = 100
export const MAX_SHOP_NAME = 60
export const MAX_ADDRESS = 100
export const MAX_HANDLE = 40

// 貼れる URL の行き先。SNS とブログだけにする（広告サイト・短縮URLで行き先を隠すものは受けない）
const PLATFORMS: Array<{ id: string; label: string; hosts: RegExp }> = [
  { id: 'instagram', label: 'Instagram', hosts: /(^|\.)instagram\.com$/ },
  { id: 'threads', label: 'Threads', hosts: /(^|\.)threads\.(net|com)$/ },
  { id: 'x', label: 'X', hosts: /(^|\.)(x|twitter)\.com$/ },
  { id: 'tiktok', label: 'TikTok', hosts: /(^|\.)tiktok\.com$/ },
  { id: 'youtube', label: 'YouTube', hosts: /(^|\.)(youtube\.com|youtu\.be)$/ },
  { id: 'facebook', label: 'Facebook', hosts: /(^|\.)(facebook\.com|fb\.watch)$/ },
  { id: 'bluesky', label: 'Bluesky', hosts: /(^|\.)bsky\.app$/ },
  { id: 'lemon8', label: 'Lemon8', hosts: /(^|\.)lemon8-app\.com$/ },
  { id: 'note', label: 'note', hosts: /(^|\.)note\.com$/ },
  { id: 'ameblo', label: 'アメブロ', hosts: /(^|\.)ameblo\.jp$/ },
  { id: 'hatena', label: 'はてなブログ', hosts: /(^|\.)(hatenablog\.(com|jp)|hateblo\.jp|hatenadiary\.(com|jp))$/ },
]

export type GourmetUrl = { url: string; platform: string; platformLabel: string; handle: string | null }

/** SNS の投稿 URL を確かめて、媒体と（URL から分かれば）投稿者名を返す。受けない URL は null */
export function parseSnsUrl(raw: unknown): GourmetUrl | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text || text.length > 500 || /[\u0000-\u001f\u007f\s]/.test(text)) return null
  let url: URL
  try { url = new URL(text) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '')
  const platform = PLATFORMS.find((p) => p.hosts.test(host))
  if (!platform) return null
  const segs = url.pathname.split('/').filter(Boolean)
  if (segs.length === 0) return null // トップページやプロフィールだけの URL は投稿ではない
  // 追跡用のパラメータは落とす（igsh・utm など）。YouTube の v だけは残す
  const kept = new URLSearchParams()
  if (platform.id === 'youtube' && url.searchParams.get('v')) kept.set('v', url.searchParams.get('v') as string)
  url.search = kept.toString()
  url.hash = ''
  return { url: url.href, platform: platform.id, platformLabel: platform.label, handle: handleFromUrl(platform.id, host, segs) }
}

function cleanHandle(value: string | undefined): string | null {
  if (!value) return null
  const v = decodeURIComponent(value).replace(/^@/, '')
  return /^[A-Za-z0-9._-]{1,40}$/.test(v) ? v : null
}

function handleFromUrl(platform: string, host: string, segs: string[]): string | null {
  switch (platform) {
    case 'x': return segs[1] === 'status' ? cleanHandle(segs[0]) : null
    case 'threads':
    case 'tiktok': return segs[0]?.startsWith('@') ? cleanHandle(segs[0]) : null
    case 'bluesky': return segs[0] === 'profile' && segs[2] === 'post' ? cleanHandle(segs[1]) : null
    case 'note':
    case 'ameblo': return cleanHandle(segs[0])
    case 'hatena': return cleanHandle(host.split('.')[0])
    case 'instagram': return segs.length >= 3 && (segs[1] === 'p' || segs[1] === 'reel') ? cleanHandle(segs[0]) : null
    default: return null
  }
}

/** 投稿者名（任意）。@ は外して英数字と . _ - だけ */
export function normalizeHandle(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string') return undefined
  const v = raw.trim().replace(/^@/, '')
  if (!v) return null
  return /^[A-Za-z0-9._-]{1,40}$/.test(v) ? v : undefined
}

/** ひとこと・店名・住所などの短い文。制御文字は受けない。長すぎれば undefined */
export function normalizeText(raw: unknown, max: number): string | null | undefined {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') return undefined
  const v = raw.replace(/\s+/g, ' ').trim()
  if (!v) return null
  if ([...v].length > max || /[\u0000-\u001f\u007f]/.test(v)) return undefined
  return v
}

function inRing(lon: number, lat: number, ring: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const AREA_INDEX = GOURMET_AREAS.map((a) => {
  const xs = a.polygons.flatMap((p) => p[0].map((c) => c[0]))
  const ys = a.polygons.flatMap((p) => p[0].map((c) => c[1]))
  return { ...a, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const }
}).sort((x, y) => (x.area === 'inzai' ? -1 : 0) - (y.area === 'inzai' ? -1 : 0))

/** 'inzai'（印西市内）・'near'（周辺の市町）・null（範囲外）。市境の穴（飛び地の外）は外として扱う */
export function gourmetAreaOf(lat: number, lon: number): GourmetAreaKind | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  for (const a of AREA_INDEX) {
    const [w, s, e, n] = a.box
    if (lon < w || lon > e || lat < s || lat > n) continue
    if (a.polygons.some((p) => inRing(lon, lat, p[0]) && !p.slice(1).some((h) => inRing(lon, lat, h)))) return a.area
  }
  return null
}

export function insideGourmetArea(lat: number, lon: number) {
  return gourmetAreaOf(lat, lon) !== null
}

// 千葉県の外枠（境界データは持たない粗い四角）。運営が承認で足すお店だけに使う（2026-11-14 事業主決定：県内ならとりあえず登録）
const CHIBA_BOX = { south: 34.89, north: 36.13, west: 139.72, east: 140.88 }

/** 千葉県内か。座標が県の外枠にあり、かつ住所に「千葉県」が入っていること（東京・茨城・埼玉との境の取り違えを防ぐ） */
export function insideChibaPrefecture(lat: number, lon: number, address: string | null | undefined): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  if (lat < CHIBA_BOX.south || lat > CHIBA_BOX.north || lon < CHIBA_BOX.west || lon > CHIBA_BOX.east) return false
  return String(address ?? '').normalize('NFKC').includes('千葉県')
}

/** 範囲内なら市町の名前（印西市・白井市…）。範囲外は null。SNS 巡回の照合で地域の手がかりと突き合わせる（2026-11-13） */
export function gourmetMunicipalityOf(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  for (const a of AREA_INDEX) {
    const [w, s, e, n] = a.box
    if (lon < w || lon > e || lat < s || lat > n) continue
    if (a.polygons.some((p) => inRing(lon, lat, p[0]) && !p.slice(1).some((h) => inRing(lon, lat, h)))) return a.name
  }
  return null
}

export function roundCoord(v: number) {
  return Math.round(v * 1e6) / 1e6
}

// お店の参照：osm:n123 / osm:w123 / osm:r123（OpenStreetMap）・poi:<12桁の16進>（OpenPOI API 由来・osm と同じ一覧ファイル）
// ・shop:<uuid>（市民の登録）・ff:<uuid>（FreeFreeの掲載）
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
export type ShopRef = { kind: 'osm' | 'poi' | 'shop' | 'ff'; ref: string; id: string }
export function parseShopRef(raw: unknown): ShopRef | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim().toLowerCase()
  let m = /^osm:([nwr]\d{1,12})$/.exec(v)
  if (m) return { kind: 'osm', ref: v, id: m[1] }
  m = /^poi:([0-9a-f]{12})$/.exec(v)
  if (m) return { kind: 'poi', ref: v, id: m[1] }
  m = new RegExp(`^(shop|ff):(${UUID})$`).exec(v)
  if (m) return { kind: m[1] as 'shop' | 'ff', ref: v, id: m[2] }
  return null
}

/** Instagram の投稿 URL から投稿の記号（shortcode）を取る。/p/・/reel/・/reels/・/tv/、前にアカウント名が付く形も（2026-12-16） */
export function instagramShortcode(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  if (!/(^|\.)instagram\.com$/i.test(u.hostname)) return null
  const segs = u.pathname.split('/').filter(Boolean)
  const i = segs.findIndex((s) => ['p', 'reel', 'reels', 'tv'].includes(s.toLowerCase()))
  const code = i >= 0 ? segs[i + 1] : undefined
  return code && /^[A-Za-z0-9_-]{5,40}$/.test(code) ? code : null
}
