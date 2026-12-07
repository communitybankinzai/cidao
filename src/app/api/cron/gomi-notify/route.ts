// GET/POST /api/cron/gomi-notify
// 前日18時の「あしたのごみ」のお知らせ（ベル🔔＋Webプッシュ・2026-12-07 事業主決定A）。
//
// 毎夕（vercel.json、UTC 9:00 = 日本時間 18:00）、マイページで町名を登録して「お知らせを受け取る」を入れた会員へ、
// その町名の「あした出せるごみ」を知らせる。出せるごみが無い町名・年末年始（12/31〜1/3）は送らない。
//
// - 宛先は member_residence.gomi_notify = true かつ 未退会の会員だけ
// - 重複防止：link_url が `/gomi#notify-<あしたの日付>` の通知を持つ人には送らない（再実行しても安全）
// - 会員の名前・町名は応答に載せない（件数だけ返す）
// - ?dryRun=1 なら通知を作らず、宛先の件数だけ返す
//
// 認証: Authorization: Bearer <CRON_SECRET>（Vercel Cron が自動付与）

import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { isCronAuthorized } from '@/lib/cron-auth'
import { notifyMembers } from '@/lib/notify'
import { jstDate } from '@/lib/gomi'
import { gomiNotifyLink, planGomiNotices, type GomiSubscriber } from '@/lib/gomi-notify'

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

  const tomorrow = jstDate(1)
  const linkUrl = gomiNotifyLink(tomorrow)
  const date = linkUrl.split('#notify-')[1]

  const { data: subs, error } = await admin
    .from('member_residence')
    .select('member_id, town, members!inner(deleted_at)')
    .eq('gomi_notify', true)
    .is('members.deleted_at', null)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const subscribers: GomiSubscriber[] = (subs ?? []).map((s) => ({ member_id: s.member_id as string, town: (s.town as string | null) ?? null }))
  const plan = planGomiNotices(subscribers, tomorrow)

  // すでに同じ日のお知らせを受け取った人は外す
  const allIds = plan.flatMap((p) => p.recipientIds)
  const already = new Set<string>()
  for (let i = 0; i < allIds.length; i += 500) {
    const { data } = await admin
      .from('notifications')
      .select('recipient_id')
      .eq('link_url', linkUrl)
      .in('recipient_id', allIds.slice(i, i + 500))
    for (const r of data ?? []) already.add(r.recipient_id as string)
  }

  let recipients = 0
  let pushed = 0
  let towns = 0
  for (const p of plan) {
    const ids = p.recipientIds.filter((id) => !already.has(id))
    if (ids.length === 0) continue
    towns++
    if (dryRun) {
      recipients += ids.length
      continue
    }
    const r = await notifyMembers({ recipientIds: ids, kind: 'system', title: p.title, body: p.body, linkUrl })
    recipients += r.recipients
    pushed += r.pushed
  }

  return NextResponse.json({
    ok: true,
    dryRun,
    date,
    subscribers: subscribers.length,
    towns,
    recipients,
    pushed,
    skippedAlreadySent: already.size,
  })
}
