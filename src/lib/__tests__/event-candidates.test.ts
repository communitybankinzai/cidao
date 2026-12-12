import { describe, expect, it } from 'vitest'
import {
  AI_COLLECT_SOURCE,
  candidateExternalId,
  candidateToRow,
  processCandidates,
  validateCandidate,
  type CandidateDb,
  type CandidateRow,
  type ExistingRow,
} from '@/lib/event-candidates'

const NOW = new Date('2026-12-12T03:00:00Z') // JST 12/12 12:00
const TODAY = '2026-12-12'
const BOT = 'bot-member-id'

function base(over: Record<string, unknown> = {}) {
  return {
    title: '親子クリスマス会',
    start_at: '2026-12-20T10:00',
    end_at: '2026-12-20T12:00',
    location: '小林公民館',
    organizer_name: '小林地区社協',
    source_url: 'https://example.jp/event/1',
    ...over,
  }
}

function existing(over: Partial<ExistingRow>): ExistingRow {
  return {
    id: 'ev-x', title: '親子クリスマス会', start_at: '2026-12-20T01:00:00.000Z', end_at: '2026-12-20T03:00:00.000Z',
    status: 'open', external_source: null, location: '小林公民館', description: '', category: 'machizukuri', fee: null,
    organizer_name_text: null, proxy_source_url: null, end_time_unknown: false,
    ...over,
  }
}

function fakeDb(rows: ExistingRow[] = []) {
  const inserted: CandidateRow[] = []
  const updates: { id: string; patch: Record<string, unknown> }[] = []
  const db: CandidateDb = {
    async listSameDay(date) {
      return rows.filter((r) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date(r.start_at)) === date)
    },
    async insert(row) {
      inserted.push(row)
      return `new-${inserted.length}`
    },
    async update(id, patch) {
      updates.push({ id, patch: patch as Record<string, unknown> })
    },
  }
  return { db, inserted, updates }
}

describe('validateCandidate', () => {
  it('正しい候補は通る', () => {
    expect(validateCandidate(base(), TODAY).ok).toBe(true)
  })
  it.each([
    [{ title: '' }, 'title'],
    [{ start_at: '2026/12/20 10:00' }, 'start_at'],
    [{ end_at: '2026-12-20T09:00' }, 'end_at'],
    [{ start_at: '2026-12-01T10:00', end_at: undefined }, '過ぎて'],
    [{ source_url: 'javascript:alert(1)' }, 'source_url'],
    [{ source_url: '' }, 'source_url'],
    [{ flyer_url: 'ftp://x' }, 'flyer_url'],
    [{ fee: -1 }, 'fee'],
    [{ action: 'delete' }, 'action'],
  ])('%o は理由つきで断る', (over, word) => {
    const v = validateCandidate(base(over), TODAY)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain(word)
  })
})

describe('candidateToRow', () => {
  it('必ず draft・代理登録・出典つき・画像は保存しない', () => {
    const row = candidateToRow({ ...base(), flyer_url: 'https://example.jp/f.jpg' }, BOT)
    expect(row.status).toBe('draft')
    expect(row.external_source).toBe(AI_COLLECT_SOURCE)
    expect(row.proxy_registration).toBe(true)
    expect(row.proxy_source_url).toBe('https://example.jp/event/1')
    expect(row.flyer_image_url).toBeNull()
    expect(row.description).toContain('チラシ（出典元）：https://example.jp/f.jpg')
    expect(row.start_at).toBe('2026-12-20T01:00:00.000Z')
    expect(row.end_time_unknown).toBe(false)
  })
  it('終了が無ければ開始の1時間後・終了時刻は未定', () => {
    const row = candidateToRow({ ...base(), end_at: undefined }, BOT)
    expect(row.end_at).toBe('2026-12-20T02:00:00.000Z')
    expect(row.end_time_unknown).toBe(true)
  })
  it('知らない分野は machizukuri', () => {
    expect(candidateToRow({ ...base(), category: 'xxx' }, BOT).category).toBe('machizukuri')
    expect(candidateToRow({ ...base(), category: 'kodomo' }, BOT).category).toBe('kodomo')
  })
  it('出どころIDは同じ内容なら同じ・題名の空白の違いは同じとみなす', () => {
    expect(candidateExternalId(base())).toBe(candidateExternalId(base({ title: '親子 クリスマス会' })))
    expect(candidateExternalId(base())).not.toBe(candidateExternalId(base({ start_at: '2026-12-21T10:00' })))
  })
})

