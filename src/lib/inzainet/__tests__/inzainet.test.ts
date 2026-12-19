import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  areaExcludeReason,
  normalizeDateText,
  parseDateSegments,
  parseDetailHtml,
  parseListHtml,
  toCandidates,
  type InzainetCard,
} from '../events'
import { syncInzainet, type InzainetExistingRow, type InzainetSyncDb } from '../sync'
import type { EventRow, OtherEventRow } from '@/lib/inzai-bunka/sync'

const fx = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf-8')
const BOT = '00000000-0000-0000-0000-000000000bot'
const LIST = fx('list-2026-12-19.html')
const card = (slug: string): InzainetCard => {
  const c = parseListHtml(LIST).find((x) => x.url.includes(`/event/${slug}/`))
  if (!c) throw new Error(`card ${slug} not found`)
  return c
}

describe('parseListHtml（2026-12-19 の一覧）', () => {
  const cards = parseListHtml(LIST)
  it('カードごとに題名・地区・日付・記事URLを読む', () => {
    expect(cards).toHaveLength(21)
    expect(card('dogmarche-261108')).toEqual({
      postId: '14397',
      url: 'https://inzainet.com/event/dogmarche-261108/',
      title: 'いんざい Dog Marche',
      area: '木下地区',
      dayText: '12月19日(土)',
    })
  })
  it('印西市と「〜地区」だけ通し、市外は理由を付けて除く', () => {
    expect(areaExcludeReason(card('dogmarche-261108'))).toBeNull()
    expect(areaExcludeReason(card('culturehall-261211'))).toBeNull()
    expect(areaExcludeReason(card('info-2611_04'))).toBe('市外（我孫子市）')
    const kept = cards.filter((c) => !areaExcludeReason(c))
    expect(kept.every((c) => !c.area || c.area === '印西市' || c.area.endsWith('地区'))).toBe(true)
    expect(kept.length).toBeLessThan(cards.length)
  })
})

describe('parseDetailHtml', () => {
  it('表の見出しごとの中身・掲載日・お問い合わせの名前を読む', () => {
    const d = parseDetailHtml(fx('dogmarche-261108.html'))
    expect(d.fields['日時']).toBe('2026年12月19日(土) 10:30～16:00（小雨決行）')
    expect(d.fields['会場']).toBe('木下駅前にぎわい広場（木下1555-1）')
    expect(d.published).toBe('2026-11-10')
    expect(d.contact).toBe('わんダーランド')
  })
})

describe('parseDateSegments', () => {
  it('年つき・年なし（掲載日の年、60日以上前なら翌年）', () => {
    expect(parseDateSegments('2027年3月20日(土) 開場 13:30 開演 14:00', '2026-12-14')).toEqual([{ first: '2027-03-20', last: '2027-03-20' }])
    expect(parseDateSegments('12月12日（土）', '2026-11-11')).toEqual([{ first: '2026-12-12', last: '2026-12-12' }])
    expect(parseDateSegments('1月9日(土)', '2026-12-10')).toEqual([{ first: '2027-01-09', last: '2027-01-09' }])
  })
  it('期間と、前期・後期のような複数の期間', () => {
    expect(parseDateSegments('前期 11月21日(土)～11月28日(土)\n後期 12月19日(土)～12月26日(土)', '2026-11-02')).toEqual([
      { first: '2026-11-21', last: '2026-11-28' },
      { first: '2026-12-19', last: '2026-12-26' },
    ])
    expect(parseDateSegments('11月21日(土)～28日(土)', '2026-11-02')).toEqual([{ first: '2026-11-21', last: '2026-11-28' }])
    expect(parseDateSegments('12月19日～令和9年1月11日', '2026-12-01')).toEqual([{ first: '2026-12-19', last: '2027-01-11' }])
  })
  it('令和・元旦を読み、時刻の「～」を期間と取り違えない', () => {
    expect(parseDateSegments('令和9年元旦午前0時〜', '2026-12-09')).toEqual([{ first: '2027-01-01', last: '2027-01-01' }])
    expect(parseDateSegments('2026年12月19日(土) 10:30～16:00', '2026-11-10')).toEqual([{ first: '2026-12-19', last: '2026-12-19' }])
  })
  it('「毎週水曜」は読まない', () => {
    expect(parseDateSegments('毎週水曜 17:20〜', '2026-11-13')).toEqual([])
  })
  it('「10時30分」「午後2時」を時刻にそろえる', () => {
    expect(normalizeDateText('10時30分～11時50分')).toBe('10:30~11:50')
    expect(normalizeDateText('午後2時～午後3時30分')).toBe('14:00~15:30')
    expect(normalizeDateText('開演時間 後日発表')).toBe('開演時間 後日発表')
  })
})

