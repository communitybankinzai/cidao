// 子育て支援拠点・児童館の『おたより』（PDF）から催しを CiDAO の events に入れる本体。
//
// 流れ: 一覧ページ（と案内ページ）を解析 → まだ読んでいない今月号以降の PDF を、上限の本数まで
//       → Claude に読ませる → 年は号の年月から決める → 今日以降だけ → 他の経路・前の号との重複を除く
//       → 日付・時刻・場所がそろっていれば公開、欠けや曜日の食い違いがあれば下書きで insert（PDF 1本ぶんをまとめて）
// 読んだ印: events.external_source_id（otayori:<ファイル名>:<連番>）と、実行記録 event_sync_runs.detail.read_pdfs
//           （催しが1件も入らなかった PDF を毎日読み直して費用を払わないため。Instagram の scanned と同じ考え方）。
//
// fetch・DB・AI 読み取りは引数で差し替えられる（route.ts が本物を渡す）。

import { jstLocalToUtcIso } from '@/lib/datetime'
import { decideSiteAutoPublish } from '@/lib/event-sync/auto-publish'
import { weekdayMatches } from '@/lib/event-scan-rows'
import { autoPublishMark, type AutoPublishDecision } from '@/lib/instagram-events/auto-publish'
import { DEFAULT_SCAN_MODEL, findDuplicateByPlaceTime, toAIUsage } from '@/lib/instagram-events/sync'
import { isSimilarTitle, normalizeTitle, todayJst, type EventRow, type OtherEventRow, type SyncOptions, type SyncResult } from '@/lib/inzai-bunka/sync'
import type { AIUsage } from '@/lib/ai/types'
import { extractFromOtayori, type OtayoriDocument, type OtayoriEvent, type OtayoriExtract, type OtayoriKind } from './extract'
import { OTAYORI_GUIDE_URL, OTAYORI_LIST_URL, parseFacilityNames, parseOtayoriList, type Issue, type OtayoriPdf } from './page'

export const OTAYORI_SOURCE = 'inzai-kosodate-otayori'
export const OTAYORI_SCAN_PURPOSE = 'event_scan_otayori'
/** 1回の実行で読む PDF の本数（環境変数 OTAYORI_EVENT_SCAN_MAX_PDFS で変えられる） */
export const DEFAULT_MAX_PDFS_PER_RUN = 4
/** 月の読み取り費用の上限（円）の既定 */
export const DEFAULT_OTAYORI_BUDGET_JPY = 800
/** 1回の実行に使える時間（ms）。route.ts の maxDuration 300 秒より短くする */
export const DEFAULT_TIME_BUDGET_MS = 285_000
/** 残り時間がこれより短ければ AI を呼ばず、次の回へ回す（途中で打ち切ると、結果が残らず費用だけかかる） */
export const MIN_AI_MS = 220_000
/** この回数読めなかった PDF はあきらめる */
export const MAX_CONTENT_FAILURES = 3
/** 1本に数分かかるので、上限の本数は同時に読む */
const READ_CONCURRENCY = 4
const MAX_PDF_BYTES = 15 * 1024 * 1024
const MAX_PDF_PAGES = 8
const PAGE_TIMEOUT_MS = 15_000
/** PDF は大きいもの（約6MB）があり、市サイトの返事も遅いことがある */
const PDF_TIMEOUT_MS = 30_000
const FETCH_ATTEMPTS = 3
const TITLE_MAX = 80
const ASSUMED_START = '09:00'
const ASSUMED_END = '17:00'
const USER_AGENT = 'Mozilla/5.0 (compatible; CiDAO-event-sync/1.0; +https://cidao.vercel.app)'

export type OtayoriRow = EventRow & { end_time_unknown: boolean }

export type OtayoriOtherEvent = OtherEventRow & { external_source: string | null }

