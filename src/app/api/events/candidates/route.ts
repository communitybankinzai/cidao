// 外部の AI（ChatGPT の Custom GPT の Action など）から、イベントを「確認待ちの候補」として受け取る口（2026-12-12）。
//
// POST /api/events/candidates[?dry=1]
//   Authorization: Bearer <EVENT_CANDIDATE_TOKEN>   （入れ替えのため「,」区切りで2つまで有効にできる）
//   { "candidates": [ { title, start_at, end_at?, location?, organizer_name?, category?, description?, fee?, source_url, flyer_url?, action?, note? } ] }
//
// - 入るのは必ず status='draft'。公開・通知は運営が /admin/events/import の候補一覧で「公開」を押したときだけ
// - 既存の /api/events/ingest（COCoLa 用・即公開）とは合言葉も動きも別
// - 送信ごとに event_sync_runs（source='ai-collect-chatgpt'）へ1行残す。dry=1 は書かずに判定だけ返す
// - 1回 30 件まで・1時間 6 回まで（dry は数えない）
//
// 必須 env: EVENT_CANDIDATE_TOKEN, SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_SUPABASE_URL, INGEST_BOT_MEMBER_ID

import { NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { timingSafeEqual } from 'node:crypto'
import {
  AI_COLLECT_SOURCE,
  MAX_CANDIDATES_PER_REQUEST,
  MAX_RUNS_PER_HOUR,
  processCandidates,
  type CandidateDb,
  type ExistingRow,
} from '@/lib/event-candidates'
import { recordSyncRun } from '@/lib/event-sync/record-run'

export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 200 * 1024

function tokenOk(request: Request): boolean | null {
  const configured = (process.env.EVENT_CANDIDATE_TOKEN ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (configured.length === 0) return null
  const header = request.headers.get('authorization') ?? ''
  const token = header.replace(/^Bearer\s+/i, '').trim()
  if (!token) return false
  const a = Buffer.from(token)
  return configured.some((secret) => {
    const b = Buffer.from(secret)
    return a.length === b.length && timingSafeEqual(a, b)
  })
}

function supabaseDb(supabase: SupabaseClient): CandidateDb {
  return {
    async listSameDay(dateJst) {
      const from = new Date(`${dateJst}T00:00:00+09:00`).toISOString()
      const to = new Date(new Date(from).getTime() + 24 * 3600 * 1000).toISOString()
      const { data, error } = await supabase
        .from('events')
        .select('id, title, start_at, end_at, status, external_source, location, description, category, fee, organizer_name_text, proxy_source_url, end_time_unknown')
        .gte('start_at', from)
        .lt('start_at', to)
        .limit(500)
      if (error) throw new Error(`events select: ${error.message}`)
      return (data ?? []) as ExistingRow[]
    },
    async insert(row) {
      const { data, error } = await supabase.from('events').insert(row).select('id').single()
      if (error) throw new Error(`events insert: ${error.message}`)
      return (data as { id: string }).id
    },
    async update(id, patch) {
      // 自分の出どころの draft だけを書き換える（公開中・見送り済み・他の出どころは条件で外れる）
      const { data, error } = await supabase
        .from('events')
        .update(patch)
        .eq('id', id)
        .eq('external_source', AI_COLLECT_SOURCE)
        .eq('status', 'draft')
        .select('id')
      if (error) throw new Error(`events update: ${error.message}`)
      if (!data || data.length === 0) throw new Error('この候補はすでに運営が処理済みです')
    },
  }
}

export async function POST(request: Request) {
  // 1. 認証
  const auth = tokenOk(request)
  if (auth === null) return NextResponse.json({ ok: false, error: 'EVENT_CANDIDATE_TOKEN が設定されていません' }, { status: 503 })
  if (!auth) return NextResponse.json({ ok: false, error: '合言葉（Bearer トークン）が違います' }, { status: 401 })

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const botMemberId = process.env.INGEST_BOT_MEMBER_ID ?? ''
  if (!url || !serviceKey || !botMemberId) {
    return NextResponse.json({ ok: false, error: 'サーバーの設定が足りません' }, { status: 503 })
  }

  // 2. 本文
  const length = Number(request.headers.get('content-length') ?? '0')
  if (length > MAX_BODY_BYTES) return NextResponse.json({ ok: false, error: `本文が大きすぎます（${MAX_BODY_BYTES} バイトまで）` }, { status: 413 })
  let body: unknown
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) return NextResponse.json({ ok: false, error: `本文が大きすぎます（${MAX_BODY_BYTES} バイトまで）` }, { status: 413 })
    body = JSON.parse(text)
  } catch {
    return NextResponse.json({ ok: false, error: 'JSON として読めません' }, { status: 400 })
  }
  const list = (body as { candidates?: unknown } | null)?.candidates
  if (!Array.isArray(list) || list.length === 0) {
    return NextResponse.json({ ok: false, error: 'candidates（候補の配列）が必要です' }, { status: 400 })
  }
  if (list.length > MAX_CANDIDATES_PER_REQUEST) {
    return NextResponse.json({ ok: false, error: `1回に送れる候補は ${MAX_CANDIDATES_PER_REQUEST} 件までです（${list.length} 件）` }, { status: 400 })
  }
  const dryRun = new URL(request.url).searchParams.get('dry') === '1'

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // 3. 回数制限（dry は数えない）
  if (!dryRun) {
    const since = new Date(Date.now() - 3600 * 1000).toISOString()
    const { count, error } = await supabase
      .from('event_sync_runs')
      .select('id', { count: 'exact', head: true })
      .eq('source', AI_COLLECT_SOURCE)
      .eq('dry_run', false)
      .gte('started_at', since)
    if (error) return NextResponse.json({ ok: false, error: `回数の確認に失敗しました：${error.message}` }, { status: 500 })
    if ((count ?? 0) >= MAX_RUNS_PER_HOUR) {
      return NextResponse.json({ ok: false, error: `送信は1時間に ${MAX_RUNS_PER_HOUR} 回までです。しばらくしてから送ってください` }, { status: 429 })
    }
  }

  // 4. 照合と登録
  const startedAt = new Date()
  const result = await processCandidates(list, supabaseDb(supabase), { botMemberId, dryRun })
  await recordSyncRun(supabase, AI_COLLECT_SOURCE, startedAt, result, { notices: result.notices })

  const count = (k: string) => result.items.filter((x) => x.result === k).length
  return NextResponse.json({
    ok: result.ok,
    dry_run: dryRun,
    summary: {
      inserted: count('inserted'), updated: count('updated'), unchanged: count('unchanged'), duplicate: count('duplicate'),
      cancelled: count('cancelled'), notice: count('notice'), skipped: count('skipped'), error: count('error'),
    },
    items: result.items,
    message: dryRun
      ? '確認のみ（データベースには書いていません）'
      : '候補は「確認待ち」で入りました。公開は CiDAO の運営が確認してから行います',
  })
}
