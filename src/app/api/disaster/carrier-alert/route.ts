// POST /api/disaster/carrier-alert
//
// CBI サイトの見張り（GitHub Actions・15分ごと）が、携帯会社の通信障害を「発生中」と判定している間に呼ぶ。
// その会社を「使っている携帯会社」に選んでいて、プッシュの購読がある会員にだけ Webプッシュを送る
// （ベル🔔の通知は作らない）。同じ eventId には1回だけ送る（carrier_alert_log）。
//
// 認証: x-carrier-alert-key: <carrierAlertToken(SUPABASE_SERVICE_ROLE_KEY)>
// 本文: { carrier, eventId, basis?, firstSeenAt?, dryRun? }
//   dryRun=true は送らず・記録せず、送る相手の人数だけを返す。
// 応答に会員の名前や id は載せない（人数だけ）。

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/service'
import { sendWebPushToMany } from '@/lib/push'
import { carrierAlertNotice, isMobileCarrier, verifyCarrierAlertToken } from '@/lib/mobile-carriers'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const PAGE = 500
const STALE_MS = 6 * 60 * 60 * 1000 // 最初の検出から6時間を過ぎた出来事は、いまさら送らない

/** その会社を選んでいて、プッシュの購読がある会員の id */
async function findRecipients(admin: SupabaseClient, carrier: string): Promise<string[]> {
  const found = new Set<string>()
  for (let from = 0; ; from += PAGE) {
    const members = await admin
      .from('members')
      .select('id')
      .contains('mobile_carriers', [carrier])
      .is('deleted_at', null)
      .order('id')
      .range(from, from + PAGE - 1)
    if (members.error) throw new Error(`members: ${members.error.message}`)
    const ids = (members.data ?? []).map((m: { id: string }) => m.id)
    if (ids.length > 0) {
      const subs = await admin.from('push_subscriptions').select('member_id').in('member_id', ids)
      if (subs.error) throw new Error(`push_subscriptions: ${subs.error.message}`)
      for (const s of (subs.data ?? []) as { member_id: string }[]) found.add(s.member_id)
    }
    if (ids.length < PAGE) return [...found]
  }
}

export async function POST(request: Request) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const admin = createServiceClient()
  if (!serviceKey || !admin) return NextResponse.json({ error: 'not configured' }, { status: 503 })
  if (!verifyCarrierAlertToken(serviceKey, request.headers.get('x-carrier-alert-key'))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  let body: Record<string, unknown>
  try {
    body = ((await request.json()) ?? {}) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }
  const carrier = body.carrier
  if (!isMobileCarrier(carrier)) return NextResponse.json({ error: 'unknown carrier' }, { status: 400 })
  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  if (!new RegExp(`^${carrier}-\\d{12}$`).test(eventId)) {
    return NextResponse.json({ error: 'invalid eventId' }, { status: 400 })
  }

  try {
    const recipientIds = await findRecipients(admin, carrier)
    if (body.dryRun === true) return NextResponse.json({ dryRun: true, recipients: recipientIds.length })

    const firstSeen = typeof body.firstSeenAt === 'string' ? Date.parse(body.firstSeenAt) : NaN
    if (Number.isFinite(firstSeen) && Date.now() - firstSeen > STALE_MS) {
      return NextResponse.json({ skipped: 'stale' })
    }
    // 鍵が無いと送れないのに「送った」と記録してしまうので、先に確かめる
    if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
      return NextResponse.json({ error: 'push not configured' }, { status: 503 })
    }

    // 先に記録してから送る（同時に2回呼ばれても、主キーの重なりで片方は送らない）
    const claim = await admin.from('carrier_alert_log').insert({ event_id: eventId, carrier, recipients: recipientIds.length })
    if (claim.error) {
      if (claim.error.code === '23505') return NextResponse.json({ skipped: 'already_sent' })
      throw new Error(`carrier_alert_log: ${claim.error.message}`)
    }

    const devices = await sendWebPushToMany({ recipientIds, ...carrierAlertNotice(carrier, body.basis) })
    if (recipientIds.length > 0 && devices === 0) {
      // 1台にも届かなかった＝記録を消して、次の回にもう一度試す
      await admin.from('carrier_alert_log').delete().eq('event_id', eventId)
      return NextResponse.json({ error: 'push failed' }, { status: 502 })
    }
    await admin.from('carrier_alert_log').update({ devices }).eq('event_id', eventId)
    console.log(`[carrier-alert] event=${eventId} recipients=${recipientIds.length} devices=${devices}`)
    return NextResponse.json({ recipients: recipientIds.length, devices })
  } catch (e) {
    console.error('[carrier-alert]', e instanceof Error ? e.message : String(e))
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