describe('processCandidates', () => {
  it('新しい候補は draft で入る', async () => {
    const { db, inserted } = fakeDb()
    const r = await processCandidates([base()], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(r.ok).toBe(true)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].status).toBe('draft')
    expect(r.items[0]).toMatchObject({ result: 'inserted', event_id: 'new-1' })
  })

  it('dry では書かない', async () => {
    const { db, inserted, updates } = fakeDb()
    const r = await processCandidates([base()], db, { botMemberId: BOT, dryRun: true, now: NOW })
    expect(r.inserted).toHaveLength(1)
    expect(inserted).toHaveLength(0)
    expect(updates).toHaveLength(0)
  })

  it('他の出どころに同じ日・似た題名があれば重複として入れない', async () => {
    const { db, inserted } = fakeDb([existing({ id: 'ev-1', title: '親子クリスマス会（小林）', external_source: 'inzai-city-calendar' })])
    const r = await processCandidates([base()], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(inserted).toHaveLength(0)
    expect(r.items[0]).toMatchObject({ result: 'duplicate', event_id: 'ev-1' })
  })

  it('同じ送信の中の重複は1件だけ入る', async () => {
    const { db, inserted } = fakeDb()
    const r = await processCandidates([base(), base({ source_url: 'https://example.jp/other' })], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(inserted).toHaveLength(1)
    expect(r.items[1].result).toBe('duplicate')
  })

  it('2回目の同じ送信は変更なし（行が増えない）', async () => {
    const first = candidateToRow(base(), BOT)
    const { db, inserted, updates } = fakeDb([existing({ ...first, id: 'ev-own', status: 'draft' })])
    const r = await processCandidates([base()], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(inserted).toHaveLength(0)
    expect(updates).toHaveLength(0)
    expect(r.items[0].result).toBe('unchanged')
  })

  it('自分の draft は内容の違いを反映する', async () => {
    const first = candidateToRow(base(), BOT)
    const { db, updates } = fakeDb([existing({ ...first, id: 'ev-own', status: 'draft' })])
    const r = await processCandidates([base({ location: '小林コミュニティセンター' })], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(updates).toEqual([{ id: 'ev-own', patch: expect.objectContaining({ location: '小林コミュニティセンター' }) }])
    expect(r.items[0].result).toBe('updated')
  })

  it('公開中の行は書き換えず、変更の知らせを残す', async () => {
    const first = candidateToRow(base(), BOT)
    const { db, updates } = fakeDb([existing({ ...first, id: 'ev-open', status: 'open' })])
    const r = await processCandidates([base({ location: '別の会場' })], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(updates).toHaveLength(0)
    expect(r.items[0].result).toBe('notice')
    expect(r.notices[0]).toContain('変更の知らせ')
  })

  it('運営が見送った候補は再登録しない', async () => {
    const first = candidateToRow(base(), BOT)
    const { db, inserted, updates } = fakeDb([existing({ ...first, id: 'ev-no', status: 'cancelled' })])
    const r = await processCandidates([base()], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(inserted).toHaveLength(0)
    expect(updates).toHaveLength(0)
    expect(r.items[0].result).toBe('unchanged')
  })

  it('中止：自分の draft は見送りにする', async () => {
    const first = candidateToRow(base(), BOT)
    const { db, updates } = fakeDb([existing({ ...first, id: 'ev-own', status: 'draft' })])
    const r = await processCandidates([base({ action: 'cancel', note: '雨天のため' })], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(updates[0]).toMatchObject({ id: 'ev-own', patch: { status: 'cancelled' } })
    expect(String(updates[0].patch.description)).toContain('雨天のため')
    expect(r.items[0].result).toBe('cancelled')
  })

  it('中止：公開中の行（他の出どころ）は変えず、知らせだけ残す', async () => {
    const { db, updates } = fakeDb([existing({ id: 'ev-pub', status: 'open', external_source: null })])
    const r = await processCandidates([base({ action: 'cancel' })], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(updates).toHaveLength(0)
    expect(r.items[0]).toMatchObject({ result: 'notice', event_id: 'ev-pub' })
    expect(r.notices[0]).toContain('中止の知らせ')
  })

  it('中止：該当が無ければ何もしない', async () => {
    const { db, inserted, updates } = fakeDb()
    const r = await processCandidates([base({ action: 'cancel' })], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(inserted).toHaveLength(0)
    expect(updates).toHaveLength(0)
    expect(r.items[0].result).toBe('skipped')
  })

  it('形の誤りは件ごとに断り、他の件は続ける', async () => {
    const { db, inserted } = fakeDb()
    const r = await processCandidates([base({ title: '' }), base({ title: '冬の星空観察会' })], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(r.items.map((x) => x.result)).toEqual(['skipped', 'inserted'])
    expect(inserted).toHaveLength(1)
  })

  it('書き込みに失敗した件は error として返し、ok=false', async () => {
    const { db } = fakeDb()
    db.insert = async () => { throw new Error('duplicate key') }
    const r = await processCandidates([base()], db, { botMemberId: BOT, dryRun: false, now: NOW })
    expect(r.ok).toBe(false)
    expect(r.items[0]).toMatchObject({ result: 'error', reason: 'duplicate key' })
  })
})