export type OtayoriDb = {
  /** このおたより取り込みで入った行の external_source_id */
  listExistingSourceIds(): Promise<string[]>
  /** 過去の本実行の記録。failed は失敗した回数ぶん同じ名前が並ぶ */
  /** firstRoundDone＝最初の1巡（掲載中の PDF を読み切る）が済んでいる */
  listPdfHistory(): Promise<{ read: string[]; failed: string[]; firstRoundDone: boolean }>
  /** fromDate（JST の日付）以降の全イベント（重複判定用） */
  listFutureEvents(fromDate: string): Promise<OtayoriOtherEvent[]>
  monthCostJpy(): Promise<number>
  /** PDF 1本ぶんをまとめて入れる（途中まで入って「読んだ」扱いにならないように） */
  insertMany(rows: OtayoriRow[]): Promise<void>
  recordUsage(args: { model: string; usage: AIUsage | null; error: string | null }): Promise<number | null>
}

export type OtayoriOptions = SyncOptions & {
  apiKey: string
  model?: string
  budgetJpy?: number
  maxPdfs?: number
  extract?: OtayoriExtract
  timeBudgetMs?: number
  /** 取得の再試行の間隔（テストでは 0） */
  retryDelayMs?: number
}

export type OtayoriResult = SyncResult & {
  /** 今回読み終えた PDF（event_sync_runs.detail.read_pdfs に残す） */
  readPdfs: string[]
  failedPdfs: string[]
  /** 最初の1巡が済んだか（event_sync_runs.detail.first_round_done に残す。済むまでは全部下書き） */
  firstRoundDone: boolean
  /** 種類ごとの、載せなかった件数と題名 */
  excluded: Record<ExcludedKind, number>
  excludedTitles: string[]
  /** 今月号以降で、まだ読んでいない本数（今回の後に残る分） */
  pending: number
  costJpy: number
  budget: { monthBeforeJpy: number; limitJpy: number; exhausted: boolean }
  /** ?dry=1 のときだけ：入れるはずだった行 */
  preview?: OtayoriRow[]
}

export function emptyOtayoriResult(dryRun: boolean, limitJpy: number): OtayoriResult {
  return {
    ok: true,
    fetched: { list: 0, details: 0, detailFailed: 0, calendar: 0, merged: 0, future: 0 },
    inserted: [], updated: [], unchanged: 0, skipped: [], duplicates: [], errors: [], dryRun,
    readPdfs: [], failedPdfs: [], pending: 0, costJpy: 0,
    firstRoundDone: false, excluded: { regular_play: 0, expert_visit: 0, other: 0 }, excludedTitles: [],
    budget: { monthBeforeJpy: 0, limitJpy, exhausted: false },
  }
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 市サイトは時々つながらない（Imperva）ので、本文の受け取りまでを、間をあけて数回試す */
async function fetchBytes(fetchFn: typeof fetch, url: string, delayMs: number, timeoutMs: number): Promise<ArrayBuffer> {
  let last: Error = new Error(`取得できない ${url}`)
  for (let i = 0; i < FETCH_ATTEMPTS; i++) {
    if (i > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs * i))
    try {
      const res = await fetchFn(url, {
        headers: { 'user-agent': USER_AGENT, 'accept-language': 'ja' },
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      })
      if (res.ok) return await res.arrayBuffer()
      last = new Error(`HTTP ${res.status} ${url}`)
      if (res.status === 404) break
    } catch (e) {
      last = new Error(`${errMessage(e)} ${url}`)
    }
  }
  throw last
}

async function fetchPage(fetchFn: typeof fetch, url: string, delayMs: number): Promise<string> {
  return new TextDecoder('utf-8').decode(await fetchBytes(fetchFn, url, delayMs, PAGE_TIMEOUT_MS))
}

/** 読んだ印・あきらめた分を除き、今月号以降を新しい号から並べる */
export function selectPdfs(
  pdfs: OtayoriPdf[],
  today: string,
  existingIds: string[],
  history: { read: string[]; failed: string[] },
): OtayoriPdf[] {
  const done = new Set(history.read)
  for (const id of existingIds) {
    const m = /^otayori:(.+):\d+$/.exec(id)
    if (m) done.add(m[1])
  }
  const failures = new Map<string, number>()
  for (const k of history.failed) failures.set(k, (failures.get(k) ?? 0) + 1)
  const thisMonth = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7))
  const order = (p: OtayoriPdf) => (p.issue ? p.issue.year * 12 + p.issue.month : thisMonth)
  return pdfs
    .filter((p) => !done.has(p.key) && (failures.get(p.key) ?? 0) < MAX_CONTENT_FAILURES && order(p) >= thisMonth)
    // 失敗したことのあるものは後ろへ（まだ読んでいない施設を先に）
    .sort((a, b) => (failures.get(a.key) ?? 0) - (failures.get(b.key) ?? 0) || order(b) - order(a))
}

