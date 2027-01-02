import { describe, expect, it, vi } from 'vitest'
import type { OtayoriDocument, OtayoriEvent, OtayoriExtract } from '../extract'
import { OTAYORI_GUIDE_URL, OTAYORI_LIST_URL, type OtayoriPdf } from '../page'
import {
  OTAYORI_SOURCE,
  capacityOf,
  dateFromIssue,
  feeOf,
  selectPdfs,
  shortFacility,
  stripMobileNumbers,
  syncKosodateOtayori,
  toCandidate,
  type OtayoriDb,
  type OtayoriOtherEvent,
  type OtayoriRow,
} from '../sync'

const FACILITY = 'そうふけ児童館（印西市立ふれあい文化館）'
const ISSUE = { year: 2027, month: 1 }
const PDF: OtayoriPdf = { key: 'kogituneR9.1', url: 'https://www.city.inzai.lg.jp/x/kogituneR9.1.pdf', facility: FACILITY, issue: ISSUE }
const DOC = { facility_name: 'そうふけ児童館', address: '印西市原3-4' }
const NOW = new Date('2027-01-02T06:15:00+09:00')

const ev = (over: Partial<OtayoriEvent> = {}): OtayoriEvent => ({
  title: '★ベビーマッサージ', month: 1, day: 22, end_month: 0, end_day: 0, weekday: '金', start_time: '10:00', end_time: '11:00',
  place: '子育てルーム', offsite: false, target: '1歳未満の子と保護者', capacity: 8, capacity_text: '8組（先着順）', fee: 300,
  fee_text: 'オイル代300円', application_required: 'yes', application: '1/5 9:00〜1/19 12:00', summary: 'オイルを使ったマッサージ。', ...over,
})

const cand = (over: Partial<OtayoriEvent> = {}, pdf: OtayoriPdf = PDF) => toCandidate(ev(over), DOC, pdf, ISSUE, 'bot', '2027-01-02', false)!

describe('日付と行の作り方', () => {
  it('年は号の年月から決める', () => {
    expect(dateFromIssue(ISSUE, 2, 6)).toBe('2027-02-06')
    expect(dateFromIssue({ year: 2026, month: 12 }, 1, 5)).toBe('2027-01-05')
    expect(dateFromIssue(ISSUE, 12, 25)).toBe('2026-12-25')
    expect(dateFromIssue(ISSUE, 2, 30)).toBeNull()
    expect(dateFromIssue(ISSUE, 0, 1)).toBeNull()
  })

  it('そろっていれば公開。施設名・住所・費用・定員を入れる', () => {
    const c = cand()
    expect(c.decision).toEqual({ publish: true })
    expect(c.row).toMatchObject({
      title: 'ベビーマッサージ（そうふけ児童館）', category: 'kodomo', status: 'open', end_time_unknown: false,
      start_at: '2027-01-22T01:00:00.000Z', end_at: '2027-01-22T02:00:00.000Z',
      location: `${FACILITY} 子育てルーム（印西市原3-4）`, capacity: 8, fee: 300,
      organizer_name_text: FACILITY, proxy_registration: true, proxy_source_url: PDF.url, external_source: OTAYORI_SOURCE,
    })
    expect(c.row.description).toContain('申込：必要（1/5 9:00〜1/19 12:00）')
    expect('kosodate' in c.row || 'child_place' in c.row).toBe(false)
  })

  it('開始時刻が無ければ仮置きして下書き', () => {
    const c = cand({ start_time: '', end_time: '' })
    expect(c.row.status).toBe('draft')
    expect(c.decision).toEqual({ publish: false, reason: '時刻が読めない' })
    expect(c.row.description).toContain('仮置き')
  })

  it('終了時刻だけ無ければ「終了時刻は未定」で公開', () => {
    const c = cand({ end_time: '' })
    expect(c.row).toMatchObject({ status: 'open', end_time_unknown: true, end_at: '2027-01-22T02:00:00.000Z' })
  })

  it('曜日が合わない・施設が分からない・停止中は下書き', () => {
    expect(cand({ weekday: '木' }).decision).toMatchObject({ reason: '曜日が日付と合わない' })
    const unknown = toCandidate(ev(), { facility_name: '', address: '' }, { ...PDF, facility: '' }, ISSUE, 'bot', '2027-01-02', false)!
    expect(unknown.row.status).toBe('draft')
    expect(toCandidate(ev(), DOC, PDF, ISSUE, 'bot', '2027-01-02', true)!.row.status).toBe('draft')
  })

  it('数が空でも、文字から1通りに決まれば補う', () => {
    expect(feeOf(-1, 'オイル代300円（現金）')).toBe(300)
    expect(feeOf(-1, '無料')).toBe(0)
    expect(feeOf(-1, '会員200円・非会員500円')).toBeNull()
    expect(capacityOf(0, '先着10名（1人10分程度）')).toBe(10)
    expect(capacityOf(0, '25個分（無くなり次第終了）')).toBeNull()
  })

  it('費用の記載なしは null、無料は 0、携帯番号は載せない', () => {
    expect(cand({ fee: -1, fee_text: '' }).row.fee).toBeNull()
    expect(cand({ fee: 0, capacity: 0, capacity_text: '' }).row).toMatchObject({ fee: 0, capacity: null })
    expect(stripMobileNumbers('連絡は090-1234-5678、館は0476-45-3800')).toBe('連絡は（電話番号は省略）、館は0476-45-3800')
    expect(shortFacility('印西市立小林子育て支援センター')).toBe('小林子育て支援センター')
  })
})

