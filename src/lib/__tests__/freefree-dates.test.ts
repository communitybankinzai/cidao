import { describe, expect, it } from 'vitest'
import { clampScannedEndDate, isValidStartDate, usableScannedStartDate } from '../freefree-dates'

const now = Date.parse('2026-12-28T11:00:00+09:00') // 掲載できるのは 2027-03-28 まで

describe('チラシから読んだ日付の自動入力', () => {
  it('3ヶ月より先の開催日は空にする（出店者募集など）', () => {
    expect(clampScannedEndDate('2027-05-16', now)).toEqual({ date: '2027-03-28', clamped: true })
    expect(usableScannedStartDate('2027-05-16', now)).toBe('')
  })
  it('3ヶ月以内の開催日はそのまま入れ、終了日と組み合わせて掲載できる', () => {
    const start = usableScannedStartDate('2027-01-16', now)
    expect(start).toBe('2027-01-16')
    expect(isValidStartDate(start, clampScannedEndDate('2027-01-17', now)!.date)).toBe(true)
  })
  it('読み取れないときは空', () => {
    expect(usableScannedStartDate(null, now)).toBe('')
    expect(usableScannedStartDate('2027-02-30', now)).toBe('')
  })
})
