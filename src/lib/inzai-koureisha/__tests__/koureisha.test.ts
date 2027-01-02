import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseDeadline, parseScheduleHtml, parseWhen, toCandidate } from '../events'
import { syncInzaiKoureisha } from '../sync'
import type { SiteEventRow, SiteExistingRow, SiteSyncDb } from '@/lib/event-sync/site-sync'
import type { OtherEventRow } from '@/lib/inzai-bunka/sync'

const HTML = readFileSync(fileURLToPath(new URL('./fixtures/schedule-2027-01-02.html', import.meta.url)), 'utf-8')
const BOT = '00000000-0000-0000-0000-000000000bot'
const TODAY = '2027-01-02'

describe('parseScheduleHtml（2027-01-02 の実ページ）', () => {
  const page = parseScheduleHtml(HTML)
  it('表の行を読み、スマホ用の同じ表は重ねない', () => {
    expect(page.rows).toHaveLength(59) // 受付中10＋過去の講習49
    expect(page.rows.filter((r) => r.status === '受付中')).toHaveLength(10)
    expect(page.rows[0]).toEqual({
      name: 'バランスボール', whenLines: ['2/2・9・16', '各火曜日 全3回', '13:30～14:30'], capacityText: '10人', acceptText: '～1/8(金)', status: '受付中',
    })
    expect(page.target).toBe('市内在住の60歳以上で全回参加できる人')
    expect(page.lottery).toBe(true)
  })
})

describe('parseWhen', () => {
  it('全◯回は全日程を読む', () => {
    expect(parseWhen(['2/15・22・3/1', '各月曜日 全3回', '13:00～16:00'], TODAY)).toMatchObject({
      dates: ['2027-02-15', '2027-02-22', '2027-03-01'], times: [{ start: '13:00', end: '16:00' }],
    })
  })
  it('全角の時刻・雨天の日・場所', () => {
    expect(parseWhen(['3/16(火)', '9:30～15:00', '※ 雨天時は3/18(木)', '（場所：本埜公民館）'], TODAY)).toEqual({
      dates: ['2027-03-16'], times: [{ start: '09:30', end: '15:00' }], place: '本埜公民館', notes: ['雨天時は3/18(木)'],
    })
    expect(parseWhen(['2/19(金)', '13：00～16：00'], TODAY)).toMatchObject({ dates: ['2027-02-19'] })
  })
  it('曜日と日付が合わない・回数が合わない・曜日が無いものは読まない', () => {
    expect(parseWhen(['2/19(土)', '13:00～16:00'], TODAY)).toHaveProperty('reason')
    expect(parseWhen(['2/2・9・17', '各火曜日 全3回', '13:30～14:30'], TODAY)).toHaveProperty('reason')
    expect(parseWhen(['2/2・9', '各火曜日 全3回', '13:30～14:30'], TODAY)).toHaveProperty('reason')
    expect(parseWhen(['2/19', '13:00～16:00'], TODAY)).toHaveProperty('reason')
    expect(parseWhen(['2/19(金)'], TODAY)).toHaveProperty('reason')
  })
  it('締切は受付期間の後ろの日付', () => {
    expect(parseDeadline('～1/8(金)', TODAY)).toBe('2027-01-08')
    expect(parseDeadline('3/2(月)～3/9(月)', '2026-03-01')).toBe('2026-03-09')
    expect(parseDeadline('～1/8(土)', TODAY)).toBeNull()
  })
})

