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

// 印西市とその周りだけ受ける（成田・白井・佐倉・栄・我孫子・柏の一部まで）
const BOX = { west: 139.95, south: 35.70, east: 140.35, north: 35.92 }

export type IceInput = { deviceId?: unknown; kind?: unknown; lat?: unknown; lng?: unknown; observedAt?: unknown; note?: unknown }
export type IceRow = { device_id: string; kind: IceKind; latitude: number; longitude: number; observed_at: string; note: string }

export function parseIceReport(body: IceInput, now = Date.now()): { row: IceRow } | { error: string } {
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) return { error: 'invalid_device_id' }
  const kind = typeof body.kind === 'string' && (ICE_KINDS as readonly string[]).includes(body.kind) ? body.kind as IceKind : 'ice'
  const lat = Number(body.lat), lng = Number(body.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { error: 'invalid_position' }
  if (lat < BOX.south || lat > BOX.north || lng < BOX.west || lng > BOX.east) return { error: 'out_of_area' }
  // 見た時刻：無ければ今。未来（5分の端末の時計のずれまでは許す）と24時間より前は受けない
  const observed = body.observedAt == null || body.observedAt === '' ? now : Date.parse(String(body.observedAt))
  if (!Number.isFinite(observed)) return { error: 'invalid_observed_at' }
  if (observed > now + 5 * 60_000) return { error: 'observed_in_future' }
  if (observed < now - ICE_SHOW_HOURS * 3600_000) return { error: 'observed_too_old' }
  const note = typeof body.note === 'string' ? body.note.replace(/\s+/g, ' ').trim().slice(0, ICE_MAX_NOTE) : ''
  return { row: { device_id: deviceId, kind, latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lng * 1e6) / 1e6, observed_at: new Date(Math.min(observed, now)).toISOString(), note } }
}

export type IcePublic = { id: string; kind: IceKind; lat: number; lng: number; observedAt: string; createdAt: string; note: string; hidden?: boolean }

// 一般向けの形。端末ID・IP ハッシュは出さない
export function toPublicIce(row: Record<string, unknown>, withHidden = false): IcePublic {
  const out: IcePublic = {
    id: String(row.id), kind: (ICE_KINDS as readonly string[]).includes(String(row.kind)) ? row.kind as IceKind : 'ice',
    lat: Number(row.latitude), lng: Number(row.longitude),
    observedAt: String(row.observed_at), createdAt: String(row.created_at), note: String(row.note ?? ''),
  }
  if (withHidden) out.hidden = Boolean(row.hidden)
  return out
}
