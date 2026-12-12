// 外部の AI（ChatGPT の Custom GPT など）が集めたイベントを「確認待ちの候補」として受け取る処理（2026-12-12）。
//
// 決まり（事業主決定A・設計ノート cidao/2026-12-12_外部AIからのイベント登録方式の検討.md）
//   - 入れるのは必ず status='draft'（確認待ち）。公開・通知・SNS は、運営が候補一覧で「公開」を押したときだけ
//   - この口で直せるのは、自分の出どころ（AI_COLLECT_SOURCE）の draft だけ。公開中・見送り済み・他の出どころの行は書き換えない
//   - 公開中の行への変更・中止は「知らせ（notices）」として実行記録に残し、運営が判断する（AI の誤りで消さない）
//   - チラシ画像は保存しない（転載の確認が要るため）。リンクだけ説明文に残す
//
// route.ts が本物の Supabase を、テストは偽物を CandidateDb として渡す。

import { createHash } from 'node:crypto'
import { jstLocalToUtcIso, plusOneHourLocal } from '@/lib/datetime'
import { PROPOSAL_CATEGORIES } from '@/lib/categories'
import { isSimilarTitle, normalizeTitle, todayJst, type SyncResult } from '@/lib/inzai-bunka/sync'

export const AI_COLLECT_SOURCE = 'ai-collect-chatgpt'
/** 1回の送信で受け取る候補の上限 */
export const MAX_CANDIDATES_PER_REQUEST = 30
/** 1時間に受け付ける送信の上限（確認のみ＝dry は数えない） */
export const MAX_RUNS_PER_HOUR = 6
/** 受け付ける開催日の範囲（今日から何日先まで） */
export const MAX_DAYS_AHEAD = 400

const TITLE_MAX = 80
const DESCRIPTION_MAX = 4000
const TEXT_MAX = 200
const LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

export type CandidateInput = {
  /** upsert（登録・更新。省略時）／cancel（中止の知らせ） */
  action?: 'upsert' | 'cancel'
  title: string
  /** 開始（日本時間）YYYY-MM-DDTHH:MM */
  start_at: string
  /** 終了（日本時間）YYYY-MM-DDTHH:MM。分からなければ省略（開始の1時間後を入れ「終了時刻は未定」にする） */
  end_at?: string
  location?: string
  organizer_name?: string
  category?: string
  description?: string
  /** 参加費（円）。無料は 0 */
  fee?: number
  /** 情報源のページ（必須・http/https） */
  source_url: string
  /** チラシ画像のURL（任意）。画像は保存せず、リンクだけ説明文に残す */
  flyer_url?: string
  /** 中止のときの理由など（任意） */
  note?: string
}

/** 照合に使う既存の行（同じ日のもの） */
export type ExistingRow = {
  id: string
  title: string
  start_at: string
  end_at: string
  status: 'draft' | 'open' | 'closed' | 'cancelled'
  external_source: string | null
  location: string | null
  description: string
  category: string
  fee: number | null
  organizer_name_text: string | null
  proxy_source_url: string | null
  end_time_unknown: boolean | null
}

export type CandidateRow = {
  title: string
  description: string
  category: string
  start_at: string
  end_at: string
  end_time_unknown: boolean
  location: string
  online_flag: false
  fee: number | null
  organizer_type: 'member'
  organizer_id: string
  organizer_name_text: string
  proxy_registration: true
  proxy_source_url: string
  external_source: string
  external_source_id: string
  flyer_image_url: null
  status: 'draft'
}

export type CandidateDb = {
  /** 開始日（JST の YYYY-MM-DD）が同じ行を、出どころ・状態を問わず返す */
  listSameDay(dateJst: string): Promise<ExistingRow[]>
  insert(row: CandidateRow): Promise<string>
  update(id: string, patch: Partial<CandidateRow> | { status: 'cancelled'; description: string }): Promise<void>
}

export type ItemResult = {
  index: number
  title: string
  date: string | null
  result: 'inserted' | 'updated' | 'unchanged' | 'duplicate' | 'cancelled' | 'notice' | 'skipped' | 'error'
  reason?: string
  event_id?: string
}