describe('読む PDF の選び方', () => {
  const p = (key: string, month: number): OtayoriPdf => ({ key, url: '', facility: '', issue: { year: 2027, month } })
  const pdfs = [p('old', 0), p('a', 1), p('b', 1), p('c', 2), p('d', 1)]

  it('読んだ印・3回失敗・前の号を除き、新しい号から', () => {
    const got = selectPdfs(pdfs, '2027-01-02', ['otayori:a:1'], { read: ['b'], failed: ['d', 'd', 'd'] })
    expect(got.map((x) => x.key)).toEqual(['c'])
  })

  it('失敗したものは後ろに回す', () => {
    expect(selectPdfs(pdfs, '2027-01-02', [], { read: [], failed: ['a'] }).map((x) => x.key)).toEqual(['c', 'b', 'd', 'a'])
  })
})

// ---------------------------------------------------------------------------
const pdfLink = (key: string) => `<a href="./cmsfiles/${key}.pdf">x</a>`
const LIST = `<strong>おたより1月</strong>${pdfLink('kogituneR9.1')}${pdfLink('mametaR9.1')}`
const GUIDE = `<table><tr><td>${FACILITY}</td><td>${pdfLink('kogituneR9.1')}</td></tr>
<tr><td>いんば児童館（そうふけふれあいの里）</td><td>${pdfLink('mametaR9.1')}</td></tr></table>`

const fakeFetch = (async (url: string | URL | Request) => {
  const u = String(url)
  if (u === OTAYORI_LIST_URL) return new Response(LIST)
  if (u === OTAYORI_GUIDE_URL) return new Response(GUIDE)
  return new Response('%PDF-1.4 test')
}) as typeof fetch

const usage = { input_tokens: 10, output_tokens: 10 } as never
const docOf = (events: OtayoriEvent[]): OtayoriDocument => ({ facility_name: '', address: '', issue_year: 2027, issue_month: 1, events })
const extractOf = (events: OtayoriEvent[]) => vi.fn<OtayoriExtract>(async () => ({ ok: true, data: docOf(events), usage }))

