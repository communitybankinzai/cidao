import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  articleLines,
  cleanArticleTitle,
  parseArticleDates,
  parseArticleTime,
  parseEventListHtml,
  parseOhanashiHtml,
  parseOhanashiSchedule,
  postExcludeReason,
  toArticleCandidates,
  toOhanashiCandidates,
} from '../events'
import { syncInzaiLibrary } from '../sync'
import type { SiteEventRow, SiteExistingRow, SiteSyncDb } from '@/lib/event-sync/site-sync'
import type { OtherEventRow } from '@/lib/inzai-bunka/sync'

const fx = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf-8')
const BOT = '00000000-0000-0000-0000-000000000bot'
const OHANASHI = fx('ohanashi-2027-01-02.html')
const LIST = fx('event-list-2027-01-02.html')
const XMAS = fx('post-8850.html')
const EXHIBIT = fx('post-8916.html')

describe('おはなし会の日程（2027-01-02 の実ページ）', () => {
  const blocks = parseOhanashiHtml(OHANASHI)
  it('6館分の箇条書きを月つきで読む', () => {
    expect(blocks.map((b) => [b.month, b.library?.short])).toEqual([
      [1, '大森'], [1, '小林'], [1, 'そうふけ'], [1, '小倉台'], [1, '印旛'], [1, '本埜'],
    ])
    expect(blocks[1]).toMatchObject({ room: '小林公民館 遊戯室', schedule: '23にち（どようび）ごご2じから' })
  })
  it('日と時刻を読む・お休みは入れない', () => {
    expect(parseOhanashiSchedule('10にち，24にち （にちようび） ごご2じから')).toEqual({
      days: [{ day: 10, weekday: 0 }, { day: 24, weekday: 0 }], time: '14:00',
    })
    expect(parseOhanashiSchedule('16日（土） ごぜん10じ30ふんから')).toEqual({ days: [{ day: 16, weekday: 6 }], time: '10:30' })
    expect(parseOhanashiSchedule('きゅうかんのためれいわ９ねん８がつまでおやすみします')).toEqual({ reason: 'お休み' })
    expect(parseOhanashiSchedule('10にち ごご2じから')).toHaveProperty('reason')
  })
  it('年は曜日で決める。曜日が合わなければ入れない', () => {
    expect(toOhanashiCandidates(blocks[0], '2026-12-28').candidates.map((c) => c.date)).toEqual(['2027-01-10', '2027-01-24'])
    const bad = toOhanashiCandidates({ ...blocks[0], schedule: '11にち（にちようび）ごご2じから' }, '2027-01-02')
    expect(bad.candidates).toHaveLength(0)
    expect(bad.reasons[0]).toContain('合わない')
  })
})

describe('催しものの記事', () => {
  const posts = parseEventListHtml(LIST)
  it('一覧を読み、おはなし会の日程・古い記事は除く', () => {
    expect(posts.map((p) => p.id)).toEqual(['8950', '8916', '8850', '3318'])
    expect(posts[2]).toMatchObject({ postedOn: '2026-11-25', term: '本埜', title: '図書館クリスマス会の開催について' })
    expect(postExcludeReason(posts[0], '2027-01-02')).toContain('日程のページ')
    expect(postExcludeReason(posts[3], '2027-01-02')).toBe('古い記事')
    expect(postExcludeReason(posts[2], '2027-01-02')).toBeNull()
  })
  it('クリスマス会は館ごとに日時・場所を読む（年は曜日から）', () => {
    const { candidates, reasons } = toArticleCandidates(posts[2], articleLines(XMAS))
    expect(reasons).toEqual([])
    expect(candidates.map((c) => [c.title, c.startAt, c.endAt, c.venue])).toEqual([
      ['図書館クリスマス会（小林図書館）', '2026-12-06T10:30', null, '小林コミュニティプラザ2階ホール（印西市小林北5-1-6）'],
      ['図書館クリスマス会（大森図書館）', '2026-12-12T11:00', null, '文化ホール2階多目的室（印西市大森2535）'],
      ['図書館クリスマス会（本埜図書館）', '2026-12-19T10:30', null, '本埜図書館（印西市滝野3-4）'],
    ])
    expect(candidates[0]).toMatchObject({ category: 'kodomo', capacity: 50, sourceId: 'post:8850:小林:2026-12-06' })
    expect(candidates[0].description).toContain('■対象：小学校低学年くらい')
  })
  it('日時の欄が無い記事（展示のお知らせ）は入れない', () => {
    const r = toArticleCandidates(posts[1], articleLines(EXHIBIT))
    expect(r.candidates).toHaveLength(0)
    expect(r.reasons[0]).toContain('日時の欄が無い')
  })
  it('日付・時刻の読み方', () => {
    expect(parseArticleDates('1月9日(土)、10日(日)', '2026-12-20')).toEqual({ dates: ['2027-01-09'] })
    expect(parseArticleDates('1月9日(土)、1月10日(日)', '2026-12-20')).toEqual({ dates: ['2027-01-09', '2027-01-10'] })
    expect(parseArticleDates('令和9年1月9日', '2026-12-20')).toEqual({ dates: ['2027-01-09'] })
    expect(parseArticleDates('12月10日(木)～1月13日(水)', '2026-12-01')).toEqual({ reason: '期間の催し' })
    expect(parseArticleDates('1月9日', '2026-12-20')).toHaveProperty('reason')
    expect(parseArticleDates('1月9日(月)', '2026-12-20')).toEqual({ reason: '曜日と日付が合わない' })
    expect(parseArticleTime('10時30分~(開場10時20分)')).toEqual({ start: '10:30', end: null })
    expect(parseArticleTime('14:00~15:30')).toEqual({ start: '14:00', end: '15:30' })
    expect(parseArticleTime('午後2時から3時30分')).toEqual({ start: '14:00', end: '15:30' })
    expect(parseArticleTime('未定')).toBeNull()
  })
  it('cleanArticleTitle', () => {
    expect(cleanArticleTitle('図書館クリスマス会の開催について')).toBe('図書館クリスマス会')
    expect(cleanArticleTitle('講演会を開催します！')).toBe('講演会')
  })
})

