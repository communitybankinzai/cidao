// 道路の凍結・積雪の地点登録（2026-12-22 雪の日・事業主決定A「凍結専用の地点登録」）。
// 大雨の「通れた道・通れない道」とは別の仕組み。あとで凍結の機能だけを別の画面に切り分けられるよう、
// 受け付けの決まり（ここ）・API（/api/disaster/ice-reports）・表（disaster_ice_reports）をまとめて分けておく。

export const ICE_TABLE = 'disaster_ice_reports'
// melted＝溶けていた（凍っていなかった）。2026-12-22 事業主「『溶けていた』と登録できるボタンも足して」
export const ICE_KINDS = ['ice', 'snow', 'melted'] as const
export type IceKind = (typeof ICE_KINDS)[number]
export const ICE_SHOW_HOURS = 24          // 地図に出すのは見た時刻から24時間
export const ICE_MAX_NOTE = 120
export const ICE_MIN_INTERVAL_SECONDS = 60 // 同じ端末・同じ回線からの連投の間隔
export const ICE_UNDO_MINUTES = 10        // 本人が取り消せるのは送ってから10分
// 線で登録するとき（2026-12-22 事業主「冠水マップと同様、線でも表記できるように」）
export const ICE_PATH_MAX_POINTS = 300
export const ICE_PATH_MAX_M = 10_000      // 1本の線は10kmまで

// 印西市とその周りだけ受ける（成田・白井・佐倉・栄・我孫子・柏の一部まで）
const BOX = { west: 139.95, south: 35.70, east: 140.35, north: 35.92 }

export type IceInput = { deviceId?: unknown; kind?: unknown; lat?: unknown; lng?: unknown; path?: unknown; observedAt?: unknown; note?: unknown }
export type IcePath = [number, number][]
export type IceRow = { device_id: string; kind: IceKind; latitude: number; longitude: number; path: IcePath | null; observed_at: string; note: string }

const inBox = (lat: number, lng: number) => lat >= BOX.south && lat <= BOX.north && lng >= BOX.west && lng <= BOX.east
const round6 = (v: number) => Math.round(v * 1e6) / 1e6

function meters(a: [number, number], b: [number, number]) {
  const my = 111_320, mx = 111_320 * Math.cos((a[0] * Math.PI) / 180)
  return Math.hypot((b[0] - a[0]) * my, (b[1] - a[1]) * mx)
}

// 線：[[緯度,経度], ...]。続けて同じ点は1つにまとめる。2点未満・300点超・範囲外・10km超は受けない
export function parseIcePath(value: unknown): { path: IcePath } | { error: string } {
  if (!Array.isArray(value)) return { error: 'invalid_path' }
  const path: IcePath = []
  for (const item of value) {
    if (!Array.isArray(item) || item.length < 2) return { error: 'invalid_path' }
    const lat = Number(item[0]), lng = Number(item[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { error: 'invalid_path' }
    if (!inBox(lat, lng)) return { error: 'out_of_area' }
    const point: [number, number] = [round6(lat), round6(lng)]
    const last = path[path.length - 1]
    if (last && last[0] === point[0] && last[1] === point[1]) continue
    path.push(point)
  }
  if (path.length < 2 || path.length > ICE_PATH_MAX_POINTS) return { error: 'invalid_path' }
  let total = 0
  for (let i = 1; i < path.length; i++) total += meters(path[i - 1], path[i])
  if (total > ICE_PATH_MAX_M) return { error: 'path_too_long' }
  return { path }
}

// 線の長さの真ん中にあたる点（地点として扱うときの代表点）
export function pathMidpoint(path: IcePath): [number, number] {
  const legs = path.slice(1).map((p, i) => meters(path[i], p))
  const half = legs.reduce((a, b) => a + b, 0) / 2
  let run = 0
  for (let i = 0; i < legs.length; i++) {
    if (run + legs[i] >= half && legs[i] > 0) {
      const t = (half - run) / legs[i], a = path[i], b = path[i + 1]
      return [round6(a[0] + (b[0] - a[0]) * t), round6(a[1] + (b[1] - a[1]) * t)]
    }
    run += legs[i]
  }
  return path[0]
}

export function parseIceReport(body: IceInput, now = Date.now()): { row: IceRow } | { error: string } {
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) return { error: 'invalid_device_id' }
  const kind = typeof body.kind === 'string' && (ICE_KINDS as readonly string[]).includes(body.kind) ? body.kind as IceKind : 'ice'
  let path: IcePath | null = null
  let lat: number, lng: number
  if (body.path != null) {
    const parsedPath = parseIcePath(body.path)
    if ('error' in parsedPath) return parsedPath
    path = parsedPath.path;
    [lat, lng] = pathMidpoint(path)
  } else {
    lat = Number(body.lat); lng = Number(body.lng)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { error: 'invalid_position' }
    if (!inBox(lat, lng)) return { error: 'out_of_area' }
  }
  // 見た時刻：無ければ今。未来（5分の端末の時計のずれまでは許す）と24時間より前は受けない
  const observed = body.observedAt == null || body.observedAt === '' ? now : Date.parse(String(body.observedAt))
  if (!Number.isFinite(observed)) return { error: 'invalid_observed_at' }
  if (observed > now + 5 * 60_000) return { error: 'observed_in_future' }
  if (observed < now - ICE_SHOW_HOURS * 3600_000) return { error: 'observed_too_old' }
  const note = typeof body.note === 'string' ? body.note.replace(/\s+/g, ' ').trim().slice(0, ICE_MAX_NOTE) : ''
  return { row: { device_id: deviceId, kind, latitude: round6(lat), longitude: round6(lng), path, observed_at: new Date(Math.min(observed, now)).toISOString(), note } }
}

export type IcePublic = { id: string; kind: IceKind; lat: number; lng: number; path?: IcePath; observedAt: string; createdAt: string; note: string; hidden?: boolean }

// 表から読んだ path を、地図に渡せる形だけにして返す（壊れていたら付けない）
export function publicPath(value: unknown): IcePath | undefined {
  if (!Array.isArray(value) || value.length < 2) return undefined
  const out = value.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] as [number, number] : null))
  return out.every((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1])) ? out as IcePath : undefined
}

// 一般向けの形。端末ID・IP ハッシュは出さない
export function toPublicIce(row: Record<string, unknown>, withHidden = false): IcePublic {
  const out: IcePublic = {
    id: String(row.id), kind: (ICE_KINDS as readonly string[]).includes(String(row.kind)) ? row.kind as IceKind : 'ice',
    lat: Number(row.latitude), lng: Number(row.longitude),
    observedAt: String(row.observed_at), createdAt: String(row.created_at), note: String(row.note ?? ''),
  }
  const path = publicPath(row.path)
  if (path) out.path = path
  if (withHidden) out.hidden = Boolean(row.hidden)
  return out
}