function fakeDb(over: { others?: OtayoriOtherEvent[]; read?: string[]; cost?: number } = {}) {
  const inserted: OtayoriRow[][] = []
  const db: OtayoriDb = {
    listExistingSourceIds: async () => [],
    listPdfHistory: async () => ({ read: over.read ?? [], failed: [] }),
    listFutureEvents: async () => [...(over.others ?? [])],
    monthCostJpy: async () => over.cost ?? 0,
    insertMany: vi.fn(async (rows: OtayoriRow[]) => { inserted.push(rows) }),
    recordUsage: vi.fn(async () => 10),
  }
  return { db, inserted }
}

const base = { apiKey: 'k', botMemberId: 'bot', now: NOW, fetchFn: fakeFetch, retryDelayMs: 0 }
const other = (title: string, location: string, source: string | null = 'inzai-city-calendar', start = '2027-01-22T01:00:00+00:00'): OtayoriOtherEvent =>
  ({ id: 'x', title, start_at: start, location, organizer_name_text: source === OTAYORI_SOURCE ? FACILITY : '印西市', external_source: source })

describe('取り込みの流れ', () => {
  it('上限の本数だけ読み、PDF 1本ぶんをまとめて入れる', async () => {
    const { db, inserted } = fakeDb()
    const extract = extractOf([ev(), ev({ title: '自由来館' }), ev({ day: 1, month: 1, title: '過ぎた会' })])
    const r = await syncKosodateOtayori(db, { ...base, extract, maxPdfs: 1 })
    expect(extract).toHaveBeenCalledTimes(1)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].map((x) => x.external_source_id)).toEqual(['otayori:kogituneR9.1:1'])
    expect(r).toMatchObject({ ok: true, readPdfs: ['kogituneR9.1'], pending: 1, costJpy: 10 })
    expect(r.inserted[0]).toContain('〔公開〕')
  })

  it('催しが1件も無くても読んだ印を残し、次回は読まない', async () => {
    const first = await syncKosodateOtayori(fakeDb().db, { ...base, extract: extractOf([]) })
    expect(first.readPdfs.sort()).toEqual(['kogituneR9.1', 'mametaR9.1'])
    const extract = extractOf([ev()])
    await syncKosodateOtayori(fakeDb({ read: first.readPdfs }).db, { ...base, extract })
    expect(extract).not.toHaveBeenCalled()
  })

  it('本数の上限が 0 なら読まない', async () => {
    const extract = extractOf([ev()])
    const r = await syncKosodateOtayori(fakeDb().db, { ...base, extract, maxPdfs: 0 })
    expect(extract).not.toHaveBeenCalled()
    expect(r).toMatchObject({ ok: true, pending: 2 })
  })

  it('今月の費用が上限なら読まない', async () => {
    const extract = extractOf([ev()])
    const r = await syncKosodateOtayori(fakeDb({ cost: 500 }).db, { ...base, extract })
    expect(extract).not.toHaveBeenCalled()
    expect(r.budget.exhausted).toBe(true)
  })

  it('dry のときは入れず、入れるはずの行を返す', async () => {
    const { db, inserted } = fakeDb()
    const r = await syncKosodateOtayori(db, { ...base, extract: extractOf([ev()]), maxPdfs: 1, dryRun: true })
    expect(inserted).toHaveLength(0)
    expect(r.preview).toHaveLength(1)
  })

  it('予定表と詳細の二重は1件にし、同じ日の別のクラスは分ける', async () => {
    const { db, inserted } = fakeDb()
    const events = [
      ev({ title: 'ベビーマッサージ', day: 22 }),
      ev({ title: 'ベビーマッサージ', day: 22, start_time: '', end_time: '' }),
      ev({ title: 'あんよクラス③', day: 14, weekday: '木', start_time: '', end_time: '' }),
      ev({ title: 'ベビークラス③', day: 14, weekday: '木', start_time: '', end_time: '' }),
    ]
    const r = await syncKosodateOtayori(db, { ...base, extract: extractOf(events), maxPdfs: 1 })
    expect(inserted[0]).toHaveLength(3)
    expect(r.duplicates).toHaveLength(1)
  })

  it('時刻なしの方が先に返っても、時刻のある方を残す', async () => {
    const { db, inserted } = fakeDb()
    const events = [ev({ start_time: '', end_time: '' }), ev()]
    await syncKosodateOtayori(db, { ...base, extract: extractOf(events), maxPdfs: 1 })
    expect(inserted[0]).toHaveLength(1)
    expect(inserted[0][0].status).toBe('open')
  })

  it('住所の断り書きは場所に入れない', () => {
    const c = toCandidate(ev(), { facility_name: '', address: '印西市原3-4（ふれあい文化館内）' }, PDF, ISSUE, 'bot', '2027-01-02', false)!
    expect(c.row.location).toBe(`${FACILITY} 子育てルーム（印西市原3-4）`)
  })

  it('市のカレンダーの同じ施設の同じ催しは飛ばし、別の施設の同じ題は残す', async () => {
    const same = fakeDb({ others: [other('ベビーマッサージ', 'そうふけ児童館')] })
    expect((await syncKosodateOtayori(same.db, { ...base, extract: extractOf([ev()]), maxPdfs: 1 })).duplicates).toHaveLength(1)
    const elsewhere = fakeDb({ others: [other('ベビーマッサージ', '中央公民館 和室')] })
    expect((await syncKosodateOtayori(elsewhere.db, { ...base, extract: extractOf([ev()]), maxPdfs: 1 })).inserted).toHaveLength(1)
  })

  it('題が違っても、同じ開始時刻・同じ会場の他の経路の催しは飛ばす', async () => {
    const { db } = fakeDb({ others: [other('赤ちゃんのためのふれあい講座', FACILITY, 'instagram-account')] })
    const r = await syncKosodateOtayori(db, { ...base, extract: extractOf([ev()]), maxPdfs: 1 })
    expect(r.duplicates).toHaveLength(1)
  })

  it('前の号で入れた同じ催しは飛ばし、別の施設の「誕生会」は両方入れる', async () => {
    const prior = fakeDb({ others: [other('ベビーマッサージ（そうふけ児童館）', FACILITY, OTAYORI_SOURCE)] })
    expect((await syncKosodateOtayori(prior.db, { ...base, extract: extractOf([ev()]), maxPdfs: 1 })).duplicates).toHaveLength(1)
    const both = fakeDb()
    const r = await syncKosodateOtayori(both.db, { ...base, extract: extractOf([ev({ title: '誕生会', place: '' })]) })
    expect(r.inserted).toHaveLength(2)
    expect(r.duplicates).toHaveLength(0)
  })

  it('API の失敗は回数に数えず、この回は止める。PDF の問題は数える', async () => {
    const api = vi.fn<OtayoriExtract>(async () => ({ ok: false, kind: 'api', reason: '529', usage: null }))
    const r1 = await syncKosodateOtayori(fakeDb().db, { ...base, extract: api, maxPdfs: 2 })
    expect(r1).toMatchObject({ ok: false, failedPdfs: [], readPdfs: [] })
    const content = vi.fn<OtayoriExtract>(async () => ({ ok: false, kind: 'content', reason: 'parse', usage }))
    const r2 = await syncKosodateOtayori(fakeDb().db, { ...base, extract: content, maxPdfs: 1 })
    expect(r2.failedPdfs).toEqual(['kogituneR9.1'])
  })

  it('入れるのに失敗した PDF は読んだ印を付けない', async () => {
    const { db } = fakeDb()
    db.insertMany = async () => { throw new Error('boom') }
    const r = await syncKosodateOtayori(db, { ...base, extract: extractOf([ev()]), maxPdfs: 1 })
    expect(r).toMatchObject({ ok: false, readPdfs: [], failedPdfs: ['kogituneR9.1'], inserted: [] })
  })

  it('一覧が0件なら失敗にする', async () => {
    const empty = (async () => new Response('<p>工事中</p>')) as typeof fetch
    const r = await syncKosodateOtayori(fakeDb().db, { ...base, fetchFn: empty, extract: extractOf([]) })
    expect(r.ok).toBe(false)
  })
})