/** 号の年月と催しの月日から日付（YYYY-MM-DD）を決める。12月号の「1/5」は翌年 */
export function dateFromIssue(issue: Issue, month: number, day: number): string | null {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return null
  const diff = month - issue.month
  const year = diff < -6 ? issue.year + 1 : diff > 6 ? issue.year - 1 : issue.year
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCMonth() !== month - 1) return null
  return d.toISOString().slice(0, 10)
}

function parseTime(s: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((s ?? '').normalize('NFKC').trim())
  if (!m) return null
  const h = Number(m[1])
  return h <= 23 && Number(m[2]) <= 59 ? `${String(h).padStart(2, '0')}:${m[2]}` : null
}

function plusOneHour(date: string, time: string): string {
  return new Date(Date.parse(`${date}T${time}:00Z`) + 3_600_000).toISOString().slice(0, 16)
}

function clip(s: string, max: number): string {
  const t = s.trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** 携帯電話の番号は載せない（施設の固定電話はそのまま） */
export function stripMobileNumbers(s: string): string {
  return s.replace(/0[789]0[-‐－ー\s]?\d{4}[-‐－ー\s]?\d{4}/g, '（電話番号は省略）')
}

/** 題名の後ろに付ける短い施設名（「誕生会」などは施設ごとにあるので、見分けられるようにする） */
export function shortFacility(facility: string): string {
  return facility.split(/[（(]/)[0].replace(/^印西市立/, '').trim()
}

const ROUTINE_RE = /^(自由来館|自由利用|開館|休館|振替休館|年末年始)/

export type ExcludedKind = Exclude<OtayoriKind, 'program'>

export const EXCLUDED_KIND_LABEL: Record<ExcludedKind, string> = {
  regular_play: '定例のあそび',
  expert_visit: '専門職の来館日・相談日',
  other: 'その他',
}

/** 題名にこの語があれば、AI が講座・行事と答えても載せない（AI の分類だけに頼らないための保険） */
export const EXCLUDE_TITLE_WORDS: Record<Exclude<ExcludedKind, 'other'>, readonly string[]> = {
  expert_visit: ['相談', '訪問', 'がいます', '来館', '来園', 'コンシェルジュ'],
  regular_play: ['ひろば', '広場', '開放', '砂あそび', '砂遊び', '自由あそび', '自由遊び', 'クラフト'],
}

/** 載せないものなら種類を返す。載せる（講座・行事）なら null */
export function excludedKindOf(title: string, facility: string, kind: OtayoriKind | undefined): ExcludedKind | null {
  if (kind !== 'program') return kind === 'regular_play' || kind === 'expert_visit' ? kind : 'other'
  // 「りんりんひろば」「わくわくぽかぽか広場」のような施設の名前は、語の判定から外す
  const inside = /[（(]([^）)]*)[）)]/.exec(facility)?.[1] ?? ''
  let t = title.normalize('NFKC')
  for (const name of [facility, shortFacility(facility), inside.replace(/^(印西市立|私立)/, '')]) {
    const n = name.normalize('NFKC')
    if (n.length >= 3) t = t.split(n).join('')
  }
  for (const k of ['expert_visit', 'regular_play'] as const) {
    if (EXCLUDE_TITLE_WORDS[k].some((w) => t.includes(w))) return k
  }
  return null
}

/** 施設の呼び名一覧（他の経路の催しの「場所」と突き合わせる） */
export function facilityKeys(facility: string, address: string): string[] {
  const inside = /[（(]([^）)]*)[）)]/.exec(facility)?.[1] ?? ''
  return [facility, shortFacility(facility), inside.replace(/^(印西市立|私立)/, ''), address]
    .map(normalizeTitle)
    .filter((k) => k.length >= 4)
}

