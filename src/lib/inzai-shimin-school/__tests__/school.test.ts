import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseDetailHtml, parseListHtml, parseSessions, toCandidate } from '../school'
import { syncInzaiShiminSchool, type SchoolExistingRow, type SchoolSyncDb } from '../sync'
import type { EventRow, OtherEventRow } from '@/lib/inzai-bunka/sync'

const fx = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf-8')
const BOT = '00000000-0000-0000-0000-000000000bot'

describe('parseListHtml（2026-12-04 の一覧）', () => {
  const items = parseListHtml(fx('list-2026-12-04.html'))
  it('7日程を講座番号・開催日つきで読む', () => {
    expect(items).toHaveLength(7)
    expect(items.map((i) => i.date).sort()).toEqual([
      '2026-12-05', '2026-12-12', '2027-01-17', '2027-01-24', '2027-02-14', '2027-02-28', '2027-03-07',
    ])
    expect(items[0]).toMatchObject({ no: '2472', date: '2026-12-05', facility: '印西市市民活動支援センター', acceptance: '予約受付中' })
    expect(items[0].title).toContain('コミュニティビジネス講座')
  })
})

describe('parseDetailHtml', () => {
  it('全2回の日時・受講料・定員・会場', () => {
    const d = parseDetailHtml(fx('detail-2472.html'))
    expect(d.sessions).toEqual([
      { n: 1, month: 12, day: 5, start: '13:30', end: '15:30' },
      { n: 2, month: 12, day: 12, start: '13:30', end: '15:30' },
    ])
    expect(d.feeText).toBe('0円')
    expect(d.capacity).toBe(15)
    expect(d.intro).toContain('開催場所■')
  })
  it('全3回（3月 7日の空白入り）', () => {
    const d = parseDetailHtml(fx('detail-2476.html'))
    expect(d.sessions.map((s) => `${s.n}:${s.month}/${s.day}`)).toEqual(['1:2/14', '2:2/28', '3:3/7'])
  })
  it('全角の波ダッシュ・半角の区切りも読む', () => {
    expect(parseSessions('第2回 1月24日（日）13:30～16:00')).toEqual([{ n: 2, month: 1, day: 24, start: '13:30', end: '16:00' }])
  })
})

describe('toCandidate', () => {
  const items = parseListHtml(fx('list-2026-12-04.html'))
  it('開催日に合う回の時刻と「第N回」を付ける', () => {
    const it2 = items.find((i) => i.date === '2026-12-12')!
    const c = toCandidate(it2, parseDetailHtml(fx('detail-2472.html')))!
    expect(c.title).toMatch(/コミュニティビジネス講座ー?（第2回）$/)
    expect(c.startAt).toBe('2026-12-12T13:30')
    expect(c.endAt).toBe('2026-12-12T15:30')
    expect(c.fee).toBe(0)
    expect(c.venue).toContain('印西市市民活動支援センター')
    expect(c.venue).toContain('コスモスパレット')
    expect(c.description).toContain(`detail.html?no=${it2.no}`)
    expect(c.sourceId).toBe(`course:${it2.no}`)
  })
  it('詳細に開催日の行が無ければ null', () => {
    const it1 = items.find((i) => i.date === '2027-01-17')!
    expect(toCandidate(it1, parseDetailHtml(fx('detail-2472.html')))).toBeNull()
  })
})

describe('syncInzaiShiminSchool', () => {
  const pages: Record<string, string> = {
    'building/index.html?cat=': fx('list-2026-12-04.html'),
  }
  const detailByDate: Record<string, string> = {
    '2026-12': 'detail-2472.html', '2027-01': 'detail-2461.html', '2027-02': 'detail-2476.html', '2027-03': 'detail-2476.html',
  }
  const items = parseListHtml(fx('list-2026-12-04.html'))
  for (const it of items) pages[`course/detail.html?no=${it.no}`] = fx(detailByDate[it.date.slice(0, 7)])
  // 3/7 の回は実際の講座ページどおり「開催日時」欄が空（同じ題名の回から日時を借りる）
  const mar = items.find((i) => i.date === '2027-03-07')!
  pages[`course/detail.html?no=${mar.no}`] = fx('detail-2477-empty-schedule.html')
  const fetchFn = (async (url: string) => {
    const key = Object.keys(pages).find((k) => String(url).endsWith(k))
    return key ? new Response(pages[key], { status: 200 }) : new Response('nf', { status: 404 })
  }) as unknown as typeof fetch

  const makeDb = (existing: SchoolExistingRow[] = [], others: OtherEventRow[] = []) => {
    const inserted: EventRow[] = []
    const updated: { id: string; patch: Partial<EventRow> }[] = []
    const db: SchoolSyncDb = {
      listExisting: async () => existing,
      listOtherFutureEvents: async () => others,
      insert: async (r) => { inserted.push(r) },
      update: async (id, patch) => { updated.push({ id, patch }) },
    }
    return { db, inserted, updated }
  }

  it('今日以降の7日程を公開で入れる（2026-12-19 自動公開）', async () => {
    const { db, inserted } = makeDb()
    const r = await syncInzaiShiminSchool(db, { botMemberId: BOT, fetchFn, now: new Date('2026-12-04T00:00:00+09:00') })
    expect(r.ok).toBe(true)
    expect(inserted).toHaveLength(7)
    expect(inserted.every((x) => x.status === 'open' && x.external_source === 'inzai-shimin-school')).toBe(true)
    expect(inserted.find((x) => x.start_at.startsWith('2027-03-07'))?.title).toContain('（第3回）')
  })

  it('公開済みは触らない・下書きは更新・手動登録の重複は入れない', async () => {
    const it1 = items.find((i) => i.date === '2026-12-05')!
    const it2 = items.find((i) => i.date === '2026-12-12')!
    const existing: SchoolExistingRow[] = [
      { id: 'a', external_source_id: `course:${it1.no}`, status: 'open', title: 'x', description: '', start_at: '2026-12-05T04:30:00Z', end_at: '2026-12-05T06:30:00Z', location: '', fee: 0, capacity: 15 },
      { id: 'b', external_source_id: `course:${it2.no}`, status: 'draft', title: '古い題名', description: '', start_at: '2026-12-12T04:30:00Z', end_at: '2026-12-12T06:30:00Z', location: '', fee: 0, capacity: 15 },
    ]
    const others: OtherEventRow[] = [
      { id: 'm', title: 'いつでも始められる！スタートアップ講座', start_at: '2027-01-17T04:30:00Z', location: '印西市市民活動支援センター', organizer_name_text: null },
    ]
    const { db, inserted, updated } = makeDb(existing, others)
    const r = await syncInzaiShiminSchool(db, { botMemberId: BOT, fetchFn, now: new Date('2026-12-04T00:00:00+09:00') })
    expect(r.unchanged).toBe(1)
    expect(updated.map((u) => u.id)).toEqual(['b'])
    expect(r.duplicates).toHaveLength(1)
    expect(inserted).toHaveLength(4)
  })
})
