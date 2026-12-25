import { describe, expect, it } from 'vitest'
import { HOSPITALS } from '@/lib/hospitals'
import {
  YEAR_END_DAYS,
  YEAR_END_MARKS,
  YEAR_END_NOTES,
  inYearEndTable,
  jstDayKey,
  onlyPediatrics,
  showsYearEnd,
  yearEndClinicsOn,
  yearEndDaysFrom,
  yearEndOnlineOn,
} from '@/lib/year-end-clinics'

const ids = (day: string) => yearEndClinicsOn(day).map((c) => c.h.id)

describe('年末年始の診療', () => {
  it('市の表と同じ58件・17日。どの印も病院マップの医療機関に当たる', () => {
    expect(Object.keys(YEAR_END_MARKS)).toHaveLength(58)
    for (const [id, marks] of Object.entries(YEAR_END_MARKS)) {
      expect(marks, id).toMatch(/^[abp-]{17}$/)
      expect(HOSPITALS.some((h) => h.id === id), id).toBe(true)
    }
    for (const id of Object.keys(YEAR_END_NOTES)) expect(YEAR_END_MARKS[id]).toBeTruthy()
  })

  it('日付と曜日・赤い字が市の表と同じ', () => {
    expect(YEAR_END_DAYS.map((d) => d.label + d.dow).join(' ')).toBe(
      '12/26土 12/27日 12/28月 12/29火 12/30水 12/31木 1/1金 1/2土 1/3日 1/4月 1/5火 1/6水 1/7木 1/8金 1/9土 1/10日 1/11月',
    )
    expect(YEAR_END_DAYS.filter((d) => d.red).map((d) => d.label)).toEqual(['12/27', '1/1', '1/3', '1/10', '1/11'])
  })

  it('休みの多い日に開いている所が、市の表と同じ', () => {
    expect(ids('2026-12-30')).toEqual(['h16', 'h24', 'h47', 'h49'])
    for (const d of ['2026-12-31', '2027-01-01', '2027-01-02']) expect(ids(d)).toEqual(['h24'])
    expect(ids('2027-01-03')).toEqual(['h23', 'h24'])
  })

  it('電話が無いのは、市の表でも電話の無い北総メンタルクリニックだけ', () => {
    const none = new Set(YEAR_END_DAYS.flatMap((d) => yearEndClinicsOn(d.key)).filter((c) => !c.tel).map((c) => c.h.id))
    expect([...none]).toEqual(['h18'])
  })

  it('1/11 の終わり（日本時間）まで出し、1/12 になったら消える', () => {
    expect(showsYearEnd(jstDayKey(new Date('2026-12-25T09:00:00Z')))).toBe(true)
    expect(showsYearEnd(jstDayKey(new Date('2027-01-11T14:59:59Z')))).toBe(true)
    expect(showsYearEnd(jstDayKey(new Date('2027-01-11T15:00:00Z')))).toBe(false)
  })

  it('過ぎた日は選べない。表のある間だけ、ふだんの曜日の自動選択を止める', () => {
    expect(yearEndDaysFrom('2026-12-25')).toHaveLength(17)
    expect(yearEndDaysFrom('2027-01-01')[0].label).toBe('1/1')
    expect(yearEndDaysFrom('2027-01-11')).toHaveLength(1)
    expect([inYearEndTable('2026-12-25'), inYearEndTable('2027-01-01'), inYearEndTable('2027-01-12')]).toEqual([false, true, false])
  })

  it('オンライン診療は、一般外来の無い 12/30〜1/2 に別に出す', () => {
    expect(YEAR_END_DAYS.filter((d) => yearEndOnlineOn(d.key)).map((d) => d.label)).toEqual(['12/30', '12/31', '1/1', '1/2'])
  })

  it('小児科だけの日を見分ける', () => {
    expect(YEAR_END_DAYS.filter((d) => onlyPediatrics(yearEndClinicsOn(d.key))).map((d) => d.label)).toEqual(['12/31', '1/1', '1/2'])
  })
})