/** 他の経路の催しが、この施設のものと見てよいか。場所が分からないものは「見てよい」（二重掲載を避ける側） */
export function placeMatches(other: Pick<OtherEventRow, 'title' | 'location' | 'organizer_name_text'>, keys: string[]): boolean {
  const location = normalizeTitle(other.location ?? '')
  if (!location || location.startsWith('印西市内')) return true
  const text = normalizeTitle(`${other.title} ${other.location ?? ''} ${other.organizer_name_text ?? ''}`)
  return keys.some((k) => text.includes(k) || (location.length >= 4 && k.includes(location)))
}

type Candidate = {
  rawTitle: string
  date: string
  timeKnown: boolean
  facility: string
  row: OtayoriRow
  decision: AutoPublishDecision
}

function stripSuffix(title: string, facility: string): string {
  const suffix = `（${shortFacility(facility)}）`
  return title.endsWith(suffix) ? title.slice(0, -suffix.length) : title
}

/** 同じ施設の中で同じ催しか（予定表と詳細の二重・前の号での予告） */
export function sameFacilityDuplicate(
  a: { title: string; timeKnown: boolean; startAt: string },
  b: { title: string; timeKnown: boolean; startAt: string },
): boolean {
  const x = normalizeTitle(a.title)
  const y = normalizeTitle(b.title)
  if (!x || !y) return false
  const timesDiffer = a.timeKnown && b.timeKnown && Date.parse(a.startAt) !== Date.parse(b.startAt)
  if (timesDiffer) return false
  if (x.includes(y) || y.includes(x)) return true
  // 似た題名だけで同じとみなすのは、開始時刻が両方分かって一致するときだけ（「あんよクラス」と「ベビークラス」を分ける）
  return a.timeKnown && b.timeKnown && isSimilarTitle(x, y)
}

/** 他の経路・前の号に同じ催しがあれば返す */
export function findOtayoriDuplicate(c: Candidate, address: string, others: OtayoriOtherEvent[]): OtayoriOtherEvent | null {
  const keys = facilityKeys(c.facility, address)
  const outside: OtayoriOtherEvent[] = []
  for (const o of others) {
    const mine = o.external_source === OTAYORI_SOURCE
    // DB は「+00:00」、こちらは「.000Z」の書き方なので、開始時刻を文字で比べる前にそろえる
    if (!mine) outside.push({ ...o, start_at: new Date(o.start_at).toISOString() })
    if (todayJst(new Date(o.start_at)) !== c.date) continue
    if (mine) {
      if ((o.organizer_name_text ?? '') !== c.row.organizer_name_text) continue
      // 既に入っている行の時刻が仮置き（09:00）かは分からないので、09:00 ちょうどは「時刻不明」とみなす
      const known = !/T09:00/.test(new Date(Date.parse(o.start_at) + 9 * 3_600_000).toISOString())
      if (sameFacilityDuplicate(
        { title: c.rawTitle, timeKnown: c.timeKnown, startAt: c.row.start_at },
        { title: stripSuffix(o.title, c.facility), timeKnown: known, startAt: o.start_at },
      )) return o
      continue
    }
    if (isSimilarTitle(c.rawTitle, o.title) && placeMatches(o, keys)) return o
  }
  // 題名が違っても、同じ開始時刻・同じ会場（Instagram 巡回と同じ決まり。このおたより同士には使わない）
  return (findDuplicateByPlaceTime(c.row.start_at, c.row.location, !c.timeKnown, outside) as OtayoriOtherEvent | null) ?? null
}

/** AI が数を空にして文字だけ返すことがあるので、文字から1通りに決まるときだけ補う */
export function feeOf(fee: number, text: string): number | null {
  if (Number.isInteger(fee) && fee >= 0) return fee
  const t = (text ?? '').normalize('NFKC')
  if (/無料/.test(t) && !/円/.test(t)) return 0
  const amounts = [...t.matchAll(/(\d[\d,]*)\s*円/g)]
  return amounts.length === 1 ? Number(amounts[0][1].replace(/,/g, '')) : null
}

