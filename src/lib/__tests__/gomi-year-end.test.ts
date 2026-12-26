import { describe, expect, it } from 'vitest'
import { GOMI_AREAS, gomiOn, isYearEndBreak, weekdayOf, type YMD } from '../gomi'
import {
  GOMI_YEAR_END_AREAS,
  GOMI_YEAR_END_ROWS,
  GOMI_YEAR_END_SODAI,
  GOMI_YEAR_END_UNTIL,
  isGomiYearEndPeriod,
  yearEndDateLabel,
  ymdKey,
} from '../gomi-year-end'

/** 2026-12-01 から62日（12月と1月） */
const DAYS: YMD[] = Array.from({ length: 62 }, (_, i) => {
  const t = new Date(Date.UTC(2026, 11, 1 + i))
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
})

describe('gomi-year-end', () => {
  it('市の表の日付は、曜日の決まりから計算した年内最後・年始最初と全地区で同じ', () => {
    expect(Object.keys(GOMI_YEAR_END_AREAS)).toEqual(GOMI_AREAS.map((a) => a.id))
    for (const area of GOMI_AREAS) {
      for (const row of GOMI_YEAR_END_ROWS) {
        for (const kind of row.kinds) {
          const on = DAYS.filter((d) => gomiOn(area, d).includes(kind))
          const last = ymdKey(on.filter((d) => d.m === 12).at(-1)!)
          const first = ymdKey(on.find((d) => d.m === 1)!)
          expect({ id: area.id, kind, last, first }).toEqual({ id: area.id, kind, ...GOMI_YEAR_END_AREAS[area.id][row.key] })
        }
      }
    }
  })

  it('粗大ごみの日付は、その地区の曜日と合い、休みの日に当たらない', () => {
    for (const [wd, dates] of Object.entries(GOMI_YEAR_END_SODAI)) {
      for (const key of [dates.last, dates.first]) {
        const [y, m, d] = key.split('-').map(Number)
        expect(weekdayOf({ y, m, d })).toBe(Number(wd))
        expect(isYearEndBreak({ y, m, d })).toBe(false)
      }
    }
  })

  it('期間の終わりは、いちばん遅い年始最初の収集日。過ぎたら出さない', () => {
    const firsts = Object.values(GOMI_YEAR_END_AREAS).flatMap((a) => Object.values(a).map((d) => d.first))
    expect(firsts.sort().at(-1)).toBe(GOMI_YEAR_END_UNTIL)
    expect(isGomiYearEndPeriod({ y: 2026, m: 12, d: 19 })).toBe(false)
    expect(isGomiYearEndPeriod({ y: 2026, m: 12, d: 26 })).toBe(true)
    expect(isGomiYearEndPeriod({ y: 2027, m: 1, d: 14 })).toBe(true)
    expect(isGomiYearEndPeriod({ y: 2027, m: 1, d: 15 })).toBe(false)
    expect(isGomiYearEndPeriod({ y: 2027, m: 12, d: 26 })).toBe(false)
  })

  it('日付は曜日つきで出す', () => {
    expect(yearEndDateLabel('2026-12-28')).toBe('12/28（月）')
    expect(yearEndDateLabel('2027-01-04')).toBe('1/4（月）')
  })
})
