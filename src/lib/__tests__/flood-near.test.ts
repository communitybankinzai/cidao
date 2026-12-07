import { describe, expect, it } from 'vitest'
import { FLOOD_NEAR_RADIUS_KM, distanceKm, townsNearPoints } from '@/lib/flood-near'
import { TOWN_CENTERS } from '@/lib/town-centers'
import { GOMI_TOWNS } from '@/lib/gomi'

// 近くの冠水道路のお知らせ（2026-12-07 事業主決定A）の検査
describe('flood-near', () => {
  it('ごみの日の町名すべてに、町の中心の座標がある（マイページで選べる町はどれも判定できる）', () => {
    for (const t of GOMI_TOWNS) expect(TOWN_CENTERS[t.town], t.town).toBeDefined()
  })

  it('町の中心はどれも印西市のあたりにある', () => {
    for (const [town, [lat, lon]] of Object.entries(TOWN_CENTERS)) {
      expect(lat, town).toBeGreaterThan(35.72) // 平賀学園台（印旛地区の南端）が35.747
      expect(lat, town).toBeLessThan(35.88)
      expect(lon, town).toBeGreaterThan(140.05)
      expect(lon, town).toBeLessThan(140.3)
    }
  })

  it('距離の計算：緯度0.01度はおよそ1.1km', () => {
    expect(distanceKm([35.8, 140.1], [35.81, 140.1])).toBeGreaterThan(1.05)
    expect(distanceKm([35.8, 140.1], [35.81, 140.1])).toBeLessThan(1.15)
  })

  it('町の中心ちょうどの冠水は、その町に届く。半径を超えて離れた町には届かない', () => {
    const takahana = TOWN_CENTERS['高花']
    const near = townsNearPoints([takahana])
    expect(near).toContain('高花')
    for (const t of near) expect(distanceKm(takahana, TOWN_CENTERS[t])).toBeLessThanOrEqual(FLOOD_NEAR_RADIUS_KM)
    expect(near).not.toContain('下井') // 本埜地区（約10km以上離れている）
  })

  it('線の記録は、どこか1点が近ければその町に届く。座標が無い・おかしい点は無視する', () => {
    const far: [number, number] = [35.6, 139.7]
    expect(townsNearPoints([far])).toEqual([])
    expect(townsNearPoints([far, TOWN_CENTERS['高花']])).toContain('高花')
    expect(townsNearPoints([[Number.NaN, 140.1]])).toEqual([])
    expect(townsNearPoints([])).toEqual([])
  })
})
