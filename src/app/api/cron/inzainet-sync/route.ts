// GET/POST /api/cron/inzainet-sync
//
// いんざいネット.com（https://inzainet.com/event/）のイベント情報を毎朝読み、
// 印西市内の催しを CiDAO の events に external_source='inzainet'・status='draft' で入れる（2026-12-19 事業主指示）。
// 運営が管理画面「イベント一括取り込み」の確認待ちの候補で公開／見送りを決める。
// AI は使わない（HTML の解析のみ）。解析本体は src/lib/inzainet/。
//
// 認証: Authorization: Bearer <CRON_SECRET>（他の cron と同じ）。?dry=1 で書き込みなし。
// 環境変数: CRON_SECRET / NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / INGEST_BOT_MEMBER_ID

import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { INZAINET_SOURCE } from '@/lib/inzainet/events'
import { syncInzainet, type InzainetExistingRow, type InzainetSyncDb } from '@/lib/inzainet/sync'
import { emptyFailedResult, recordSyncRun } from '@/lib/event-sync/record-run'
import { isSiteAutoPublishStopped } from '@/lib/event-sync/auto-publish'
import { notifySiteAutoPublished } from '@/lib/event-sync/notify-auto-published'
import type { EventRow, OtherEventRow, SyncResult } from '@/lib/inzai-bunka/sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  return handle(request)
}

export async function POST(request: Request) {
  return handle(request)
}

async function handle(request: Request) {
  const cronSecret = process.env.CRON_SECRET ?? ''
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 503 })
  }
  const auth = request.headers.get('authorization') ?? ''
  if (auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const botMemberId = process.env.INGEST_BOT_MEMBER_ID ?? ''
  if (!supaUrl || !serviceKey || !botMemberId) {
    return NextResponse.json({ error: 'supabase service role / INGEST_BOT_MEMBER_ID not configured' }, { status: 503 })
  }
  const supabase = createSupabaseClient(supaUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const db: InzainetSyncDb = {
    async listExisting() {
      const { data, error } = await supabase
        .from('events')
        .select('id, external_source_id, status, title, description, start_at, end_at, location')
        .eq('external_source', INZAINET_SOURCE)
      if (error) throw new Error(`listExisting: ${error.message}`)
      return (data ?? []) as InzainetExistingRow[]
    },
    async listOtherFutureEvents(fromDate: string) {
      const { data, error } = await supabase
        .from('events')
        .select('id, title, start_at, location, organizer_name_text')
        .gte('start_at', `${fromDate}T00:00:00+09:00`)
        .or(`external_source.is.null,external_source.neq.${INZAINET_SOURCE}`)
        .limit(2000)
      if (error) throw new Error(`listOtherFutureEvents: ${error.message}`)
      return (data ?? []) as OtherEventRow[]
    },
    async insert(row: EventRow) {
      const { error } = await supabase.from('events').insert(row)
      if (error) throw new Error(`insert: ${error.message}`)
    },
    async update(id: string, patch: Partial<EventRow>) {
      const { error } = await supabase.from('events').update(patch).eq('id', id)
      if (error) throw new Error(`update: ${error.message}`)
    },
  }

  const dryRun = new URL(request.url).searchParams.get('dry') === '1'
  const startedAt = new Date()
  let result: SyncResult
  try {
    result = await syncInzainet(db, { botMemberId, dryRun, autoPublishStopped: await isSiteAutoPublishStopped(supabase, 'inzainet'), log: (m) => console.warn('[inzainet-sync]', m) })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await recordSyncRun(supabase, INZAINET_SOURCE, startedAt, emptyFailedResult(message, dryRun))
    console.error('[inzainet-sync] failed:', message)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
  await recordSyncRun(supabase, INZAINET_SOURCE, startedAt, result)
  await notifySiteAutoPublished(supabase, INZAINET_SOURCE, startedAt, { dryRun, inserted: result.inserted.length, tag: 'inzainet-sync' })
  console.log(
    `[inzainet-sync] ${dryRun ? '(dry) ' : ''}list=${result.fetched.list} inzai=${result.fetched.merged} details=${result.fetched.details} candidates=${result.fetched.future} skipped=${result.skipped.length} inserted=${result.inserted.length} updated=${result.updated.length} unchanged=${result.unchanged} duplicates=${result.duplicates.length} errors=${result.errors.length}`,
  )
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