describe('toCandidates', () => {
  const TODAY = '2026-12-19'
  it('Dog Marche：日時・会場・主催の名前', () => {
    const { candidates, reason } = toCandidates(card('dogmarche-261108'), parseDetailHtml(fx('dogmarche-261108.html')), TODAY)
    expect(reason).toBeNull()
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      sourceId: 'inzainet:14397',
      date: '2026-12-19',
      startAt: '2026-12-19T10:30',
      endAt: '2026-12-19T16:00',
      timeAssumed: false,
      venue: '木下駅前にぎわい広場（木下1555-1）',
      organizer: 'わんダーランド（いんざいネット.com 掲載）',
      url: 'https://inzainet.com/event/dogmarche-261108/',
    })
    expect(candidates[0].description).toContain('元のページ：https://inzainet.com/event/dogmarche-261108/')
    // 本文（出店料の表など）は転記しない
    expect(candidates[0].description).not.toContain('キッチンカー')
  })
  it('文化ホール：開演の時刻から始め、料金を読む', () => {
    const [c] = toCandidates(card('culturehall-261211'), parseDetailHtml(fx('culturehall-261211.html')), TODAY).candidates
    expect(c).toMatchObject({ date: '2027-03-20', startAt: '2027-03-20T14:00', fee: 2000 })
  })
  it('ギャラリー：終わった前期は入れず、後期だけ。時刻は「時間」の欄から', () => {
    const { candidates } = toCandidates(card('gallerywarane-261030'), parseDetailHtml(fx('gallerywarane-261030.html')), TODAY)
    expect(candidates.map((c) => [c.sourceId, c.startAt, c.endAt])).toEqual([
      ['inzainet:14375:2026-12-19', '2026-12-19T11:00', '2026-12-26T16:00'],
    ])
  })
  it('「毎週水曜」は理由を付けて見送る', () => {
    const r = toCandidates(card('leomar-inzai_261111'), parseDetailHtml(fx('leomar-inzai_261111.html')), TODAY)
    expect(r.candidates).toEqual([])
    expect(r.reason).toMatch(/^日付が読めない/)
  })
  it('地区の表示が無く会場に「印西」が無い記事は市外の可能性として見送る', () => {
    const r = toCandidates({ ...card('dogmarche-261108'), area: null }, { fields: { 日時: '1月11日', 会場: '千葉市文化センター' }, published: TODAY, contact: null }, TODAY)
    expect(r.reason).toMatch(/^市外の可能性/)
  })
})

function memDb(existing: InzainetExistingRow[] = [], others: OtherEventRow[] = []) {
  const inserted: EventRow[] = []
  const updated: { id: string; patch: Partial<EventRow> }[] = []
  const db: InzainetSyncDb = {
    listExisting: async () => existing,
    listOtherFutureEvents: async () => others,
    insert: async (row) => { inserted.push(row) },
    update: async (id, patch) => { updated.push({ id, patch }) },
  }
  return { db, inserted, updated }
}

function fakeFetch(): { fn: typeof fetch; urls: string[] } {
  const urls: string[] = []
  const pages: Record<string, string> = {
    'https://inzainet.com/event/': LIST,
    'https://inzainet.com/event/dogmarche-261108/': fx('dogmarche-261108.html'),
    'https://inzainet.com/event/culturehall-261211/': fx('culturehall-261211.html'),
    'https://inzainet.com/event/gallerywarane-261030/': fx('gallerywarane-261030.html'),
    'https://inzainet.com/event/leomar-inzai_261111/': fx('leomar-inzai_261111.html'),
    'https://inzainet.com/event/torimi_kobayashi_gokito/': fx('torimi_kobayashi_gokito.html'),
  }
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const body = pages[url]
    return body ? new Response(body, { status: 200 }) : new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fn, urls }
}

