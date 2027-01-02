// GET/POST /api/cron/kosodate-otayori-sync
//
// 印西市の児童館・子育て支援センターが毎月出す『おたより』（PDF）を AI で読み取り、
// 催しを CiDAO の events に external_source='inzai-kosodate-otayori' で入れる。
// 載せるのは講座・行事だけ（定例のあそび・専門職の来館日や相談日は載せず、件数を実行記録に残す）。
// 最初の1巡（掲載中の PDF を読み切るまで）は全部下書き。その後は、日付・時刻・場所がそろっているものを公開（open）、
// 欠けや曜日の食い違いがあるものは下書き（draft）。管理画面の「自動公開を止める」でも下書きになる。
// 1回に読む PDF は上限つき（既定 4 本）。残りは翌日以降の実行で読む。解析本体は src/lib/kosodate-otayori/。
//
// 認証: Authorization: Bearer <CRON_SECRET>（他の cron と同じ）。
// ?dry=1 で events への書き込みと通知なし（AI の読み取り・費用の記録・実行記録は行う。読んだ印にはしない）。
// 環境変数: CRON_SECRET / NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / INGEST_BOT_MEMBER_ID / ANTHROPIC_API_KEY
//           任意: OTAYORI_EVENT_SCAN_MODEL（既定は Instagram の読み取りと同じ）/ OTAYORI_EVENT_SCAN_BUDGET_JPY（月の上限・既定 800）
//                 OTAYORI_EVENT_SCAN_MAX_PDFS（1回の本数・既定 4）/ OTAYORI_EVENT_AUTO_PUBLISH（off なら全部下書き）

import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { estimateCost, unavailableCost } from '@/lib/ai/pricing'
import { isCronAuthorized } from '@/lib/cron-auth'
import { isSiteAutoPublishStopped } from '@/lib/event-sync/auto-publish'
import { notifySiteAutoPublished } from '@/lib/event-sync/notify-auto-published'
import { recordSyncRun } from '@/lib/event-sync/record-run'
import { monthStartJstIso } from '@/lib/instagram-events/db-supabase'
import { DEFAULT_SCAN_MODEL } from '@/lib/instagram-events/sync'
import { describeScanCap, resolveScanCap } from '@/lib/promo-scan-throttle'
import { recordApiUsage } from '@/lib/talent-bank/usage'
import {
  DEFAULT_MAX_PDFS_PER_RUN,
  DEFAULT_OTAYORI_BUDGET_JPY,
  OTAYORI_SCAN_PURPOSE,
  OTAYORI_SOURCE,
  emptyOtayoriResult,
  syncKosodateOtayori,
  type OtayoriDb,
  type OtayoriOtherEvent,
  type OtayoriResult,
} from '@/lib/kosodate-otayori/sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/** Supabase は1回の問い合わせで返す行数に上限があるので、分けて読む */
const PAGE_SIZE = 1000

export async function GET(request: Request) {
  return handle(request)
}

export async function POST(request: Request) {
  return handle(request)
}

function numberEnv(name: string, fallback: number): number {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? n : fallback
}

