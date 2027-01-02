// 公式サイトの HTML だけを読む取り込みの cron ルート（認証・DB・実行記録・公開の知らせ）。
// 認証: Authorization: Bearer <CRON_SECRET>（他の cron と同じ）。?dry=1 で書き込みなし。
// 環境変数: CRON_SECRET / NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / INGEST_BOT_MEMBER_ID

import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { isCronAuthorized } from '@/lib/cron-auth'
import { isSiteAutoPublishStopped, type SiteAutoPublishSource } from '@/lib/event-sync/auto-publish'
import { notifySiteAutoPublished } from '@/lib/event-sync/notify-auto-published'
import { emptyFailedResult, recordSyncRun } from '@/lib/event-sync/record-run'
import type { SiteExistingRow, SiteSyncDb } from '@/lib/event-sync/site-sync'
import type { OtherEventRow, SyncOptions, SyncResult } from '@/lib/inzai-bunka/sync'

export async function handleSiteSyncRoute(
  request: Request,
  source: SiteAutoPublishSource,
  sync: (db: SiteSyncDb, opts: SyncOptions) => Promise<SyncResult>,
) {
  const tag = `${source}-sync`
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 503 })
  }
  if (!isCronAuthorized(request)) {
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

  const db: SiteSyncDb = {
    async listExisting() {
      const { data, error } = await supabase
        .from('events')
        .select('id, external_source_id, status, title, description, start_at, end_at, location, capacity, end_time_unknown')
        .eq('external_source', source)
        .limit(2000)
        .order('start_at', { ascending: false })
      if (error) throw new Error(`listExisting: ${error.message}`)
      return (data ?? []) as SiteExistingRow[]
    },
    async listOtherFutureEvents(fromDate: string) {
      const { data, error } = await supabase
        .from('events')
        .select('id, title, start_at, location, organizer_name_text')
        .gte('start_at', `${fromDate}T00:00:00+09:00`)
        .or(`external_source.is.null,external_source.neq.${source}`)
        .limit(2000)
      if (error) throw new Error(`listOtherFutureEvents: ${error.message}`)
      return (data ?? []) as OtherEventRow[]
    },
    async insert(row) {
      const { error } = await supabase.from('events').insert(row)
      if (error) throw new Error(`insert: ${error.message}`)
    },
    async update(id, patch) {
      const { error } = await supabase.from('events').update(patch).eq('id', id)
      if (error) throw new Error(`update: ${error.message}`)
    },
  }

  const dryRun = new URL(request.url).searchParams.get('dry') === '1'
  const startedAt = new Date()
  let result: SyncResult
  try {
    result = await sync(db, { botMemberId, dryRun, autoPublishStopped: await isSiteAutoPublishStopped(supabase, source), log: (m) => console.warn(`[${tag}]`, m) })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await recordSyncRun(supabase, source, startedAt, emptyFailedResult(message, dryRun))
    console.error(`[${tag}] failed:`, message)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
  await recordSyncRun(supabase, source, startedAt, result)
  await notifySiteAutoPublished(supabase, source, startedAt, { dryRun, inserted: result.inserted.length, tag })
  console.log(
    `[${tag}] ${dryRun ? '(dry) ' : ''}list=${result.fetched.list} candidates=${result.fetched.future} skipped=${result.skipped.length} inserted=${result.inserted.length} updated=${result.updated.length} unchanged=${result.unchanged} duplicates=${result.duplicates.length} errors=${result.errors.length}`,
  )
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
