// いんざいネット.com のイベント情報の催しを、CiDAO の events に「下書き」として入れる本体（2026-12-19 事業主指示）。
//
// 流れ: 一覧（/event/）を1回読む → 印西市内（「印西市」「〜地区」・地区なしは会場に「印西」）の記事だけ、記事のページを読む
//       → 日時の欄を日付に直す → 最終日が今日以降 → 既存（同じ sourceId）が無ければ status='draft' で insert
//       → 既存が draft なら記事の変更を反映（update）。open／cancelled（公開済み・見送り）は触らない
//       → 他の経路で登録済み（同じ日・似た題名。会場は問わない）のものは insert しない（文化ホールの催しは文化ホールの取り込みと重なる）
// 運営は管理画面「イベント一括取り込み」の「確認待ちの候補」で「公開」か「見送り」を押す。AI は使わない。

import { jstLocalToUtcIso } from '@/lib/datetime'
import { diffDraft, type BighopExistingRow } from '@/lib/bighop/sync'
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
  INZAINET_LIST_URL,
  INZAINET_SOURCE,
  areaExcludeReason,
  parseDetailHtml,
  parseListHtml,
  toCandidates,
  type InzainetCandidate,
} from './events'

const FETCH_TIMEOUT_MS = 20_000
const USER_AGENT = 'Mozilla/5.0 (compatible; CiDAO-event-sync/1.0; +https://cidao.vercel.app)'

export type InzainetExistingRow = BighopExistingRow

export type InzainetSyncDb = {
  listExisting(): Promise<InzainetExistingRow[]>
  listOtherFutureEvents(fromDate: string): Promise<OtherEventRow[]>
  insert(row: EventRow): Promise<void>
  update(id: string, patch: Partial<EventRow>): Promise<void>
}

export function candidateToRow(c: InzainetCandidate, botMemberId: string): EventRow {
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
    organizer_name_text: c.organizer,
    proxy_registration: true,
    proxy_source_url: c.url,
    external_source: INZAINET_SOURCE,
    external_source_id: c.sourceId,
    flyer_image_url: null,
    status: 'draft',
  }
}

/** 同じ日（JST）に似た題名の既存イベントがあれば返す（会場は問わない） */
export function findDuplicate(c: InzainetCandidate, others: OtherEventRow[]): OtherEventRow | null {
  for (const o of others) {
    if (todayJst(new Date(o.start_at)) !== c.date) continue
    if (isSimilarTitle(c.title, o.title)) return o
  }
  return null
}

async function fetchText(fetchFn: typeof fetch, url: string): Promise<string> {
  const res = await fetchFn(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
  return res.text()
}

export async function syncInzainet(db: InzainetSyncDb, opts: SyncOptions): Promise<SyncResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const now = opts.now ?? new Date()
  const dryRun = !!opts.dryRun
  const result: SyncResult = {
    ok: true,
    fetched: { list: 0, details: 0, detailFailed: 0, calendar: 0, merged: 0, future: 0 },
    inserted: [], updated: [], unchanged: 0, skipped: [], duplicates: [], errors: [], dryRun,
  }
  const today = todayJst(now)

  // 1. 一覧（1回だけ読む）
  const cards = parseListHtml(await fetchText(fetchFn, INZAINET_LIST_URL))
  // 記事が1件も読めないのはページの作りが変わったしるし（黙って0件で終わらせない）
  if (cards.length === 0) throw new Error('イベント一覧から記事を1件も読めませんでした（ページの作りが変わった可能性）')
  result.fetched.list = cards.length

  // 2. 印西市内の記事だけ、記事のページを読んで候補にする
  const candidates: InzainetCandidate[] = []
  for (const card of cards) {
    const why = areaExcludeReason(card)
    if (why) {
      result.skipped.push(`${why}: ${card.title}`)
      continue
    }
    result.fetched.merged++
    let html: string
    try {
      html = await fetchText(fetchFn, card.url)
      result.fetched.details++
    } catch (err) {
      result.fetched.detailFailed++
      result.skipped.push(`記事のページを読めない（${err instanceof Error ? err.message : String(err)}）: ${card.title}`)
      continue
    }
    const { candidates: cs, reason } = toCandidates(card, parseDetailHtml(html), today)
    if (reason) result.skipped.push(`${reason}: ${card.title}`)
    candidates.push(...cs)
  }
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