export function capacityOf(capacity: number, text: string): number | null {
  if (Number.isInteger(capacity) && capacity > 0) return capacity
  const m = /(\d+)\s*(?:名|組)/.exec((text ?? '').normalize('NFKC'))
  return m && Number(m[1]) > 0 ? Number(m[1]) : null
}

export function toDescription(e: OtayoriEvent, facility: string, pdfUrl: string, timeAssumed: boolean): string {
  const lines: string[] = []
  if (e.summary?.trim()) lines.push(e.summary.trim(), '')
  if (e.target?.trim()) lines.push(`対象：${e.target.trim()}`)
  if (e.capacity_text?.trim()) lines.push(`定員：${e.capacity_text.trim()}`)
  const apply = e.application?.trim()
  if (e.application_required === 'yes') lines.push(`申込：必要${apply ? `（${apply}）` : ''}`)
  else if (e.application_required === 'no') lines.push(`申込：不要${apply ? `（${apply}）` : ''}`)
  else if (apply) lines.push(`申込：${apply}`)
  if (e.fee_text?.trim()) lines.push(`費用：${e.fee_text.trim()}`)
  if (timeAssumed) lines.push(`※ 時間はおたよりから読み取れなかったため ${ASSUMED_START}〜${ASSUMED_END} を仮置きしています`)
  lines.push(`出典：${facility || '子育て支援施設'}のおたより（印西市 いんざい子育てナビ） ${pdfUrl}`)
  lines.push('※ おたより（PDF）から AI が読み取った情報です。日時・対象・申込方法は元のおたよりで確認してください。')
  return stripMobileNumbers(lines.join('\n'))
}

