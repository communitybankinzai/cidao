// BIG HOP のイベントカレンダーの催しを、CiDAO の events に「下書き」として入れる本体（2026-12-06 事業主決定A）。
//
// 流れ: calendar.jsp を1回読む → 「イベント」の記事だけ（お知らせ・キッチンカーは除く）→ 日付に直す → 最終日が今日以降
//       → 既存（同じ sourceId）が無ければ status='draft' で insert
//       → 既存が draft なら記事の変更を反映（update）。open／cancelled（公開済み・見送り）は触らない
//       → 他の経路で登録済み（同日・BIG HOP・似た題名）のものは insert しない
// 運営は管理画面「イベント一括取り込み」の「確認待ちの候補」で「公開」か「見送り」を押す。AI は使わない。

import { jstLocalToUtcIso } from '@/lib/datetime'
import { decideSiteAutoPublish, insertedLabel } from '@/lib/event-sync/auto-publish'
import {
  isSimilarTitle,
  todayJst,
  type EventRow,
  type OtherEventRow,
  type SyncOptions,
  type SyncResult,
} from '@/lib/inzai-bunka/sync'
import {
  BIGHOP_CALENDAR_URL,
  BIGHOP_NAME,
  BIGHOP_SOURCE,
  excludeReason,
  parseCalendarHtml,
  toCandidates,
  type BighopCandidate,
} from './events'

const FETCH_TIMEOUT_MS = 20_000
const PLACE_RE = /BIG\s*HOP|ビッグホップ/i

export type BighopExistingRow = {
  id: string
  external_source_id: string
  status: string
  title: string
  description: string
  start_at: string
  end_at: string
  location: string | null
}

export type BighopSyncDb = {
  listExisting(): Promise<BighopExistingRow[]>
  listOtherFutureEvents(fromDate: string): Promise<OtherEventRow[]>
  insert(row: EventRow): Promise<void>
  update(id: string, patch: Partial<EventRow>): Promise<void>
}

export function candidateToRow(c: BighopCandidate, botMemberId: string): EventRow {
  return {
    title: c.title,
    description: c.description,
    category: 'machizukuri',
    start_at: jstLocalToUtcIso(c.startAt),
    end_at: jstLocalToUtcIso(c.endAt),
    location: c.venue,
    online_flag: false,
    capacity: null,
    fee: null,
    organizer_type: 'member',
    organizer_id: botMemberId,
    organizer_name_text: BIGHOP_NAME,
    proxy_registration: true,
    proxy_source_url: c.url,
    external_source: BIGHOP_SOURCE,
    external_source_id: c.sourceId,
    flyer_image_url: null,
    status: 'draft',
  }
}

const sameInstant = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime()

export function diffDraft(ex: BighopExistingRow, row: EventRow): Partial<EventRow> {
  const patch: Partial<EventRow> = {}
  if (ex.title !== row.title) patch.title = row.title
  if (ex.description !== row.description) patch.description = row.description
  if (!sameInstant(ex.start_at, row.start_at)) patch.start_at = row.start_at
  if (!sameInstant(ex.end_at, row.end_at)) patch.end_at = row.end_at
  if ((ex.location ?? '') !== row.location) patch.location = row.location
  return patch
}

/** 同じ日（JST）に BIG HOP で似た題名の既存イベントがあれば返す */
export function findDuplicate(c: BighopCandidate, others: OtherEventRow[]): OtherEventRow | null {
  for (const o of others) {
    if (todayJst(new Date(o.start_at)) !== c.date) continue
    if (!PLACE_RE.test(`${o.location ?? ''} ${o.organizer_name_text ?? ''}`)) continue
    if (isSimilarTitle(c.title, o.title)) return o
  }
  return null
}

export async function syncBighop(db: BighopSyncDb, opts: SyncOptions): Promise<SyncResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const now = opts.now ?? new Date()
  const dryRun = !!opts.dryRun
  const result: SyncResult = {
    ok: true,
    fetched: { list: 0, details: 0, detailFailed: 0, calendar: 0, merged: 0, future: 0 },
    inserted: [], updated: [], unchanged: 0, skipped: [], duplicates: [], errors: [], dryRun,
  }

  // 1. カレンダー（1回だけ読む）
  const res = await fetchFn(BIGHOP_CALENDAR_URL, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; CiDAO-event-sync/1.0; +https://cidao.vercel.app)' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${BIGHOP_CALENDAR_URL}`)
  const entries = parseCalendarHtml(await res.text())
  // 記事が1件も読めないのはページの作りが変わったしるし（黙って0件で終わらせない）
  if (entries.length === 0) throw new Error('カレンダーから記事を1件も読めませんでした（ページの作りが変わった可能性）')
  result.fetched.calendar = entries.length

  // 2. 今日以降に終わる「イベント」だけ候補にする
  const today = todayJst(now)
  const live = entries.filter((e) => e.to >= today)
  result.fetched.list = live.length
  const candidates: BighopCandidate[] = []
  for (const e of live) {
    const why = excludeReason(e)
    if (why) {
      result.skipped.push(`${why}: ${e.title}`)
      continue
    }
    const { candidates: cs, reason } = toCandidates(e)
    if (reason) result.skipped.push(`${reason}: ${e.title}`)
    candidates.push(...cs.filter((c) => c.lastDate >= today))
  }
  // 管理画面の表示「BIG HOPで（merged）件を見て、今日以降（future）件のうち…」に合わせる
  result.fetched.merged = live.length
  result.fetched.future = candidates.length

  // 3. 既存・他経路
  const existing = new Map((await db.listExisting()).map((r) => [r.external_source_id, r]))
  const others = await db.listOtherFutureEvents(today)

  // 4. insert（欠けが無ければ公開・2026-12-19 事業主決定A）／update（下書きのみ。条件を満たせば公開に上げる）
  for (const c of candidates) {
    try {
      const base = candidateToRow(c, opts.botMemberId)
      const decision = decideSiteAutoPublish(base, today, !!opts.autoPublishStopped)
      const row: EventRow = { ...base, status: decision.publish ? 'open' : 'draft' }
      const ex = existing.get(c.sourceId)
      if (!ex) {
        const dup = findDuplicate(c, others)
        if (dup) {
          result.duplicates.push(`${c.date} ${row.title} ≈ 既存「${dup.title}」(${dup.id})`)
          continue
        }
        if (!dryRun) await db.insert(row)
        result.inserted.push(insertedLabel(c.date, row.title, decision))
        continue
      }
      if (ex.status !== 'draft') {
        result.unchanged++ // 公開済み・見送りは運営の判断を尊重して触らない
        continue
      }
      const patch = diffDraft(ex, row)
      if (decision.publish) patch.status = 'open'
      if (Object.keys(patch).length === 0) {
        result.unchanged++
        continue
      }
      if (!dryRun) await db.update(ex.id, patch)
      result.updated.push(`${c.date} ${row.title} [${Object.keys(patch).join(',')}]`)
    } catch (err) {
      result.ok = false
      result.errors.push(`${c.sourceId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return result
}
