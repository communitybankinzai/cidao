import { describe, expect, it } from 'vitest'
import {
  GOMI_AREAS,
  GOMI_TOWNS,
  areaOfTown,
  gomiOn,
  isGomiTown,
  nthWeekdayOfMonth,
  ruleText,
  sodaiWeekday,
  jstDate,
  weekdayOf,
} from '@/lib/gomi'

// ごみの日のデータと計算の検査（2026-12-07・市の表 2026-09-10 版を写したもの）
describe('gomi', () => {
  it('町名が重ならない（1つの町名は1つの収集区域だけ）', () => {
    expect(new Set(GOMI_TOWNS.map((t) => t.town)).size).toBe(GOMI_TOWNS.length)
  })

  it('収集区域は11、町名は市の表どおりの数', () => {
    expect(GOMI_AREAS.length).toBe(11)
    expect(GOMI_AREAS.map((a) => a.towns.length)).toEqual([8, 5, 4, 10, 15, 1, 2, 12, 9, 17, 29])
  })

  it('燃やさないごみと有害ごみは、どの地区も同じ曜日・同じ週（市の表で列が同じ）', () => {
    for (const a of GOMI_AREAS) expect(a.yugai, a.id).toEqual(a.moyasanai)
  })

  it('市の表の行を正しく写している（大森・西の原・岩戸の行）', () => {
    expect(ruleText(areaOfTown('大森')!, 'moyasu')).toBe('毎週 月・木曜')
    expect(ruleText(areaOfTown('大森')!, 'moyasanai')).toBe('第2・第4 火曜')
    expect(ruleText(areaOfTown('大森')!, 'shigen')).toBe('毎週 金曜')
    expect(ruleText(areaOfTown('牧の原')!, 'moyasanai')).toBe('第2・第4 水曜')
    expect(ruleText(areaOfTown('牧の原')!, 'shigen')).toBe('毎週 火曜')
    expect(ruleText(areaOfTown('岩戸')!, 'moyasanai')).toBe('第1・第3 火曜')
    expect(ruleText(areaOfTown('竜腹寺')!, 'moyasanai')).toBe('第1・第3 水曜')
  })

  it('第何週かは日付から数える', () => {
    expect(nthWeekdayOfMonth({ y: 2026, m: 12, d: 1 })).toBe(1)
    expect(nthWeekdayOfMonth({ y: 2026, m: 12, d: 8 })).toBe(2)
    expect(nthWeekdayOfMonth({ y: 2026, m: 12, d: 29 })).toBe(5)
  })

  it('牧の原：2026-12-09（第2水曜）は燃やさない・有害、12-02（第1水曜）は出せない', () => {
    const a = areaOfTown('牧の原')!
    expect(weekdayOf({ y: 2026, m: 12, d: 9 })).toBe(3)
    expect(gomiOn(a, { y: 2026, m: 12, d: 9 })).toEqual(['moyasanai', 'yugai'])
    expect(gomiOn(a, { y: 2026, m: 12, d: 2 })).toEqual([])
    expect(gomiOn(a, { y: 2026, m: 12, d: 7 })).toEqual(['moyasu']) // 月曜
    expect(gomiOn(a, { y: 2026, m: 12, d: 8 })).toEqual(['shigen']) // 火曜
  })

  it('年末年始（12/31〜1/3）は出せない。1/4 からは出せる', () => {
    const a = areaOfTown('大森')!
    expect(gomiOn(a, { y: 2026, m: 12, d: 31 })).toEqual([]) // 木曜でも休み
    expect(gomiOn(a, { y: 2027, m: 1, d: 1 })).toEqual([])
    expect(gomiOn(a, { y: 2027, m: 1, d: 4 })).toEqual(['moyasu']) // 月曜
  })

  it('祝日も出せる（2027-01-11 成人の日・月曜）', () => {
    expect(gomiOn(areaOfTown('大森')!, { y: 2027, m: 1, d: 11 })).toEqual(['moyasu'])
  })

  it('日本時間で日付を出す（UTC 15:00 は日本の翌日 0:00）', () => {
    expect(jstDate(0, new Date('2026-12-07T15:00:00Z'))).toEqual({ y: 2026, m: 12, d: 8 })
    expect(jstDate(1, new Date('2026-12-07T09:00:00Z'))).toEqual({ y: 2026, m: 12, d: 8 })
  })

  it('粗大ごみの曜日は、表にある町名と言い換えだけ出す', () => {
    expect(sodaiWeekday('小倉台')).toBe(2)
    expect(sodaiWeekday('発作上')).toBe(5)
    expect(sodaiWeekday('原（千葉ニュータウン）')).toBe(5)
    expect(sodaiWeekday('古新田')).toBeNull()
  })

  it('知らない町名ははじく', () => {
    expect(isGomiTown('牧の原')).toBe(true)
    expect(isGomiTown('東京')).toBe(false)
    expect(isGomiTown(1)).toBe(false)
  })
})