describe('toCandidate', () => {
  const page = parseScheduleHtml(HTML)
  it('締切を過ぎたものは入れず理由を残す。終了・過ぎた日は黙って外す', () => {
    expect(toCandidate(page.rows[0], page, '2027-01-09').reason).toContain('締切を過ぎた')
    expect(toCandidate(page.rows[0], page, '2027-01-08').candidate).not.toBeNull()
    expect(toCandidate({ ...page.rows[0], status: '終了' }, page, TODAY)).toEqual({ candidate: null, reason: null })
    expect(toCandidate(page.rows[0], page, '2027-02-03').candidate).toBeNull()
  })
  it('説明文に全日程・対象・申し込み・締切を書き、携帯番号は載せない', () => {
    const { candidate } = toCandidate({ ...page.rows[0], whenLines: [...page.rows[0].whenLines, '※ 連絡 090-1234-5678'] }, page, TODAY)
    expect(candidate!.description).toContain('■日程：2/2（火）、2/9（火）、2/16（火）（全3回）')
    expect(candidate!.description).toContain('■対象：市内在住の60歳以上で全回参加できる人')
    expect(candidate!.description).toContain('■受付期間：～1/8(金)')
    expect(candidate!.description).toContain('0476-33-7585')
    expect(candidate!.description).not.toContain('090-1234-5678')
  })
})

describe('syncInzaiKoureisha', () => {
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
  const fetchFn = (async () => new Response(HTML, { status: 200 })) as unknown as typeof fetch
  const now = new Date('2027-01-02T09:00:00+09:00')

  it('受付中の10講習を初回の日で公開する', async () => {
    const { db, inserted } = fakeDb()
    const r = await syncInzaiKoureisha(db, { botMemberId: BOT, now, fetchFn })
    expect(r.ok).toBe(true)
    expect(inserted).toHaveLength(10)
    expect(inserted.every((x) => x.status === 'open' && x.category === 'fukushi' && x.external_source === 'inzai-koureisha' && x.fee === null)).toBe(true)
    expect(inserted[0]).toMatchObject({
      title: 'バランスボール（高齢者就労支援センター）',
      external_source_id: 'course:2027-02-02:バランスボール',
      start_at: '2027-02-02T04:30:00.000Z',
      end_at: '2027-02-02T05:30:00.000Z',
      end_time_unknown: false,
      capacity: 10,
    })
    expect(inserted.find((x) => x.title.startsWith('植木剪定'))?.location).toBe('本埜公民館')
  })

  it('下書きはサイトの変更を反映して公開に上げる。見送りは触らない', async () => {
    const existing: SiteExistingRow[] = [
      { id: 'e1', external_source_id: 'course:2027-02-02:バランスボール', status: 'draft', title: '古い題名', description: '', start_at: '2027-02-02T04:30:00Z', end_at: '2027-02-02T05:30:00Z', location: '', capacity: 10, end_time_unknown: false },
      { id: 'e2', external_source_id: 'course:2027-02-19:刈払機操作', status: 'cancelled', title: '古い題名', description: '', start_at: '', end_at: '', location: '', capacity: 5, end_time_unknown: false },
    ]
    const { db, inserted, updated } = fakeDb(existing)
    const r = await syncInzaiKoureisha(db, { botMemberId: BOT, now, fetchFn })
    expect(inserted).toHaveLength(8)
    expect(updated).toHaveLength(1)
    expect(updated[0]).toMatchObject({ id: 'e1', patch: { status: 'open', title: 'バランスボール（高齢者就労支援センター）' } })
    expect(r.unchanged).toBe(1)
  })

  it('同じ日にセンターの似た題名の既存があれば入れない（センター以外は重複にしない）', async () => {
    const others: OtherEventRow[] = [
      { id: 'x1', title: 'バランスボール講習', start_at: '2027-02-02T04:30:00Z', location: '高齢者就労支援センター', organizer_name_text: null },
      { id: 'x2', title: '刈払機操作', start_at: '2027-02-19T04:00:00Z', location: '中央公民館', organizer_name_text: null },
    ]
    const { db, inserted } = fakeDb([], others)
    const r = await syncInzaiKoureisha(db, { botMemberId: BOT, now, fetchFn })
    expect(r.duplicates).toHaveLength(1)
    expect(inserted).toHaveLength(9)
  })

  it('表が読めなければ失敗にする', async () => {
    const { db } = fakeDb()
    const empty = (async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch
    await expect(syncInzaiKoureisha(db, { botMemberId: BOT, now, fetchFn: empty })).rejects.toThrow('1行も読めません')
  })
})
