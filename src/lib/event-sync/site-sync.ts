// 公式サイトの HTML だけを読む取り込み（印西市立図書館・印西市高齢者就労支援センター）の共通部分。
// 進め方は BIG HOP・いんざいネット.com の取り込みと同じ:
//   既存（同じ sourceId）が無ければ insert（欠けが無ければ公開・2026-12-19 事業主決定A）
//   既存が draft ならサイトの変更を反映。open／cancelled（公開済み・見送り）は触らない
//   他の経路で登録済みの同じ催しは insert しない

import { jstLocalToUtcIso, plusOneHourLocal } from '@/lib/datetime'
import { decideSiteAutoPublish, insertedLabel } from '@/lib/event-sync/auto-publish'
import { todayJst, type EventRow, type OtherEventRow, type SyncOptions, type SyncResult } from '@/lib/inzai-bunka/sync'

const FETCH_TIMEOUT_MS = 12_000
const FETCH_TRIES = 2
const USER_AGENT = 'Mozilla/5.0 (compatible; CiDAO-event-sync/1.0; +https://cidao.vercel.app)'
const TITLE_MAX = 80 // events.title の CHECK 制約

export type SiteEventRow = EventRow & { end_time_unknown: boolean }

/** CiDAO に入れる候補1件 */
export type SiteCandidate = {
  sourceId: string
  /** 開催日 YYYY-MM-DD */
  date: string
  title: string
  /** JST 壁掛け時刻 YYYY-MM-DDTHH:MM */
  startAt: string
  /** 終了時刻がサイトに無いときは null（終了時刻は未定として入れる） */
  endAt: string | null
  venue: string
  organizer: string
  category: 'kodomo' | 'bunka' | 'fukushi'
  capacity: number | null
  url: string
  description: string
}

export type SiteExistingRow = {
  id: string
  external_source_id: string
  status: string
  title: string
  description: string
  start_at: string
  end_at: string
  location: string | null
  capacity: number | null
  end_time_unknown: boolean | null
}

export type SiteSyncDb = {
  listExisting(): Promise<SiteExistingRow[]>
  listOtherFutureEvents(fromDate: string): Promise<OtherEventRow[]>
  insert(row: SiteEventRow): Promise<void>
  update(id: string, patch: Partial<SiteEventRow>): Promise<void>
}

export function emptyResult(dryRun: boolean): SyncResult {
  return {
    ok: true,
    fetched: { list: 0, details: 0, detailFailed: 0, calendar: 0, merged: 0, future: 0 },
    inserted: [], updated: [], unchanged: 0, skipped: [], duplicates: [], errors: [], dryRun,
  }
}

