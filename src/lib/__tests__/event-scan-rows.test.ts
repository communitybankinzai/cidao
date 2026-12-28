import { describe, expect, it } from 'vitest'
import { checkAgainstRows, weekdayMatches, type ScanRow } from '../event-scan-rows'

const row = (date: string, weekday: string, venue: string): ScanRow => ({ date, weekday, venue, section: '訪問日', start: '09:30', end: '11:30' })
const ev = (title: string, location: string, days: string[]) => ({
  title,
  location,
  start_at: `${days[0]}T09:30`,
  occurrences: days.map((d) => ({ start_at: `${d}T09:30`, end_at: `${d}T11:30` })),
})

describe('PDF の表の書き写しと候補の突き合わせ', () => {
  it('曜日が日付と合うかを見る', () => {
    expect(weekdayMatches({ date: '2027-01-06', weekday: '水' })).toBe(true)
    expect(weekdayMatches({ date: '2027-01-06', weekday: '（火）' })).toBe(false)
    expect(weekdayMatches({ date: '2027-01-06', weekday: null })).toBe(true)
  })
  it('となりの月と取り違えた日は unsure、抜けた日は missing に出る', () => {
    const rows = [row('2027-01-06', '水', 'そうふけ児童館'), row('2027-03-02', '火', 'そうふけ児童館')]
    const r = checkAgainstRows([ev('訪問日', 'そうふけ児童館', ['2027-02-02', '2027-03-02'])], rows, '2026-12-28')
    expect(r.unsure).toEqual([['2027-02-02']])
    expect(r.missing.map((m) => m.date)).toEqual(['2027-01-06'])
  })
  it('別の会場の同じ日は、合っていることにしない', () => {
    const rows = [row('2027-01-20', '水', 'しおん広場')]
    const r = checkAgainstRows([ev('訪問日', 'しおん広場（しおん保育園）', ['2027-01-20']), ev('訪問日', 'ゆいキッズ', ['2027-01-20'])], rows, '2026-12-28')
    expect(r.unsure).toEqual([[], ['2027-01-20']])
    expect(r.missing).toEqual([])
  })
  it('終わった日と、書き写しが無いときは何も言わない', () => {
    expect(checkAgainstRows([ev('a', 'b', ['2027-01-20'])], [], '2026-12-28')).toEqual({ unsure: [[]], missing: [] })
    expect(checkAgainstRows([], [row('2026-05-08', '金', 'x')], '2026-12-28').missing).toEqual([])
  })
})
