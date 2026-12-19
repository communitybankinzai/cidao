import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { cleanTitle, excludeReason, parseCalendarHtml, parseDateText, toCandidates } from '../events'
import { syncBighop, type BighopExistingRow, type BighopSyncDb } from '../sync'
import type { EventRow, OtherEventRow } from '@/lib/inzai-bunka/sync'

const fx = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf-8')
const BOT = '00000000-0000-0000-0000-000000000bot'
const HTML = fx('calendar-2026-12-06.html')

describe('parseCalendarHtml（2026-12-06 のカレンダーの抜粋）', () => {
  const entries = parseCalendarHtml(HTML)
  const byId = new Map(entries.map((e) => [e.id, e]))
  it('記事ごとに題名・日時・場所・年つきの期間を読む', () => {
    expect(entries).toHaveLength(9)
    expect(byId.get('297')).toMatchObject({
      catId: '1',
      title: '日光さる軍団 伝統芸能 猿まわし',
      dateText: '12/6(日)、12(土)、26(土)、27(日) 11:00～18:00',
      place: '公園広場',
      from: '2026-12-06',
      to: '2026-12-27',
    })
    // 掲載期間が翌年1月まで続く記事
    expect(byId.get('137')).toMatchObject({ from: '2026-12-26', to: '2027-01-31' })
  })
  it('キッチンカーとお知らせは除く', () => {
    expect(excludeReason(byId.get('295')!)).toBe('キッチンカー')
    expect(excludeReason(byId.get('7')!)).toBeNull()
    expect(excludeReason({ ...byId.get('297')!, catId: '2' })).toBe('お知らせ')
  })
})

describe('parseDateText', () => {
  it('飛び飛びの日は1日ずつ', () => {
    expect(parseDateText('12/6(日)、12(土)、26(土)、27(日) 11:00～18:00', '2026-12-06')).toEqual({
      kind: 'days', dates: ['2026-12-06', '2026-12-12', '2026-12-26', '2026-12-27'], start: '11:00', end: '18:00',
    })
    expect(parseDateText('12/24(木) 26(土) 29(火) 11:00～17:00', '2026-12-24')?.dates).toEqual(['2026-12-24', '2026-12-26', '2026-12-29'])
  })
  it('続きの期間は1件（最終日の時刻の注記は無視）', () => {
    expect(parseDateText('12/5(土)～12/13(日) 10:00～19:00 (最終日は17時まで)', '2026-12-05')).toEqual({
      kind: 'range', dates: ['2026-12-05', '2026-12-13'], start: '10:00', end: '19:00',
    })
  })
  it('年をまたぐ：12月に始まる記事の1月は翌年', () => {
    expect(parseDateText('12/26(土)、1/23(土) 11:00～14:00', '2026-12-26')?.dates).toEqual(['2026-12-26', '2027-01-23'])
  })
  it('年の書いてある古い形も読む', () => {
    expect(parseDateText('2024年6月8日(土)、9日(日) 10:00～17:00', '2024-06-08')?.dates).toEqual(['2024-06-08', '2024-06-09'])
  })
  it('「毎週土日」や時刻の無いものは読まない', () => {
    expect(parseDateText('毎週土日 11:00～20:00', '2026-12-05')).toBeNull()
    expect(parseDateText('12/6(日)', '2026-12-06')).toBeNull()
  })
})

