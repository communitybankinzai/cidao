import { describe, expect, it } from 'vitest'
import { buildGomiNotice, gomiNotifyLink, planGomiNotices } from '@/lib/gomi-notify'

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

  it('重複防止の目印は日付で決まる', () => {
    expect(gomiNotifyLink({ y: 2027, m: 1, d: 4 })).toBe('/gomi#notify-2027-01-04')
  })
})
