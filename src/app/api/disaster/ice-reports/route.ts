// 防災MAP「🧊 凍結・雪」の地点登録 API（2026-12-22 事業主決定A「凍結専用の地点登録」）。
// GET   : 見た時刻から24時間以内の地点（一般向け・hidden を除く）。?all=1＋合言葉で運営向け（伏せたものも・48時間）
//         ?history=1 で過去の記録（1年分・場所と種類と時刻だけ。地図の「前に凍った場所」用・2026-12-22 事業主決定A）
// POST  : 閲覧者が地図で指した1地点、または道に沿ってなぞった線（path・2026-12-22）を保存する（匿名・端末IDと IP ハッシュで間隔制限）
// DELETE: ?id=&deviceId= で本人の取り消し（同じ端末・送ってから10分以内。行は消さず hidden=true）
// PATCH : 運営が伏せる／戻す（?id=・body {hidden}・合言葉）
// 大雨の passed-roads とは別にしてある（雨量の照合・冠水の通知を付けないため）。決まりは src/lib/disaster-ice-reports.ts
import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import {
  ICE_MIN_INTERVAL_SECONDS, ICE_SHOW_HOURS, ICE_TABLE, ICE_UNDO_MINUTES, parseIceReport, publicPath, toPublicIce, type IceInput,
} from '@/lib/disaster-ice-reports'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PUBLIC_ORIGINS = new Set([
  'https://communitybankinzai.github.io',
  'http://127.0.0.1:4173', 'http://localhost:4173',
  'http://127.0.0.1:8766', 'http://localhost:8766',
])

function corsHeaders(request: Request) {
  const origin = request.headers.get('origin') ?? ''
  return {
    'Access-Control-Allow-Origin': PUBLIC_ORIGINS.has(origin) ? origin : 'https://communitybankinzai.github.io',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-moderation-key',
    'Access-Control-Max-Age': '86400', Vary: 'Origin', 'Cache-Control': 'no-store',
  }
}

function json(request: Request, body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: corsHeaders(request) })
}

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

// 通れた道 API と同じ合言葉（DISASTER_MODERATION_KEY、無ければ CRON_SECRET）
function isModerator(request: Request) {
  const key = process.env.DISASTER_MODERATION_KEY || process.env.CRON_SECRET || ''
  const given = request.headers.get('x-moderation-key') ?? ''
  return Boolean(key) && given.length >= 16 && given === key
}

function ipHash(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || ''
  return ip ? createHash('sha256').update(`ice-reports:${ip}`).digest('hex').slice(0, 32) : ''
}

const COLUMNS = 'id, kind, latitude, longitude, path, observed_at, created_at, note, hidden'

export async function GET(request: Request) {
  const supabase = serviceClient()
  if (!supabase) return json(request, { error: 'server_not_configured' }, 503)
  const wantAll = new URL(request.url).searchParams.has('all')
  if (wantAll && !isModerator(request)) return json(request, { error: 'forbidden' }, 403)
  if (new URL(request.url).searchParams.has('history')) {
    // 過去の記録：伏せたものは除き、メモは出さない（場所・種類・見た時刻だけ）
    const yearAgo = new Date(Date.now() - 366 * 24 * 3600_000).toISOString()
    const { data, error } = await supabase.from(ICE_TABLE).select('id, kind, latitude, longitude, path, observed_at')
      .eq('hidden', false).gte('observed_at', yearAgo).order('observed_at', { ascending: false }).limit(2000)
    if (error) return json(request, { error: 'read_failed' }, 500)
    const response = json(request, {
      generatedAt: new Date().toISOString(),
      history: (data ?? []).map((r) => {
        const path = publicPath(r.path)
        return { id: String(r.id), kind: String(r.kind), lat: Number(r.latitude), lng: Number(r.longitude), ...(path ? { path } : {}), observedAt: String(r.observed_at) }
      }),
      note: '防災MAPの閲覧者が過去に登録した凍結・積雪の地点です（匿名・未確認）。',
    })
    response.headers.set('Cache-Control', 'public, max-age=0, s-maxage=600, stale-while-revalidate=1200')
    return response
  }
  const since = new Date(Date.now() - (wantAll ? 48 : ICE_SHOW_HOURS) * 3600_000).toISOString()
  let query = supabase.from(ICE_TABLE).select(COLUMNS).gte('observed_at', since).order('observed_at', { ascending: false }).limit(500)
  if (!wantAll) query = query.eq('hidden', false)
  const { data, error } = await query
  if (error) return json(request, { error: 'read_failed' }, 500)
  const response = json(request, {
    generatedAt: new Date().toISOString(), showHours: ICE_SHOW_HOURS,
    reports: (data ?? []).map((row) => toPublicIce(row as Record<string, unknown>, wantAll)),
    note: '防災MAPの閲覧者が登録した凍結・積雪の地点です（匿名・未確認）。いま凍っているかどうかを保証しません。',
  })
  // 一般向けだけ配信側で60秒使い回す（登録した本人には画面側で即時に足して見せる）
  if (!wantAll) response.headers.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=120')
  return response
}

