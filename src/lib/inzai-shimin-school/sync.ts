// いんざい市民スクールの講座を、CiDAO の events に「下書き」として入れる本体。
//
// 流れ: 一覧（施設で探す・すべて）→ 各詳細 → 開催日の行から時刻を取る → 今日以降
//       → 既存（同じ講座番号）が無ければ status='draft' で insert（2026-12-04 事業主決定A：自動取り込み＋運営の承認後に公開）
//       → 既存が draft なら講座ページの変更を反映（update）。open／cancelled（公開済み・見送り）は触らない
//       → 他の経路で登録済み（同日・支援センター等・似た題名）のものは insert しない
// 運営は管理画面「イベント一括取り込み」の「確認待ちの候補」で「公開」か「見送り」を押す。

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
  INZAI_SHIMIN_SCHOOL_LIST_URL,
  INZAI_SHIMIN_SCHOOL_SOURCE,
  detailUrl,
  parseDetailHtml,
  parseListHtml,
  toCandidate,
  type SchoolCandidate,
  type SchoolDetail,
} from './school'

const FETCH_TIMEOUT_MS = 15_000
const DETAIL_CONCURRENCY = 3
const PLACE_RE = /市民活動支援センター|コスモスパレット|市民スクール/

export type SchoolExistingRow = {
  id: string
  external_source_id: string
  status: string
  title: string
  description: string
  start_at: string
  end_at: string
  location: string | null
  fee: number | null
  capacity: number | null
}

export type SchoolSyncDb = {
  listExisting(): Promise<SchoolExistingRow[]>
  listOtherFutureEvents(fromDate: string): Promise<OtherEventRow[]>
  insert(row: EventRow): Promise<void>
  update(id: string, patch: Partial<EventRow>): Promise<void>
}

export function candidateToRow(c: SchoolCandidate, botMemberId: string): EventRow {
  return {
    title: c.title,
    description: c.description,
    category: 'machizukuri',
    start_at: jstLocalToUtcIso(c.startAt),
    end_at: jstLocalToUtcIso(c.endAt),
    location: c.venue,
    online_flag: false,
    capacity: c.capacity,
    fee: c.fee,
    organizer_type: 'member',
    organizer_id: botMemberId,
    organizer_name_text: c.facility || 'いんざい市民スクール',
    proxy_registration: true,
    proxy_source_url: c.url,
    external_source: INZAI_SHIMIN_SCHOOL_SOURCE,
    external_source_id: c.sourceId,
    flyer_image_url: null,
    status: 'draft',
  }
}

const sameInstant = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime()

export function diffDraft(ex: SchoolExistingRow, row: EventRow): Partial<EventRow> {
  const patch: Partial<EventRow> = {}
  if (ex.title !== row.title) patch.title = row.title
  if (ex.description !== row.description) patch.description = row.description
  if (!sameInstant(ex.start_at, row.start_at)) patch.start_at = row.start_at
  if (!sameInstant(ex.end_at, row.end_at)) patch.end_at = row.end_at
  if ((ex.location ?? '') !== row.location) patch.location = row.location
  if ((ex.fee === null ? null : Number(ex.fee)) !== row.fee) patch.fee = row.fee
  if (ex.capacity !== row.capacity) patch.capacity = row.capacity
  return patch
}

/** 同じ日（JST）に支援センター等で似た題名の既存イベントがあれば返す */
export function findDuplicate(c: SchoolCandidate, others: OtherEventRow[]): OtherEventRow | null {
  const base = c.title.replace(/（第\d+回）$/, '')
  for (const o of others) {
    if (todayJst(new Date(o.start_at)) !== c.date) continue
    if (!PLACE_RE.test(`${o.location ?? ''} ${o.organizer_name_text ?? ''}`)) continue
    if (isSimilarTitle(base, o.title)) return o
  }
  return null
}

async function fetchText(fetchFn: typeof fetch, url: string): Promise<string> {
  const res = await fetchFn(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; CiDAO-event-sync/1.0; +https://cidao.vercel.app)' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
  return await res.text()
}

export async function syncInzaiShiminSchool(db: SchoolSyncDb, opts: SyncOptions): Promise<SyncResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const log = opts.log ?? (() => {})
  const now = opts.now ?? new Date()
  const dryRun = !!opts.dryRun
  const result: SyncResult = {
    ok: true,
    fetched: { list: 0, details: 0, detailFailed: 0, calendar: 0, merged: 0, future: 0 },
    inserted: [], updated: [], unchanged: 0, skipped: [], duplicates: [], errors: [], dryRun,
  }

  // 1. 一覧（今日以降だけ）
  const items = parseListHtml(await fetchText(fetchFn, INZAI_SHIMIN_SCHOOL_LIST_URL))
  result.fetched.list = items.length
  const today = todayJst(now)
  const future = items.filter((it) => it.date >= today)
  result.fetched.future = future.length

  // 2. 詳細（並列3）
  const details = new Map<string, SchoolDetail | null>()
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(DETAIL_CONCURRENCY, future.length) }, async () => {
      while (next < future.length) {
        const it = future[next++]
        try {
          details.set(it.no, parseDetailHtml(await fetchText(fetchFn, detailUrl(it.no))))
          result.fetched.details++
        } catch (err) {
          result.fetched.detailFailed++
          result.errors.push(`detail ${it.no}: ${err instanceof Error ? err.message : String(err)}`)
          log(`detail failed ${it.no}`)
          details.set(it.no, null)
        }
      }
    }),
  )

  // 連続講座の回によっては「開催日時」欄が空のことがある（2026-12-04 実例：講座番号2477）。
  // 同じ題名の別の回の詳細に全回の日時が並んでいるので、それを借りる
  const sessionsByTitle = new Map<string, SchoolDetail['sessions']>()
  for (const it of future) {
    const d = details.get(it.no)
    if (d && d.sessions.length > 0 && !sessionsByTitle.has(it.title)) sessionsByTitle.set(it.title, d.sessions)
  }
  const candidates: SchoolCandidate[] = []
  for (const it of future) {
    const own = details.get(it.no) ?? null
    const borrowed = sessionsByTitle.get(it.title)
    const d = own && own.sessions.length === 0 && borrowed ? { ...own, sessions: borrowed } : own
    const c = toCandidate(it, d)
    if (c) candidates.push(c)
    else if (details.get(it.no)) result.skipped.push(`時刻が読めない: ${it.date} ${it.title}`)
  }
  result.fetched.merged = candidates.length

  // 3. 既存・他経路
  const existingRows = await db.listExisting()
  const existing = new Map(existingRows.map((r) => [r.external_source_id, r]))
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
