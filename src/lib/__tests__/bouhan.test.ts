import { describe, expect, it } from 'vitest'
import { ACCIDENT_YEARS, THEFT_TOTAL, THEFT_YEARS, accidentsOf, spanLabel, theftByTown, wareki } from '@/lib/bouhan'

// 防犯マップのデータの検査（2026-12-07）。数は提案文に書いた数（令和7年の盗難330件・2025年の人身事故292件）とそろっていること
describe('bouhan', () => {
  it('盗難は平成30年からの8年分、人身事故は2019年からの7年分', () => {
    expect(THEFT_YEARS[0]).toBe(2018)
    expect(THEFT_YEARS.length).toBe(8)
    expect(ACCIDENT_YEARS[0]).toBe(2019)
    expect(ACCIDENT_YEARS.length).toBe(7)
  })

  it('いちばん新しい年の件数が、元データを数えた数と同じ', () => {
    expect(THEFT_TOTAL[2025]).toBe(330)
    expect(accidentsOf('latest').length).toBe(292)
    expect(accidentsOf('all').length).toBe(1536)
  })

  it('町ごとの盗難は、位置の付かなかった少しの分を除いて市全体の数に近い', () => {
    const sum = theftByTown('latest').reduce((t, x) => t + x.total, 0)
    expect(sum).toBeLessThanOrEqual(330)
    expect(sum).toBeGreaterThan(320)
  })

  it('手口で絞ると、その手口の件数だけになる', () => {
    const bikes = theftByTown('latest', '自転車盗')
    expect(bikes.length).toBeGreaterThan(0)
    for (const t of bikes) expect(t.total).toBe(t.byKind.find((k) => k.kind === '自転車盗')!.n)
  })

  it('点はどれも印西市のあたりにある', () => {
    for (const a of accidentsOf('all')) {
      expect(a.lat).toBeGreaterThan(35.72)
      expect(a.lat).toBeLessThan(35.9)
      expect(a.lon).toBeGreaterThan(140.03)
      expect(a.lon).toBeLessThan(140.3)
    }
  })

  it('期間と和暦の言い方', () => {
    expect(spanLabel([2019, 2020, 2025], 'all')).toBe('2019〜2025年')
    expect(spanLabel([2019, 2025], 'latest')).toBe('2025年')
    expect(wareki(2025)).toBe('令和7年')
    expect(wareki(2019)).toBe('令和元年')
    expect(wareki(2018)).toBe('平成30年')
  })
})
