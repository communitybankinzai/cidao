import { describe, expect, it } from 'vitest'
import { buildGomiNotice, gomiNotifyLink, planGomiNotices, yearEndNote } from '@/lib/gomi-notify'
import { GOMI_AREAS, gomiOn, type YMD } from '@/lib/gomi'
import { GOMI_YEAR_END_AREAS, yearEndDateLabel, ymdKey } from '@/lib/gomi-year-end'

// 前日18時の「あしたのごみ」のお知らせの文面と宛先（2026-12-07）
describe('gomi-notify', () => {
  it('出せるごみがある日は、種類と町名と日付を書く', () => {
    const n = buildGomiNotice('牧の原', { y: 2026, m: 12, d: 9 }) // 第2水曜
    expect(n?.title).toBe('🗑 あしたは燃やさないごみ・有害ごみの日です（牧の原）')
    expect(n?.body).toContain('12月9日（水）の朝8時30分まで')
  })

  it('出せるごみが無い日・年末年始・知らない町名は送らない', () => {
    expect(buildGomiNotice('牧の原', { y: 2026, m: 12, d: 2 })).toBeNull()
    expect(buildGomiNotice('大森', { y: 2026, m: 12, d: 31 })).toBeNull()
    expect(buildGomiNotice('東京', { y: 2026, m: 12, d: 7 })).toBeNull()
  })

  it('町名ごとにまとめ、町名が無い人は外す', () => {
    const plan = planGomiNotices(
      [
        { member_id: 'a', town: '牧の原' },
        { member_id: 'b', town: '牧の原' },
        { member_id: 'c', town: '大森' }, // 12/8 火曜：大森は第2火曜で燃やさない・有害
        { member_id: 'd', town: null },
        { member_id: 'a', town: '牧の原' },
      ],
      { y: 2026, m: 12, d: 8 },
    )
    expect(plan.map((p) => [p.town, p.recipientIds])).toEqual([
      ['牧の原', ['a', 'b']],
      ['大森', ['c']],
    ])
  })

  it('年内最後と年始最初の収集日にだけ、一言を足す', () => {
    const last = buildGomiNotice('高花', { y: 2026, m: 12, d: 29 })
    expect(last?.title).toBe('🗑 あしたは燃やすごみの日です（高花）')
    expect(last?.body).toBe(
      '年内最後の収集です。次は1/5（火）です。12月29日（火）の朝8時30分までに集積所へ出してください。集積所によっては曜日が違うことがあります。',
    )
    expect(buildGomiNotice('高花', { y: 2027, m: 1, d: 5 })?.body).toMatch(/^年始最初の収集です。1月5日（火）の朝/)
    expect(buildGomiNotice('高花', { y: 2027, m: 1, d: 8 })?.body).toMatch(/^1月8日（金）の朝/)
    // 来年の同じ日には、古い日付を出さない
    expect(buildGomiNotice('高花', { y: 2027, m: 12, d: 28 })?.body).toMatch(/^12月28日（火）の朝/)
  })

  it('全地区・12月と1月の全日で、一言が付く日は市の表の日付と過不足なく合う', () => {
    const seen: string[] = []
    for (const area of GOMI_AREAS) {
      for (let i = 0; i < 62; i++) {
        const t = new Date(Date.UTC(2026, 11, 1 + i))
        const day: YMD = { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
        const note = yearEndNote(area.id, gomiOn(area, day), day)
        for (const m of note.matchAll(/年内最後の収集です。次は(.+?)です。|年始最初の収集です。/g)) {
          seen.push(`${area.id} ${ymdKey(day)} ${m[1] ?? '年始最初'}`)
        }
      }
    }
    const want = Object.entries(GOMI_YEAR_END_AREAS).flatMap(([id, a]) =>
      Object.values(a).flatMap((d) => [`${id} ${d.last} ${yearEndDateLabel(d.first)}`, `${id} ${d.first} 年始最初`]),
    )
    expect(want).toHaveLength(66)
    expect(seen.sort()).toEqual(want.sort())
  })

  it('同じ日に別の種類もあるときは、どの種類のことかを書く', () => {
    expect(yearEndNote('a04', ['moyasu', 'moyasanai'], { y: 2026, m: 12, d: 25 })).toBe('燃やさないごみは、年内最後の収集です。次は1/8（金）です。')
  })

  it('重複防止の目印は日付で決まる', () => {
    expect(gomiNotifyLink({ y: 2027, m: 1, d: 4 })).toBe('/gomi#notify-2027-01-04')
  })
})
