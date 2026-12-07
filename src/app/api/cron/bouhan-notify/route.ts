// GET/POST /api/cron/bouhan-notify
// 近くの不審者情報のお知らせ（ベル🔔＋Webプッシュ・2026-12-08 事業主決定A「公式の新着を見張って、リンクだけを知らせる」）。
//
// 毎朝（vercel.json、UTC 0:30 = 日本時間 9:30）、千葉県警「くらしの安全マップ」の不審者情報の一覧を読み、
// 印西市で新しく載った情報（載ってから7日以内・まだ見ていないもの）の場所から、中心が約1.5km以内の町を求める。
// その町を登録して「近くの不審者情報を受け取る」（member_residence.bouhan_notify）を入れた会員にだけ、
// 「近くで情報が加わった」ことと県警の地図へのリンクを送る。事案の中身・番地・日時は写さない（src/lib/bouhan-notify.ts）。
//
// - 同じ情報は二度知らせない（bouhan_susp_seen に県警の番号を残す）。1回の実行で同じ町へは1通だけ
// - 会員の名前・町名は応答に載せない（件数だけ返す）
// - ?dryRun=1 なら通知を作らず、見た番号も残さず、件数だけ返す
//
// 認証: Authorization: Bearer <CRON_SECRET>（Vercel Cron が自動付与）

import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { isCronAuthorized } from '@/lib/cron-auth'
import { notifyMembers } from '@/lib/notify'
import {
  POLICE_SAFETY_MAP_URL,
  POLICE_SUSP_TSV_URL,
  bouhanNotice,
  locateAddress,
  parseInzaiSuspTsv,
  pickFresh,
  townsNear,
} from '@/lib/bouhan-notify'

export async function GET(request: Request) {
  return handle(request)
}

export async function POST(request: Request) {
  return handle(request)
}

async function handle(request: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 503 })
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1'

  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!supaUrl || !serviceKey) return NextResponse.json({ error: 'supabase not configured' }, { status: 503 })
  const admin = createSupabaseClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // 県警の一覧を読む
  let tsv: string
  try {
    const res = await fetch(POLICE_SUSP_TSV_URL, {
      cache: 'no-store',
      headers: { 'User-Agent': 'CiDAO-bouhan-notify (+https://cidao.vercel.app)' },
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) return NextResponse.json({ error: `police tsv ${res.status}` }, { status: 502 })
    tsv = await res.text()
  } catch (e) {
    return NextResponse.json({ error: `police tsv: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 })
  }

  const items = parseInzaiSuspTsv(tsv)
  const now = new Date()
  const candidates = pickFresh(items, new Set(), now)
  const seen = new Set<string>()
  if (candidates.length > 0) {
    const { data, error } = await admin
      .from('bouhan_susp_seen')
      .select('police_id')
      .in('police_id', candidates.map((c) => c.id))
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    for (const r of data ?? []) seen.add(r.police_id as string)
  }
  const fresh = pickFresh(items, seen, now)

  // 新しい情報ごとに、近くの町を求める
  const towns = new Set<string>()
  let located = 0
  for (const it of fresh) {
    const point = await locateAddress(fetch, it.address)
    if (!point) continue
    located++
    for (const t of townsNear(point)) towns.add(t)
  }

  let recipients = 0
  let pushed = 0
  let notifiedTowns = 0
  if (towns.size > 0) {
    const { data: subs, error } = await admin
      .from('member_residence')
      .select('member_id, town, members!inner(deleted_at)')
      .eq('bouhan_notify', true)
      .in('town', [...towns])
      .is('members.deleted_at', null)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    const byTown = new Map<string, string[]>()
    for (const s of subs ?? []) {
      const town = s.town as string
      byTown.set(town, [...(byTown.get(town) ?? []), s.member_id as string])
    }
    for (const [town, ids] of byTown) {
      notifiedTowns++
      if (dryRun) {
        recipients += ids.length
        continue
      }
      const n = bouhanNotice(town)
      const r = await notifyMembers({ recipientIds: ids, kind: 'system', title: n.title, body: n.body, linkUrl: POLICE_SAFETY_MAP_URL })
      recipients += r.recipients
      pushed += r.pushed
    }
  }

  // 見た番号を残す（場所が取れなかったものも、次の日に同じものを数え直さないよう残す）
  if (!dryRun && fresh.length > 0) {
    const { error } = await admin
      .from('bouhan_susp_seen')
      .upsert(fresh.map((f) => ({ police_id: f.id })), { onConflict: 'police_id', ignoreDuplicates: true })
    if (error) console.error(`[bouhan-notify] seen upsert failed: ${error.message}`)
  }

  const summary = { dryRun, inzaiItems: items.length, fresh: fresh.length, located, nearTowns: towns.size, notifiedTowns, recipients, pushed }
  console.log(`[bouhan-notify] ${JSON.stringify(summary)}`)
  return NextResponse.json(summary)
}