export async function POST(request: Request) {
  const supabase = serviceClient()
  if (!supabase) return json(request, { error: 'server_not_configured' }, 503)
  let body: IceInput
  try { body = await request.json() } catch { return json(request, { error: 'invalid_json' }, 400) }
  const parsed = parseIceReport(body)
  if ('error' in parsed) return json(request, { error: parsed.error }, 400)
  const hash = ipHash(request)
  const since = new Date(Date.now() - ICE_MIN_INTERVAL_SECONDS * 1000).toISOString()
  const recentFilter = hash ? `device_id.eq.${parsed.row.device_id},ip_hash.eq.${hash}` : `device_id.eq.${parsed.row.device_id}`
  const { data: recent } = await supabase.from(ICE_TABLE).select('created_at').or(recentFilter).gte('created_at', since).limit(1)
  if (recent && recent.length) return json(request, { error: 'too_frequent', retryAfterSeconds: ICE_MIN_INTERVAL_SECONDS }, 429)
  const { data, error } = await supabase.from(ICE_TABLE).insert({ ...parsed.row, ip_hash: hash }).select(COLUMNS).single()
  if (error || !data) return json(request, { error: 'save_failed' }, 500)
  return json(request, { ok: true, report: toPublicIce(data as Record<string, unknown>) }, 201)
}

export async function DELETE(request: Request) {
  const supabase = serviceClient()
  if (!supabase) return json(request, { error: 'server_not_configured' }, 503)
  const params = new URL(request.url).searchParams
  const id = params.get('id') ?? '', deviceId = params.get('deviceId') ?? ''
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) return json(request, { error: 'invalid_request' }, 400)
  const since = new Date(Date.now() - ICE_UNDO_MINUTES * 60_000).toISOString()
  const { data, error } = await supabase.from(ICE_TABLE).update({ hidden: true })
    .eq('id', id).eq('device_id', deviceId).gte('created_at', since).select('id')
  if (error) return json(request, { error: 'update_failed' }, 500)
  if (!data?.length) return json(request, { error: 'not_found_or_expired' }, 404)
  return json(request, { ok: true })
}

export async function PATCH(request: Request) {
  if (!isModerator(request)) return json(request, { error: 'forbidden' }, 403)
  const supabase = serviceClient()
  if (!supabase) return json(request, { error: 'server_not_configured' }, 503)
  const id = new URL(request.url).searchParams.get('id') ?? ''
  if (!/^[0-9a-f-]{36}$/.test(id)) return json(request, { error: 'invalid_id' }, 400)
  let body: { hidden?: unknown }
  try { body = await request.json() } catch { return json(request, { error: 'invalid_json' }, 400) }
  const { error } = await supabase.from(ICE_TABLE).update({ hidden: body.hidden === true }).eq('id', id)
  if (error) return json(request, { error: 'update_failed' }, 500)
  return json(request, { ok: true })
}

export function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) })
}