/** 読み取った1件を events の行にする。日付が決められないものは null */
export function toCandidate(
  e: OtayoriEvent,
  doc: Pick<OtayoriDocument, 'facility_name' | 'address'>,
  pdf: OtayoriPdf,
  issue: Issue,
  botMemberId: string,
  today: string,
  autoPublishStopped: boolean,
): Candidate | null {
  const rawTitle = (e.title ?? '').replace(/^[★☆◎●○◆◇■□\s　]+/, '').trim()
  const date = dateFromIssue(issue, e.month, e.day)
  if (!rawTitle || !date) return null
  const endDate = (e.end_month && e.end_day ? dateFromIssue(issue, e.end_month, e.end_day) : null) ?? date
  const lastDate = endDate < date ? date : endDate

  const facility = pdf.facility || (doc.facility_name ?? '').trim()
  const start = parseTime(e.start_time)
  const end = parseTime(e.end_time)
  let startAt: string
  let endAt: string
  let endUnknown = false
  if (!start) {
    startAt = `${date}T${ASSUMED_START}`
    endAt = `${lastDate}T${ASSUMED_END}`
  } else {
    startAt = `${date}T${start}`
    endAt = end ? `${lastDate}T${end}` : ''
    if (!endAt || endAt <= startAt) {
      endAt = plusOneHour(date, start)
      endUnknown = true
    }
  }

  const place = (e.place ?? '').trim()
  // 「印西市原3-4（ふれあい文化館内）」の断り書きは、場所の欄が括弧の入れ子になるので外す
  const address = (doc.address ?? '').replace(/[（(].*$/, '').trim()
  const location = e.offsite
    ? place
    : facility
      ? `${facility}${place && !facility.includes(place) ? ` ${place}` : ''}${address ? `（${address}）` : ''}`
      : ''

  const short = shortFacility(facility)
  const suffix = short && !rawTitle.includes(short) ? `（${short}）` : ''
  const title = `${clip(rawTitle, TITLE_MAX - suffix.length)}${suffix}`

  const row: OtayoriRow = {
    title: clip(title, TITLE_MAX),
    description: toDescription(e, facility, pdf.url, !start),
    category: 'kodomo',
    start_at: jstLocalToUtcIso(startAt),
    end_at: jstLocalToUtcIso(endAt),
    end_time_unknown: endUnknown,
    location,
    online_flag: false,
    capacity: capacityOf(e.capacity, e.capacity_text),
    fee: feeOf(e.fee, e.fee_text),
    organizer_type: 'member',
    organizer_id: botMemberId,
    organizer_name_text: clip(facility || '印西市の子育て支援施設', TITLE_MAX),
    proxy_registration: true,
    proxy_source_url: pdf.url,
    external_source: OTAYORI_SOURCE,
    external_source_id: '',
    flyer_image_url: null,
    status: 'draft',
  }

  let decision = decideSiteAutoPublish(row, today, autoPublishStopped)
  if (decision.publish) {
    if (!start) decision = { publish: false, reason: '時刻が読めない' }
    else if (!facility) decision = { publish: false, reason: '施設名が分からない' }
    else if (!weekdayMatches({ date, weekday: e.weekday })) decision = { publish: false, reason: '曜日が日付と合わない' }
  }
  row.status = decision.publish ? 'open' : 'draft'
  return { rawTitle, date, timeKnown: !!start, facility: row.organizer_name_text, row, decision }
}

async function countPdfPages(bytes: Uint8Array): Promise<number> {
  const { getDocumentProxy } = await import('unpdf')
  return (await getDocumentProxy(bytes)).numPages
}

async function fetchPdf(fetchFn: typeof fetch, url: string, delayMs: number): Promise<{ ok: true; base64: string } | { ok: false; kind: 'content' | 'api'; reason: string }> {
  let raw: ArrayBuffer
  try {
    raw = await fetchBytes(fetchFn, url, delayMs, PDF_TIMEOUT_MS)
  } catch (e) {
    return { ok: false, kind: 'api', reason: errMessage(e) }
  }
  if (raw.byteLength > MAX_PDF_BYTES) return { ok: false, kind: 'content', reason: `PDF が大きすぎる（${Math.round(raw.byteLength / 1024 / 1024)}MB）` }
  // 混雑時などに PDF でないページが返ることがあるので、次回また試す
  if (!new TextDecoder('latin1').decode(raw.slice(0, 5)).startsWith('%PDF-')) return { ok: false, kind: 'api', reason: 'PDF ではない応答' }
  const base64 = Buffer.from(raw).toString('base64')
  try {
    const pages = await countPdfPages(new Uint8Array(raw.slice(0)))
    if (pages > MAX_PDF_PAGES) return { ok: false, kind: 'content', reason: `${pages} ページ（上限 ${MAX_PDF_PAGES}）` }
  } catch {
    // ページ数が数えられない PDF は、そのまま AI に渡す
  }
  return { ok: true, base64 }
}

export async function syncKosodateOtayori(db: OtayoriDb, opts: OtayoriOptions): Promise<OtayoriResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const log = opts.log ?? (() => {})
  const now = opts.now ?? new Date()
  const today = todayJst(now)
  const dryRun = !!opts.dryRun
  const model = opts.model ?? DEFAULT_SCAN_MODEL
  const limitJpy = opts.budgetJpy ?? DEFAULT_OTAYORI_BUDGET_JPY
  const maxPdfs = opts.maxPdfs ?? DEFAULT_MAX_PDFS_PER_RUN
  const extract = opts.extract ?? extractFromOtayori
  const delayMs = opts.retryDelayMs ?? 2000
  const deadline = Date.now() + (opts.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS)
  const result = emptyOtayoriResult(dryRun, limitJpy)
  if (dryRun) result.preview = []

  // 1. 施設名（案内ページ）と PDF の一覧
  let names = new Map<string, string>()
  try {
    names = parseFacilityNames(await fetchPage(fetchFn, OTAYORI_GUIDE_URL, delayMs))
  } catch (e) {
    result.skipped.push(`施設名の表が読めない（PDF の中の名前を使う）: ${errMessage(e)}`)
  }
  const pdfs = parseOtayoriList(await fetchPage(fetchFn, OTAYORI_LIST_URL, delayMs), names)
  result.fetched.list = pdfs.length
  if (pdfs.length === 0) {
    result.ok = false
    result.errors.push('おたより一覧の PDF が0件（ページの形の変化か取得失敗）')
    return result
  }

  // 2. 読む PDF を決める
  const history = await db.listPdfHistory()
  const queue = selectPdfs(pdfs, today, await db.listExistingSourceIds(), history)
  // 最初の1巡は下書きで止める（事業主が中身を確かめる）。掲載中の PDF を読み切った次の回から公開する
  const firstRound = !history.firstRoundDone
  result.firstRoundDone = history.firstRoundDone || (queue.length === 0 && history.read.length > 0)
  result.fetched.calendar = queue.length
  result.pending = queue.length
  if (queue.length === 0 || maxPdfs <= 0) return result
  const monthBefore = await db.monthCostJpy()
  result.budget.monthBeforeJpy = monthBefore
  if (monthBefore >= limitJpy) {
    result.budget.exhausted = true
    result.skipped.push(`今月の読み取り費用が上限（${limitJpy} 円）に達しているため読み取らずに終了（今月 ${Math.round(monthBefore)} 円）`)
    return result
  }

  const others = await db.listFutureEvents(today)
  const targets = queue.slice(0, maxPdfs)
  let next = 0
  let apiDown = false

  const readOne = async (pdf: OtayoriPdf) => {
    const who = `${pdf.facility || pdf.key}（${pdf.key}）`
    const fail = (kind: 'content' | 'api', reason: string) => {
      result.fetched.detailFailed++
      result.skipped.push(`${who} 読み取り失敗（${reason}）`)
      if (kind === 'content') result.failedPdfs.push(pdf.key)
    }

    const got = await fetchPdf(fetchFn, pdf.url, delayMs)
    if (!got.ok) return fail(got.kind, got.reason)
    if (deadline - Date.now() < MIN_AI_MS) {
      result.skipped.push(`${who} 時間が足りないため次の回へ回す（AI は呼んでいない）`)
      return
    }
    const rr = await extract(opts.apiKey, got.base64, { model, facility: pdf.facility, issue: pdf.issue, timeoutMs: Math.max(1000, deadline - Date.now()) })
    if (rr.usage || !rr.ok) {
      const cost = await db.recordUsage({ model, usage: rr.usage ? toAIUsage(rr.usage) : null, error: rr.ok ? null : rr.reason })
      result.costJpy += cost ?? 0
      if (monthBefore + result.costJpy >= limitJpy) result.budget.exhausted = true
    }
    if (!rr.ok) {
      // 残高不足・混雑などは続けても失敗するので、この回はここで止める
      if (rr.kind === 'api') {
        apiDown = true
        result.errors.push(`${who} ${rr.reason}`)
      } else if (!rr.usage) {
        result.errors.push(`${who} ${rr.reason}`)
      }
      return fail(rr.kind, rr.reason)
    }
    result.fetched.details++
    const doc = rr.data
    const issue = pdf.issue ?? (doc.issue_year > 2000 && doc.issue_month >= 1 && doc.issue_month <= 12 ? { year: doc.issue_year, month: doc.issue_month } : null)
    if (!issue) {
      result.skipped.push(`${who} 何年何月号か分からないため入れない`)
      result.readPdfs.push(pdf.key)
      return
    }
    result.fetched.merged += doc.events.length
    const skippedKinds: Record<ExcludedKind, number> = { regular_play: 0, expert_visit: 0, other: 0 }
    const exclude = (k: ExcludedKind, title: string, month: number, day: number) => {
      skippedKinds[k]++
      result.excluded[k]++
      result.excludedTitles.push(`${EXCLUDED_KIND_LABEL[k]} ${month}/${day} ${title}（${shortFacility(pdf.facility || doc.facility_name || pdf.key)}）`)
    }
    for (const x of doc.excluded ?? []) exclude(excludedKindOf(x.title, '', x.kind) ?? 'other', x.title, x.month, x.day)

    // ここから insert の直前まで await が無い（並行して読んだ PDF と二重に積まないため）
    const picked: Candidate[] = []
    let seq = 0
    // 予定表（時刻なし）と詳細（時刻あり）が別々に返ったら、時刻のある方を残すために先に並べる
    const events = [...doc.events].sort((a, b) => Number(!parseTime(a.start_time)) - Number(!parseTime(b.start_time)))
    for (const e of events) {
      const c = toCandidate(e, doc, pdf, issue, opts.botMemberId, today, !!opts.autoPublishStopped)
      if (!c) {
        result.skipped.push(`${who} 日付が読めない: ${e.title ?? ''}（${e.month}/${e.day}）`)
        continue
      }
      if (ROUTINE_RE.test(c.rawTitle)) {
        result.skipped.push(`${who} 開館・休館の予定: ${c.rawTitle}`)
        continue
      }
      const kind = excludedKindOf(c.rawTitle, pdf.facility || (doc.facility_name ?? ''), e.kind)
      if (kind) {
        exclude(kind, c.rawTitle, e.month, e.day)
        continue
      }
      if (firstRound && c.decision.publish) {
        c.decision = { publish: false, reason: '最初の1巡は下書き' }
        c.row.status = 'draft'
      }
      if (todayJst(new Date(c.row.end_at)) < today) {
        result.skipped.push(`${c.row.title}（${c.date}）は過去`)
        continue
      }
      result.fetched.future++
      const twin = picked.find((p) => p.date === c.date && p.facility === c.facility && sameFacilityDuplicate(
        { title: p.rawTitle, timeKnown: p.timeKnown, startAt: p.row.start_at },
        { title: c.rawTitle, timeKnown: c.timeKnown, startAt: c.row.start_at },
      ))
      const dup = twin ? twin.row : findOtayoriDuplicate(c, doc.address ?? '', others)
      if (dup) {
        result.duplicates.push(`${c.row.title}（${c.date}）= 既存「${dup.title}」`)
        continue
      }
      c.row.external_source_id = `otayori:${pdf.key}:${++seq}`
      picked.push(c)
    }
    const left = (Object.keys(skippedKinds) as ExcludedKind[]).filter((k) => skippedKinds[k] > 0)
    if (left.length > 0) {
      result.skipped.push(`${who} 載せなかった: ${left.map((k) => `${EXCLUDED_KIND_LABEL[k]} ${skippedKinds[k]}件`).join('・')}`)
    }
    // 並行して読んでいる PDF の重複判定に見えるよう、先に一覧へ足す
    for (const c of picked) {
      others.push({ id: '', title: c.row.title, start_at: c.row.start_at, location: c.row.location, organizer_name_text: c.row.organizer_name_text, external_source: OTAYORI_SOURCE })
    }
    if (picked.length > 0) {
      if (dryRun) result.preview!.push(...picked.map((c) => c.row))
      else {
        try {
          await db.insertMany(picked.map((c) => c.row))
        } catch (e) {
          result.errors.push(`insert ${who}: ${errMessage(e)}`)
          result.failedPdfs.push(pdf.key)
          return
        }
      }
      for (const c of picked) result.inserted.push(`${c.date} ${c.row.title} ${autoPublishMark(c.decision)}`)
    }
    result.readPdfs.push(pdf.key)
  }

  await Promise.all(
    Array.from({ length: Math.min(READ_CONCURRENCY, targets.length) }, async () => {
      while (next < targets.length && !apiDown && !result.budget.exhausted && deadline - Date.now() >= MIN_AI_MS) {
        const pdf = targets[next++]
        try {
          await readOne(pdf)
        } catch (e) {
          result.errors.push(`${pdf.key}: ${errMessage(e)}`)
        }
      }
    }),
  )

  result.pending = queue.length - result.readPdfs.length
  result.firstRoundDone = history.firstRoundDone || (result.pending === 0 && (result.readPdfs.length > 0 || history.read.length > 0))
  if (result.readPdfs.length === 0 && result.fetched.detailFailed > 0 && result.errors.length === 0) {
    result.errors.push('今回は PDF を1本も読めなかった（内容は skipped を参照）')
  }
  result.ok = result.errors.length === 0
  log(`PDF ${result.fetched.list} 本中 未読 ${queue.length} 本 → 読了 ${result.readPdfs.length} 本・約 ${Math.round(result.costJpy)} 円・追加 ${result.inserted.length}・重複 ${result.duplicates.length}・残り ${result.pending} 本`)
  return result
}