/** 市内のサイトは接続がときどき時間切れになるので、1回だけやり直す */
export async function fetchSiteText(fetchFn: typeof fetch, url: string): Promise<string> {
  let last: unknown
  for (let i = 0; i < FETCH_TRIES; i++) {
    try {
      const res = await fetchFn(url, {
        headers: { 'user-agent': USER_AGENT, 'accept-language': 'ja' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
      return await res.text()
    } catch (err) {
      last = err
    }
  }
  // 「fetch failed」だけでは原因が分からないので、接続エラーの種類を添える
  const code = (last as { cause?: { code?: string } } | undefined)?.cause?.code
  throw new Error(`${last instanceof Error ? last.message : String(last)}${code ? ` ${code}` : ''}（${url}）`)
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

/** タグを落として、行ごとの素のテキストにする（<br> と段落・箇条書き・表の区切りは改行） */
export function htmlLines(html: string): string[] {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/<br\s*\/?>|<\/(p|li|div|tr|h\d|ul|ol|table|dt|dd)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .split('\n')
    .map((l) => l.replace(/[\s　]+/g, ' ').trim())
    .filter(Boolean)
}

/** 携帯・IP電話の番号は説明文に載せない（施設の固定電話は載せてよい） */
export function stripMobileNumbers(s: string): string {
  return s.replace(/0[5789]0[-‐−ー– ]?\d{4}[-‐−ー– ]?\d{4}/g, '')
}

export const WEEKDAYS = '日月火水木金土'

/**
 * 年の書いていない「月/日（曜）」の年を、曜日が合う年に決める（前後1年のうち曜日が合う年は1つだけ）。
 * 合う年が無い・今日から離れすぎ（前は120日・先は250日を超える）ときは null。
 * 前を広く取ると、曜日の書き間違いが「去年の催し」として黙って消えるので120日にしている
 */
export function dateByWeekday(month: number, day: number, weekday: number, today: string): string | null {
  const base = Number(today.slice(0, 4))
  const t = Date.parse(`${today}T00:00:00Z`)
  for (const y of [base, base + 1, base - 1]) {
    const d = new Date(Date.UTC(y, month - 1, day))
    if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day || d.getUTCDay() !== weekday) continue
    const diff = (d.getTime() - t) / 86_400_000
    if (diff >= -120 && diff <= 250) return d.toISOString().slice(0, 10)
  }
  return null
}

export function candidateToRow(c: SiteCandidate, source: string, botMemberId: string): SiteEventRow {
  const title = c.title.length > TITLE_MAX ? `${c.title.slice(0, TITLE_MAX - 1)}…` : c.title
  return {
    title,
    description: c.description,
    category: c.category,
    start_at: jstLocalToUtcIso(c.startAt),
    end_at: jstLocalToUtcIso(c.endAt ?? plusOneHourLocal(c.startAt)),
    end_time_unknown: c.endAt === null,
    location: c.venue,
    online_flag: false,
    capacity: c.capacity,
    fee: null,
    organizer_type: 'member',
    organizer_id: botMemberId,
    organizer_name_text: c.organizer,
    proxy_registration: true,
    proxy_source_url: c.url,
    external_source: source,
    external_source_id: c.sourceId,
    flyer_image_url: null,
    status: 'draft',
  }
}

const sameInstant = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime()

export function diffDraft(ex: SiteExistingRow, row: SiteEventRow): Partial<SiteEventRow> {
  const patch: Partial<SiteEventRow> = {}
  if (ex.title !== row.title) patch.title = row.title
  if (ex.description !== row.description) patch.description = row.description
  if (!sameInstant(ex.start_at, row.start_at)) patch.start_at = row.start_at
  if (!sameInstant(ex.end_at, row.end_at)) patch.end_at = row.end_at
  if (!!ex.end_time_unknown !== row.end_time_unknown) patch.end_time_unknown = row.end_time_unknown
  if ((ex.location ?? '') !== row.location) patch.location = row.location
  if (ex.capacity !== row.capacity) patch.capacity = row.capacity
  return patch
}

/** 今日以降の候補を events に反映し、result に書き足す */
export async function applySiteCandidates<C extends SiteCandidate>(
  db: SiteSyncDb,
  source: string,
  candidates: C[],
  result: SyncResult,
  opts: SyncOptions,
  isSameEvent: (c: C, o: OtherEventRow) => boolean,
): Promise<void> {
  const today = todayJst(opts.now ?? new Date())
  const unique = [...new Map(candidates.filter((c) => c.date >= today).map((c) => [c.sourceId, c])).values()]
  result.fetched.future = unique.length

  const existing = new Map((await db.listExisting()).map((r) => [r.external_source_id, r]))
  const others = await db.listOtherFutureEvents(today)

  for (const c of unique) {
    try {
      const base = candidateToRow(c, source, opts.botMemberId)
      const decision = decideSiteAutoPublish(base, today, !!opts.autoPublishStopped)
      const row: SiteEventRow = { ...base, status: decision.publish ? 'open' : 'draft' }
      const ex = existing.get(c.sourceId)
      if (!ex) {
        const dup = others.find((o) => todayJst(new Date(o.start_at)) === c.date && isSameEvent(c, o))
        if (dup) {
          result.duplicates.push(`${c.date} ${row.title} ≈ 既存「${dup.title}」(${dup.id})`)
          continue
        }
        if (!opts.dryRun) await db.insert(row)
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
      if (!opts.dryRun) await db.update(ex.id, patch)
      result.updated.push(`${c.date} ${row.title} [${Object.keys(patch).join(',')}]`)
    } catch (err) {
      result.ok = false
      result.errors.push(`${c.sourceId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
