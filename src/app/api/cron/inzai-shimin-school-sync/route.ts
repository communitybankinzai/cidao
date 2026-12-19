// GET/POST /api/cron/inzai-shimin-school-sync
//
// いんざい市民スクール（https://inzaiec.machikatsu.co.jp/・印西市市民活動支援センターの講座予約サイト）の
// 講座を読み、CiDAO の events に external_source='inzai-shimin-school'・status='draft' で入れる。
// 運営が管理画面「イベント一括取り込み」の確認待ちの候補で公開／見送りを決める（2026-12-04 事業主決定A）。
// AI は使わない（HTML の解析のみ）。解析本体は src/lib/inzai-shimin-school/。
//
// 認証: Authorization: Bearer <CRON_SECRET>（他の cron と同じ）。?dry=1 で書き込みなし。
// 環境変数: CRON_SECRET / NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / INGEST_BOT_MEMBER_ID

import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { INZAI_SHIMIN_SCHOOL_SOURCE } from '@/lib/inzai-shimin-school/school'
import { syncInzaiShiminSchool, type SchoolExistingRow, type SchoolSyncDb } from '@/lib/inzai-shimin-school/sync'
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

  const db: SchoolSyncDb = {
    async listExisting() {
      const { data, error } = await supabase
        .from('events')
        .select('id, external_source_id, status, title, description, start_at, end_at, location, fee, capacity')
        .eq('external_source', INZAI_SHIMIN_SCHOOL_SOURCE)
      if (error) throw new Error(`listExisting: ${error.message}`)
      return (data ?? []) as SchoolExistingRow[]
    },
    async listOtherFutureEvents(fromDate: string) {
      const { data, error } = await supabase
        .from('events')
        .select('id, title, start_at, location, organizer_name_text')
        .gte('start_at', `${fromDate}T00:00:00+09:00`)
        .or(`external_source.is.null,external_source.neq.${INZAI_SHIMIN_SCHOOL_SOURCE}`)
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
    result = await syncInzaiShiminSchool(db, { botMemberId, dryRun, autoPublishStopped: await isSiteAutoPublishStopped(supabase, 'inzai-shimin-school'), log: (m) => console.warn('[inzai-shimin-school-sync]', m) })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await recordSyncRun(supabase, INZAI_SHIMIN_SCHOOL_SOURCE, startedAt, emptyFailedResult(message, dryRun))
    console.error('[inzai-shimin-school-sync] failed:', message)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
  await recordSyncRun(supabase, INZAI_SHIMIN_SCHOOL_SOURCE, startedAt, result)
  await notifySiteAutoPublished(supabase, INZAI_SHIMIN_SCHOOL_SOURCE, startedAt, { dryRun, inserted: result.inserted.length, tag: 'inzai-shimin-school-sync' })
  console.log(
    `[inzai-shimin-school-sync] ${dryRun ? '(dry) ' : ''}list=${result.fetched.list} future=${result.fetched.future} details=${result.fetched.details}/${result.fetched.detailFailed}fail inserted=${result.inserted.length} updated=${result.updated.length} unchanged=${result.unchanged} duplicates=${result.duplicates.length} errors=${result.errors.length}`,
  )
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
