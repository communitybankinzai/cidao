// GET/POST /api/cron/rain-notify
// 雨の前のお知らせ（ベル🔔＋Webプッシュ・2026-12-19 事業主決定B「気象庁の雨雲で30分前」）。
//
// 10分おき（vercel.json・日本時間 6:00〜21:50）に、気象庁の高解像度降水ナウキャストを、
// 「雨の前のお知らせを受け取る」（member_residence.rain_notify）を入れた会員の町の中心で読む。
// いま降っていない町に、30分以内に1mm/h以上の雨が来る見込みなら、その町の希望者へ1回だけ知らせる（src/lib/rain-nowcast.ts）。
//
// - 同じ町へは3時間重ねない（rain_notify_towns に最後に送った時刻を残す）
// - 希望者がいないときは気象庁を読まない。夜22時〜朝6時は何もしない
// - 会員の名前・町名は応答に載せない（件数だけ返す）
// - ?dryRun=1 なら通知を作らず、送った時刻も残さず、件数だけ返す
//
// 認証: Authorization: Bearer <CRON_SECRET>（Vercel Cron が自動付与）

import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { isCronAuthorized } from '@/lib/cron-auth'
import { notifyMembers } from '@/lib/notify'
import {
  JMA_NOWC_BASE,
  isQuietHour,
  pickTimes,
  pickTownsToNotify,
  rainNotice,
  readTownRain,
  type NowcastTime,
  type RgbaTile,
} from '@/lib/rain-nowcast'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  return handle(request)
}

export async function POST(request: Request) {
  return handle(request)
}

const UA = { 'User-Agent': 'CiDAO-rain-notify (+https://cidao.vercel.app)' }

async function getJson(url: string): Promise<NowcastTime[]> {
  const res = await fetch(url, { cache: 'no-store', headers: UA, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${url.split('/').pop()} ${res.status}`)
  const j = (await res.json()) as unknown
  if (!Array.isArray(j)) throw new Error(`${url.split('/').pop()} not array`)
  return j as NowcastTime[]
}

async function fetchTile(url: string): Promise<RgbaTile> {
  const res = await fetch(url, { cache: 'no-store', headers: UA, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`tile ${res.status}`)
  const { data, info } = await sharp(Buffer.from(await res.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (info.width !== 256 || info.height !== 256 || info.channels !== 4) throw new Error(`tile shape ${info.width}x${info.height}x${info.channels}`)
  return { width: info.width, height: info.height, data }
}

async function handle(request: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 503 })
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const params = new URL(request.url).searchParams
  const dryRun = params.get('dryRun') === '1'
  const now = new Date()
  // 夜は送らない（試すときは ?force=1 で時刻の決まりを外せる）
  if (isQuietHour(now) && params.get('force') !== '1') return NextResponse.json({ dryRun, skipped: 'quiet-hours' })

  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!supaUrl || !serviceKey) return NextResponse.json({ error: 'supabase not configured' }, { status: 503 })
  const admin = createSupabaseClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // 希望者（退会していない人）を町ごとに
  const { data: subs, error: subErr } = await admin
    .from('member_residence')
    .select('member_id, town, members!inner(deleted_at)')
    .eq('rain_notify', true)
    .not('town', 'is', null)
    .is('members.deleted_at', null)
  if (subErr) return NextResponse.json({ error: subErr.message }, { status: 500 })
  const byTown = new Map<string, string[]>()
  for (const s of subs ?? []) {
    const town = s.town as string
    byTown.set(town, [...(byTown.get(town) ?? []), s.member_id as string])
  }
  if (byTown.size === 0) return NextResponse.json({ dryRun, subscribers: 0 })

  // 気象庁のナウキャストを読む
  let rains
  let basetime = ''
  try {
    const [n1, n2] = await Promise.all([getJson(`${JMA_NOWC_BASE}/targetTimes_N1.json`), getJson(`${JMA_NOWC_BASE}/targetTimes_N2.json`)])
    const times = pickTimes(n1, n2)
    basetime = times.now.basetime
    if (times.ahead.length === 0) throw new Error('nowcast N2 has no forecast for the latest basetime')
    rains = await readTownRain([...byTown.keys()], times, fetchTile)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error(`[rain-notify] nowcast: ${msg}`)
    return NextResponse.json({ error: `nowcast: ${msg}` }, { status: 502 })
  }

  const { data: lastRows, error: lastErr } = await admin.from('rain_notify_towns').select('town, notified_at').in('town', [...byTown.keys()])
  if (lastErr) return NextResponse.json({ error: lastErr.message }, { status: 500 })
  const last = new Map((lastRows ?? []).map((r) => [r.town as string, new Date(r.notified_at as string)]))
  const targets = pickTownsToNotify(rains, last, now)

  let recipients = 0
  let pushed = 0
  for (const t of targets) {
    const ids = byTown.get(t.town) ?? []
    if (dryRun) {
      recipients += ids.length
      continue
    }
    const n = rainNotice(t)
    const r = await notifyMembers({ recipientIds: ids, kind: 'system', title: n.title, body: n.body, linkUrl: '/tenki' })
    recipients += r.recipients
    pushed += r.pushed
    const { error } = await admin.from('rain_notify_towns').upsert({ town: t.town, notified_at: now.toISOString() }, { onConflict: 'town' })
    if (error) console.error(`[rain-notify] last upsert failed: ${error.message}`)
  }

  const summary = {
    dryRun,
    basetime,
    towns: byTown.size,
    rainingNow: rains.filter((r) => (r.nowMmh ?? 0) >= 1).length,
    rainSoon: rains.filter((r) => r.startAt).length,
    notifiedTowns: targets.length,
    recipients,
    pushed,
  }
  console.log(`[rain-notify] ${JSON.stringify(summary)}`)
  return NextResponse.json(summary)
}