describe('syncInzainet', () => {
  const now = new Date('2026-12-19T01:00:00+09:00')
  it('印西市内の記事だけページを読み、欠けが無ければ公開で入れる。市外のページは読まない', async () => {
    const { db, inserted } = memDb()
    const f = fakeFetch()
    const r = await syncInzainet(db, { botMemberId: BOT, fetchFn: f.fn, now })
    expect(f.urls.some((u) => u.includes('info-2611_04'))).toBe(false) // 我孫子市
    expect(r.skipped).toContain('市外（我孫子市）: 人形劇「三びきのやぎのがらがらどん」')
    const dog = inserted.find((x) => x.external_source_id === 'inzainet:14397')
    expect(dog).toMatchObject({ status: 'open', external_source: 'inzainet', proxy_registration: true, organizer_id: BOT, start_at: '2026-12-19T01:30:00.000Z' })
    expect(inserted.every((x) => x.status === 'open')).toBe(true)
    // 見本の無いページは 404 → 理由を付けて見送り、全体は止めない
    expect(r.fetched.detailFailed).toBeGreaterThan(0)
    expect(r.ok).toBe(true)
  })
  it('同じ日に似た題名の既存（文化ホールの取り込みなど）は入れない', async () => {
    const { db, inserted } = memDb([], [
      { id: 'b1', title: '津軽三味線×ボイスパーカッション 共鳴 TOMONARI', start_at: '2027-03-20T05:00:00Z', location: '印西市文化ホール', organizer_name_text: '印西市文化ホール' } as OtherEventRow,
    ])
    const r = await syncInzainet(db, { botMemberId: BOT, fetchFn: fakeFetch().fn, now })
    expect(inserted.some((x) => x.title.includes('TOMONARI'))).toBe(false)
    expect(r.duplicates.some((d) => d.includes('(b1)'))).toBe(true)
  })
  it('公開済みは触らず、下書きは変更を反映する', async () => {
    const base = { title: 'x', description: 'x', start_at: '2026-12-19T01:30:00Z', end_at: '2026-12-19T07:00:00Z', location: 'x' }
    const { db, inserted, updated } = memDb([
      { id: 'e1', external_source_id: 'inzainet:14397', status: 'open', ...base },
      { id: 'e2', external_source_id: 'inzainet:14375:2026-12-19', status: 'draft', ...base },
    ])
    const r = await syncInzainet(db, { botMemberId: BOT, fetchFn: fakeFetch().fn, now })
    expect(inserted.some((x) => x.external_source_id === 'inzainet:14397')).toBe(false)
    expect(updated.map((u) => u.id)).toEqual(['e2'])
    expect(r.unchanged).toBeGreaterThanOrEqual(1)
  })
  it('自動公開を止めているときは、新しいものを下書きで入れ、理由を残す', async () => {
    const { db, inserted } = memDb()
    const r = await syncInzainet(db, { botMemberId: BOT, fetchFn: fakeFetch().fn, now, autoPublishStopped: true })
    expect(inserted.length).toBeGreaterThan(0)
    expect(inserted.every((x) => x.status === 'draft')).toBe(true)
    expect(r.inserted.every((l) => l.endsWith('〔下書き：自動公開を止めている〕'))).toBe(true)
  })
  it('下書きで入っている行は、条件を満たせば公開に上げる', async () => {
    const base = { title: 'x', description: 'x', start_at: '2026-12-19T01:30:00Z', end_at: '2026-12-19T07:00:00Z', location: 'x' }
    const { db, updated } = memDb([{ id: 'e2', external_source_id: 'inzainet:14375:2026-12-19', status: 'draft', ...base }])
    await syncInzainet(db, { botMemberId: BOT, fetchFn: fakeFetch().fn, now })
    expect(updated.find((u) => u.id === 'e2')?.patch.status).toBe('open')
  })
  it('dry ではどこにも書かない', async () => {
    const { db, inserted, updated } = memDb()
    const r = await syncInzainet(db, { botMemberId: BOT, fetchFn: fakeFetch().fn, now, dryRun: true })
    expect(inserted).toHaveLength(0)
    expect(updated).toHaveLength(0)
    expect(r.inserted.length).toBeGreaterThan(0)
  })
  it('一覧から1件も読めないときは止める（ページの作りが変わったしるし）', async () => {
    const fn = (async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch
    await expect(syncInzainet(memDb().db, { botMemberId: BOT, fetchFn: fn, now })).rejects.toThrow(/1件も読めません/)
  })
})