describe('toCandidates', () => {
  const entries = new Map(parseCalendarHtml(HTML).map((e) => [e.id, e]))
  it('飾りを落とした題名・会場・出典で候補にする', () => {
    const { candidates } = toCandidates(entries.get('48')!)
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      sourceId: 'bighop:48:2026-12-26',
      title: 'フードドライブ',
      startAt: '2026-12-26T11:00',
      endAt: '2026-12-26T14:00',
      venue: 'BIG HOP ガーデンモール印西 公園広場',
      url: 'https://www.bighop.jp/event/item_eventnews.jsp?id=48',
    })
    expect(candidates[0].description).toContain('■開催日時：12/26(土) 11:00～14:00')
  })
  it('日付が掲載の期間から外れていたら入れない（年の読み違いの歯止め）', () => {
    const e = { ...entries.get('290')!, dateText: '1/13(水) 10:00～16:15' }
    const r = toCandidates(e)
    expect(r.candidates).toHaveLength(0)
    expect(r.reason).toContain('合わない')
  })
  it('cleanTitle', () => {
    expect(cleanTitle('★毎月第4土曜日★観覧車サービスデー')).toBe('観覧車サービスデー')
    expect(cleanTitle('おもちゃ大集合！')).toBe('おもちゃ大集合！')
  })
})

describe('syncBighop', () => {
  function fakeDb(existing: BighopExistingRow[] = [], others: OtherEventRow[] = []) {
    const inserted: EventRow[] = []
    const updated: { id: string; patch: Partial<EventRow> }[] = []
    const db: BighopSyncDb = {
      listExisting: async () => existing,
      listOtherFutureEvents: async () => others,
      insert: async (r) => void inserted.push(r),
      update: async (id, patch) => void updated.push({ id, patch }),
    }
    return { db, inserted, updated }
  }
  const fetchFn = (async () => new Response(HTML, { status: 200 })) as unknown as typeof fetch
  const now = new Date('2026-12-06T09:00:00+09:00')

  it('今日以降の催しを公開で入れ（2026-12-19 自動公開）、キッチンカー・終わった記事・済んだ日は入れない', async () => {
    const { db, inserted } = fakeDb()
    const r = await syncBighop(db, { botMemberId: BOT, now, fetchFn })
    expect(r.ok).toBe(true)
    expect(inserted.every((x) => x.status === 'open' && x.external_source === 'bighop')).toBe(true)
    expect(inserted.map((x) => x.external_source_id).sort()).toEqual([
      'bighop:137:2026-12-26',
      'bighop:286', // 東北物産展 12/5〜12/13（初日は過ぎたが最終日が先）
      'bighop:290:2026-12-13',
      'bighop:297:2026-12-06',
      'bighop:297:2026-12-12',
      'bighop:297:2026-12-26',
      'bighop:297:2026-12-27',
      'bighop:48:2026-12-26',
    ])
    expect(r.skipped.some((s) => s.startsWith('キッチンカー'))).toBe(true)
    expect(inserted.find((x) => x.external_source_id === 'bighop:286')).toMatchObject({
      start_at: '2026-12-05T01:00:00.000Z',
      end_at: '2026-12-13T10:00:00.000Z',
    })
  })

  it('同じ日に BIG HOP で似た題名の既存があれば入れない。公開済みは触らない', async () => {
    const others: OtherEventRow[] = [
      { id: 'x1', title: '献血のお知らせ（BIG HOP）', start_at: '2026-12-13T01:00:00Z', location: 'BIG HOP C駐車場', organizer_name_text: null },
    ]
    const existing: BighopExistingRow[] = [
      { id: 'e1', external_source_id: 'bighop:48:2026-12-26', status: 'open', title: '別名', description: '', start_at: '2026-12-26T02:00:00Z', end_at: '2026-12-26T05:00:00Z', location: '' },
    ]
    const { db, inserted, updated } = fakeDb(existing, others)
    const r = await syncBighop(db, { botMemberId: BOT, now, fetchFn })
    expect(r.duplicates).toHaveLength(1)
    expect(inserted.some((x) => x.external_source_id === 'bighop:290:2026-12-13')).toBe(false)
    expect(updated).toHaveLength(0)
  })

  it('記事が1件も読めなければ失敗にする（ページの作りが変わったしるし）', async () => {
    const { db } = fakeDb()
    const empty = (async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch
    await expect(syncBighop(db, { botMemberId: BOT, now, fetchFn: empty })).rejects.toThrow('1件も読めません')
  })
})
