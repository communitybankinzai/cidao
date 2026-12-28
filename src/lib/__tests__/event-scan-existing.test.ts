import { describe, expect, it } from 'vitest'
import { findExisting, scannedDates } from '../event-scan-existing'

const EX = [
  { id: '1', title: '子育てコンシェルジュ移動相談（予約制）', start_at: '2027-01-13T00:00:00+00:00', location: '中央駅前児童館（印西市中央南1-4-3）' },
  { id: '2', title: '図書館クリスマス会', start_at: '2027-01-14T00:00:00+00:00', location: '小林図書館' },
]
const occ = (d: string) => ({ start_at: `${d}T09:00`, end_at: `${d}T15:00` })

describe('event-scan-existing', () => {
  it('同じ日・似た題名・同じ会場なら、載っているとみなす（日ごとに返す）', () => {
    const e = { title: '子育てコンシェルジュ相談（中央駅前児童館）', location: '中央駅前児童館', start_at: '2027-01-13T09:00', occurrences: [occ('2027-01-13'), occ('2027-03-10')] }
    expect(scannedDates(e)).toEqual(['2027-01-13', '2027-03-10'])
    expect(findExisting(e, EX)).toEqual([{ date: '2027-01-13', id: '1', title: EX[0].title }])
  })
  it('題名が似ていても、会場が違えば別の催し', () => {
    expect(findExisting({ title: '図書館クリスマス会', location: '大森公民館', start_at: '2027-01-14T10:00' }, EX)).toEqual([])
  })
  it('日本時間の日付で比べる', () => {
    const late = [{ id: '3', title: '夜の朗読会', start_at: '2027-01-14T15:30:00+00:00', location: null }]
    expect(findExisting({ title: '夜の朗読会', start_at: '2027-01-15T00:30' }, late)).toHaveLength(1)
  })
})