describe('syncInzaiLibrary', () => {
  function fakeDb(existing: SiteExistingRow[] = [], others: OtherEventRow[] = []) {
    const inserted: SiteEventRow[] = []
    const updated: { id: string; patch: Partial<SiteEventRow> }[] = []
    const db: SiteSyncDb = {
      listExisting: async () => existing,
      listOtherFutureEvents: async () => others,
      insert: async (r) => void inserted.push(r),
      update: async (id, patch) => void updated.push({ id, patch }),
    }
    return { db, inserted, updated }
  }
  const pages: Record<string, string> = { other_event: OHANASHI, 'category/event': LIST, '/8850/': XMAS, '/8916/': EXHIBIT }
  const fetchFn = (async (url: string) => {
    const key = Object.keys(pages).find((k) => url.includes(k))
    return key ? new Response(pages[key], { status: 200 }) : new Response('', { status: 404 })
  }) as unknown as typeof fetch
  const now = new Date('2027-01-02T09:00:00+09:00')

  it('今日以降のおはなし会を館ごと・日付ごとに公開で入れる（過ぎたクリスマス会は入れない）', async () => {
    const { db, inserted } = fakeDb()
    const r = await syncInzaiLibrary(db, { botMemberId: BOT, now, fetchFn })
    expect(r.errors).toEqual([])
    expect(r.ok).toBe(true)
    expect(inserted.map((x) => x.external_source_id).sort()).toEqual([
      'ohanashi:そうふけ:2027-01-09', 'ohanashi:そうふけ:2027-01-16', 'ohanashi:そうふけ:2027-01-23', 'ohanashi:そうふけ:2027-01-30',
      'ohanashi:大森:2027-01-10', 'ohanashi:大森:2027-01-24', 'ohanashi:小林:2027-01-23', 'ohanashi:本埜:2027-01-16',
    ])
    expect(inserted.find((x) => x.external_source_id === 'ohanashi:大森:2027-01-10')).toMatchObject({
      title: 'おはなし会（大森図書館）',
      status: 'open',
      category: 'kodomo',
      external_source: 'inzai-library',
      organizer_id: BOT,
      proxy_registration: true,
      fee: null,
      start_at: '2027-01-10T05:00:00.000Z',
      end_at: '2027-01-10T06:00:00.000Z',
      end_time_unknown: true,
      location: '大森図書館 おはなし室（印西市大森2535）',
    })
  })

  it('同じ日・同じ館の手動登録があれば入れない。別の館のおはなし会は重複にしない。公開済みは触らない', async () => {
    const others: OtherEventRow[] = [
      { id: 'x1', title: 'おはなし会', start_at: '2027-01-23T06:00:00Z', location: 'そうふけ図書館', organizer_name_text: null },
    ]
    const existing: SiteExistingRow[] = [
      { id: 'e1', external_source_id: 'ohanashi:大森:2027-01-10', status: 'open', title: '別名', description: '', start_at: '', end_at: '', location: '', capacity: null, end_time_unknown: true },
    ]
    const { db, inserted, updated } = fakeDb(existing, others)
    const r = await syncInzaiLibrary(db, { botMemberId: BOT, now, fetchFn })
    expect(r.duplicates).toHaveLength(1)
    const ids = inserted.map((x) => x.external_source_id)
    expect(ids).not.toContain('ohanashi:そうふけ:2027-01-23')
    expect(ids).toContain('ohanashi:小林:2027-01-23')
    expect(updated).toHaveLength(0)
  })

  it('自動公開を止めているときは下書き。dry は書かない', async () => {
    const stopped = fakeDb()
    await syncInzaiLibrary(stopped.db, { botMemberId: BOT, now, fetchFn, autoPublishStopped: true })
    expect(stopped.inserted.every((x) => x.status === 'draft')).toBe(true)
    const dry = fakeDb()
    const r = await syncInzaiLibrary(dry.db, { botMemberId: BOT, now, fetchFn, dryRun: true })
    expect(dry.inserted).toHaveLength(0)
    expect(r.inserted).toHaveLength(8)
  })

  it('片方のページが読めなくても、読めた方は取り込み、失敗として残す', async () => {
    const broken = (async (url: string) =>
      url.includes('category/event') ? new Response('<html></html>', { status: 200 }) : fetchFn(url)) as unknown as typeof fetch
    const { db, inserted } = fakeDb()
    const r = await syncInzaiLibrary(db, { botMemberId: BOT, now, fetchFn: broken })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toContain('催しもの')
    expect(inserted).toHaveLength(8)
  })
})