async function handle(request: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 503 })
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const botMemberId = process.env.INGEST_BOT_MEMBER_ID ?? ''
  const apiKey = process.env.ANTHROPIC_API_KEY ?? ''
  if (!supaUrl || !serviceKey || !botMemberId || !apiKey) {
    return NextResponse.json({ error: 'supabase service role / INGEST_BOT_MEMBER_ID / ANTHROPIC_API_KEY not configured' }, { status: 503 })
  }
  const supabase = createSupabaseClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  const db: OtayoriDb = {
    async listExistingSourceIds() {
      // ファイル名に号が入るので、直近の分だけ見れば足りる
      const since = new Date(Date.now() - 120 * 86_400_000).toISOString()
      const ids: string[] = []
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
          .from('events')
          .select('external_source_id')
          .eq('external_source', OTAYORI_SOURCE)
          .gte('created_at', since)
          .order('created_at', { ascending: true })
          .range(from, from + PAGE_SIZE - 1)
        if (error) throw new Error(`listExistingSourceIds: ${error.message}`)
        ids.push(...(data ?? []).map((r) => String((r as { external_source_id: string }).external_source_id)))
        if ((data ?? []).length < PAGE_SIZE) return ids
      }
    },
    async listPdfHistory() {
      const { data, error } = await supabase
        .from('event_sync_runs')
        .select('read_pdfs:detail->read_pdfs, failed_pdfs:detail->failed_pdfs, first_round_done:detail->first_round_done')
        .eq('source', OTAYORI_SOURCE)
        .eq('dry_run', false)
        .order('started_at', { ascending: false })
        .limit(200)
      if (error) throw new Error(`listPdfHistory: ${error.message}`)
      const read: string[] = []
      const failed: string[] = []
      let firstRoundDone = false
      for (const r of (data ?? []) as { read_pdfs: unknown; failed_pdfs: unknown; first_round_done: unknown }[]) {
        if (r.first_round_done === true) firstRoundDone = true
        if (Array.isArray(r.read_pdfs)) read.push(...r.read_pdfs.filter((k): k is string => typeof k === 'string'))
        if (Array.isArray(r.failed_pdfs)) failed.push(...r.failed_pdfs.filter((k): k is string => typeof k === 'string'))
      }
      return { read, failed, firstRoundDone }
    },
    async listFutureEvents(fromDate: string) {
      const rows: OtayoriOtherEvent[] = []
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
          .from('events')
          .select('id, title, start_at, location, organizer_name_text, external_source')
          .gte('start_at', `${fromDate}T00:00:00+09:00`)
          .order('start_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1)
        if (error) throw new Error(`listFutureEvents: ${error.message}`)
        rows.push(...((data ?? []) as OtayoriOtherEvent[]))
        if ((data ?? []).length < PAGE_SIZE) return rows
      }
    },
    async monthCostJpy() {
      const { data, error } = await supabase
        .from('api_usage')
        .select('est_cost_jpy')
        .eq('purpose', OTAYORI_SCAN_PURPOSE)
        .gte('created_at', monthStartJstIso())
        .limit(PAGE_SIZE)
      if (error) throw new Error(`monthCostJpy: ${error.message}`)
      return (data ?? []).reduce((sum, r) => sum + (Number((r as { est_cost_jpy: number | null }).est_cost_jpy) || 0), 0)
    },
    async insertMany(rows) {
      const { error } = await supabase.from('events').insert(rows)
      if (error) throw new Error(`insert: ${error.message}`)
    },
    async recordUsage({ model, usage, error }) {
      try {
        const cost = usage ? await estimateCost({ model, usage }) : unavailableCost()
        await recordApiUsage({
          run_id: randomUUID(), case_id: null, subject_id: null, member_id: botMemberId,
          provider: 'anthropic', model, purpose: OTAYORI_SCAN_PURPOSE,
          input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null,
          cache_creation_tokens: usage?.cache_creation_tokens ?? null, cache_read_tokens: usage?.cache_read_tokens ?? null,
          ...cost, error,
        })
        return cost.est_cost_jpy
      } catch {
        console.error('[kosodate-otayori] usage recording failed')
        return null
      }
    },
  }

  const dryRun = new URL(request.url).searchParams.get('dry') === '1'
  const model = process.env.OTAYORI_EVENT_SCAN_MODEL || DEFAULT_SCAN_MODEL
  const budgetJpy = numberEnv('OTAYORI_EVENT_SCAN_BUDGET_JPY', DEFAULT_OTAYORI_BUDGET_JPY)
  // 無料分が足りなくなりそうなときは、読む本数を段階的に減らす（0 本なら読まずに記録だけ残す）
  const scanCap = await resolveScanCap(process.env, numberEnv('OTAYORI_EVENT_SCAN_MAX_PDFS', DEFAULT_MAX_PDFS_PER_RUN))
  console.log('[kosodate-otayori-sync] scan cap:', describeScanCap(scanCap))
  const startedAt = new Date()
  // 管理画面の「自動公開を止める」か、環境変数のどちらかで全部下書きになる
  const autoPublishStopped = process.env.OTAYORI_EVENT_AUTO_PUBLISH === 'off' || (await isSiteAutoPublishStopped(supabase, OTAYORI_SOURCE))

  let result: OtayoriResult
  try {
    result = await syncKosodateOtayori(db, {
      apiKey, botMemberId, dryRun, model, budgetJpy, maxPdfs: scanCap.cap,
      autoPublishStopped,
      log: (m) => console.warn('[kosodate-otayori-sync]', m),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // 失敗した回の firstRoundDone は false。過去の回の true は listPdfHistory が拾うので消えない
    result = { ...emptyOtayoriResult(dryRun, budgetJpy), ok: false, errors: [message] }
    console.error('[kosodate-otayori-sync] failed:', message)
  }
  // 本数の表示は describeScanCap の「枚」を「本」に読み替える
  if (scanCap.state === 'reduced' || scanCap.state === 'paused') result.skipped.unshift(describeScanCap(scanCap).replace(/枚/g, '本').replace('画像の', 'PDF の'))
  await recordSyncRun(supabase, OTAYORI_SOURCE, startedAt, result, {
    read_pdfs: result.readPdfs, failed_pdfs: result.failedPdfs, pending: result.pending,
    first_round_done: result.firstRoundDone, excluded: result.excluded, excluded_titles: result.excludedTitles,
    scanCap, costJpy: result.costJpy, budget: result.budget, model,
  })
  await notifySiteAutoPublished(supabase, OTAYORI_SOURCE, startedAt, { dryRun, inserted: result.inserted.length, tag: 'kosodate-otayori-sync' })
  console.log(
    `[kosodate-otayori-sync] ${dryRun ? '(dry) ' : ''}pdfs=${result.fetched.list} queue=${result.fetched.calendar} read=${result.readPdfs.length} failed=${result.fetched.detailFailed} cost=${result.costJpy.toFixed(1)}JPY inserted=${result.inserted.length} duplicates=${result.duplicates.length} errors=${result.errors.length}`,
  )
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