export type CandidateRunResult = SyncResult & { notices: string[]; items: ItemResult[] }

type Validated = { ok: true; value: Required<Pick<CandidateInput, 'title' | 'start_at' | 'source_url'>> & CandidateInput } | { ok: false; reason: string }

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

function addDays(dateJst: string, days: number): string {
  const d = new Date(`${dateJst}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** 1件分の形の確認。通らないものは理由を返す（他の件は続けて処理する） */
export function validateCandidate(raw: unknown, today: string): Validated {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: '候補がオブジェクトではありません' }
  const r = raw as Record<string, unknown>
  const action = r.action === undefined ? 'upsert' : r.action
  if (action !== 'upsert' && action !== 'cancel') return { ok: false, reason: 'action は upsert か cancel です' }
  const title = str(r.title)
  if (!title) return { ok: false, reason: 'title がありません' }
  const start = str(r.start_at)
  if (!LOCAL_RE.test(start)) return { ok: false, reason: 'start_at は YYYY-MM-DDTHH:MM（日本時間）で送ってください' }
  if (Number.isNaN(new Date(jstLocalToUtcIso(start)).getTime())) return { ok: false, reason: 'start_at が日付として読めません' }
  const end = str(r.end_at)
  if (end) {
    if (!LOCAL_RE.test(end)) return { ok: false, reason: 'end_at は YYYY-MM-DDTHH:MM（日本時間）で送ってください' }
    if (end < start) return { ok: false, reason: 'end_at が start_at より前です' }
  }
  const date = start.slice(0, 10)
  if (date < today) return { ok: false, reason: '開催日が過ぎています' }
  if (date > addDays(today, MAX_DAYS_AHEAD)) return { ok: false, reason: `開催日が ${MAX_DAYS_AHEAD} 日より先です` }
  const sourceUrl = str(r.source_url)
  if (!isHttpUrl(sourceUrl)) return { ok: false, reason: 'source_url（情報源のページ）は http(s) のURLが必要です' }
  const flyerUrl = str(r.flyer_url)
  if (flyerUrl && !isHttpUrl(flyerUrl)) return { ok: false, reason: 'flyer_url は http(s) のURLにしてください' }
  let fee: number | undefined
  if (r.fee !== undefined && r.fee !== null) {
    if (typeof r.fee !== 'number' || !Number.isFinite(r.fee) || r.fee < 0) return { ok: false, reason: 'fee は 0 以上の数で送ってください' }
    fee = Math.floor(r.fee)
  }
  return {
    ok: true,
    value: {
      action,
      title,
      start_at: start,
      end_at: end || undefined,
      location: str(r.location) || undefined,
      organizer_name: str(r.organizer_name) || undefined,
      category: str(r.category) || undefined,
      description: str(r.description) || undefined,
      fee,
      source_url: sourceUrl,
      flyer_url: flyerUrl || undefined,
      note: str(r.note) || undefined,
    },
  }
}

/** 二重登録をデータベースでも止めるための出どころID（情報源・開催日・題名から作る） */
export function candidateExternalId(c: Pick<CandidateInput, 'source_url' | 'start_at' | 'title'>): string {
  const key = `${c.source_url.trim()}|${c.start_at.slice(0, 10)}|${normalizeTitle(c.title)}`
  return `ai:${createHash('sha256').update(key).digest('hex').slice(0, 32)}`
}

export function candidateDescription(c: CandidateInput, endUnknown: boolean): string {
  const lines: string[] = []
  if (c.description) lines.push(c.description, '')
  if (c.organizer_name) lines.push(`主催：${c.organizer_name}`)
  if (endUnknown) lines.push('※ 終了時刻は情報源に書かれていません')
  lines.push(`出典：${c.source_url}`)
  if (c.flyer_url) lines.push(`チラシ（出典元）：${c.flyer_url}`)
  lines.push('※ ウェブ上の告知から AI が集めた情報です。日時・会場・料金は出典で確認してください。')
  return clip(lines.join('\n'), DESCRIPTION_MAX)
}

export function candidateToRow(c: CandidateInput, botMemberId: string): CandidateRow {
  const endUnknown = !c.end_at
  const endLocal = c.end_at ?? plusOneHourLocal(c.start_at)
  const organizer = clip(c.organizer_name || '主催者不明', TEXT_MAX)
  return {
    title: clip(c.title, TITLE_MAX),
    description: candidateDescription(c, endUnknown),
    category: PROPOSAL_CATEGORIES.some((k) => k.key === c.category) ? (c.category as string) : 'machizukuri',
    start_at: jstLocalToUtcIso(c.start_at),
    end_at: jstLocalToUtcIso(endLocal),
    end_time_unknown: endUnknown,
    location: clip(c.location ?? '', TEXT_MAX),
    online_flag: false,
    fee: c.fee ?? null,
    organizer_type: 'member',
    organizer_id: botMemberId,
    organizer_name_text: clip(`${organizer}（ウェブ上の告知より）`, TITLE_MAX),
    proxy_registration: true,
    proxy_source_url: c.source_url,
    external_source: AI_COLLECT_SOURCE,
    external_source_id: candidateExternalId(c),
    flyer_image_url: null,
    status: 'draft',
  }
}

const DIFF_KEYS = ['title', 'description', 'category', 'start_at', 'end_at', 'end_time_unknown', 'location', 'fee', 'organizer_name_text', 'proxy_source_url'] as const

function sameInstant(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b
  return new Date(a).getTime() === new Date(b).getTime()
}

/** 自分の draft と送られてきた内容の違い（同じなら空） */
export function diffCandidate(ex: ExistingRow, row: CandidateRow): Partial<CandidateRow> {
  const patch: Partial<CandidateRow> = {}
  for (const k of DIFF_KEYS) {
    const a = (ex as Record<string, unknown>)[k] ?? null
    const b = (row as Record<string, unknown>)[k] ?? null
    const same = k === 'start_at' || k === 'end_at' ? sameInstant(a as string | null, b as string | null) : a === b
    if (!same) (patch as Record<string, unknown>)[k] = b
  }
  return patch
}

/** 同じ催しとみなす既存行（同じ日＋似た題名）。自分の出どころを先に、それ以外を後に返す */
export function matchExisting(title: string, sameDay: ExistingRow[]): { own: ExistingRow | null; other: ExistingRow | null } {
  const similar = sameDay.filter((r) => isSimilarTitle(title, r.title))
  return {
    own: similar.find((r) => r.external_source === AI_COLLECT_SOURCE) ?? null,
    other: similar.find((r) => r.external_source !== AI_COLLECT_SOURCE && r.status !== 'cancelled') ?? null,
  }
}

export type ProcessOptions = {
  botMemberId: string
  dryRun: boolean
  now?: Date
}

/** 送られてきた候補を1件ずつ照合して、作る・直す・知らせる。データベースへの書き込みは dryRun でなければ行う */
export async function processCandidates(rawList: unknown[], db: CandidateDb, opts: ProcessOptions): Promise<CandidateRunResult> {
  const today = todayJst(opts.now ?? new Date())
  const result: CandidateRunResult = {
    ok: true,
    fetched: { list: rawList.length, details: 0, detailFailed: 0, calendar: 0, merged: 0, future: 0 },
    inserted: [], updated: [], unchanged: 0, skipped: [], duplicates: [], errors: [], dryRun: opts.dryRun,
    notices: [], items: [],
  }
  const sameDayCache = new Map<string, ExistingRow[]>()
  const seenInRequest = new Set<string>()

  for (let i = 0; i < rawList.length; i++) {
    const v = validateCandidate(rawList[i], today)
    if (!v.ok) {
      const title = str((rawList[i] as Record<string, unknown> | null)?.title)
      result.skipped.push(`#${i} ${title || '（題名なし）'}：${v.reason}`)
      result.items.push({ index: i, title, date: null, result: 'skipped', reason: v.reason })
      continue
    }
    const c = v.value
    const date = c.start_at.slice(0, 10)
    const label = `${date} ${c.title}`
    const reqKey = `${date}|${normalizeTitle(c.title)}`
    if (seenInRequest.has(reqKey)) {
      result.duplicates.push(`${label}（同じ送信の中で重複）`)
      result.items.push({ index: i, title: c.title, date, result: 'duplicate', reason: '同じ送信の中で重複しています' })
      continue
    }
    seenInRequest.add(reqKey)

    try {
      let sameDay = sameDayCache.get(date)
      if (!sameDay) {
        sameDay = await db.listSameDay(date)
        sameDayCache.set(date, sameDay)
      }
      const { own, other } = matchExisting(c.title, sameDay)
      const row = candidateToRow(c, opts.botMemberId)

      if (c.action === 'cancel') {
        if (own && own.status === 'draft') {
          const description = clip(`【中止の知らせ】${c.note ?? '情報源で中止と告知されました'}（出典：${c.source_url}）\n\n${own.description}`, DESCRIPTION_MAX)
          if (!opts.dryRun) await db.update(own.id, { status: 'cancelled', description })
          result.updated.push(`${label} [中止のため候補を見送り]`)
          result.items.push({ index: i, title: c.title, date, result: 'cancelled', event_id: own.id })
          continue
        }
        const target = own && own.status !== 'cancelled' ? own : other
        if (target && target.status !== 'cancelled') {
          const msg = `中止の知らせ：${label} → 公開中または他の出どころの「${target.title}」(${target.id})。運営が確認してください。理由：${c.note ?? 'なし'}／出典 ${c.source_url}`
          result.notices.push(msg)
          result.items.push({ index: i, title: c.title, date, result: 'notice', reason: '公開中または他の出どころの行なので、自動では中止にしません', event_id: target.id })
          continue
        }
        result.skipped.push(`${label}：中止の知らせ（該当する催しが見つかりません）`)
        result.items.push({ index: i, title: c.title, date, result: 'skipped', reason: '中止の対象が見つかりません' })
        continue
      }

      if (own) {
        if (own.status === 'cancelled') {
          result.unchanged++
          result.items.push({ index: i, title: c.title, date, result: 'unchanged', reason: '運営が見送った候補なので、再登録しません', event_id: own.id })
          continue
        }
        const patch = diffCandidate(own, row)
        if (Object.keys(patch).length === 0) {
          result.unchanged++
          result.items.push({ index: i, title: c.title, date, result: 'unchanged', event_id: own.id })
          continue
        }
        if (own.status === 'draft') {
          if (!opts.dryRun) await db.update(own.id, patch)
          result.updated.push(`${label} [${Object.keys(patch).join(',')}]`)
          result.items.push({ index: i, title: c.title, date, result: 'updated', event_id: own.id })
          continue
        }
        const msg = `変更の知らせ：${label} → 公開中の「${own.title}」(${own.id}) と ${Object.keys(patch).join(',')} が違います。運営が確認してください。出典 ${c.source_url}`
        result.notices.push(msg)
        result.items.push({ index: i, title: c.title, date, result: 'notice', reason: '公開中なので自動では書き換えません', event_id: own.id })
        continue
      }

      if (other) {
        result.duplicates.push(`${label} ≈ 既存「${other.title}」(${other.id})`)
        result.items.push({ index: i, title: c.title, date, result: 'duplicate', reason: `すでに登録があります：${other.title}`, event_id: other.id })
        continue
      }

      const id = opts.dryRun ? undefined : await db.insert(row)
      result.inserted.push(label)
      result.items.push({ index: i, title: c.title, date, result: 'inserted', event_id: id })
      // 同じ日の後続の候補とも照合できるよう、作った行を手元の一覧に足す
      sameDay.push({
        id: id ?? `dry-${i}`, title: row.title, start_at: row.start_at, end_at: row.end_at, status: 'draft',
        external_source: AI_COLLECT_SOURCE, location: row.location, description: row.description, category: row.category,
        fee: row.fee, organizer_name_text: row.organizer_name_text, proxy_source_url: row.proxy_source_url, end_time_unknown: row.end_time_unknown,
      })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      result.errors.push(`${label}：${message}`)
      result.items.push({ index: i, title: c.title, date, result: 'error', reason: message })
    }
  }
  result.fetched.merged = rawList.length
  result.fetched.future = result.items.filter((x) => x.date !== null).length
  result.ok = result.errors.length === 0
  return result
}
