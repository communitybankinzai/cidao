import { describe, expect, it } from 'vitest'
import {
  followupVisible,
  isStageAllowed,
  latestBadge,
  stagesFor,
  todayJst,
} from '../proposal-followups'

describe('proposal-followups', () => {
  it('投票中より前は「その後」を出さない', () => {
    for (const s of ['draft', 'discussion', 'voting']) expect(followupVisible(s)).toBe(false)
    for (const s of ['passed', 'rejected', 'closed']) expect(followupVisible(s)).toBe(true)
  })

  it('提案の種類に合う段階だけ選べる', () => {
    expect(isStageAllowed('external', 'city_response')).toBe(true)
    expect(isStageAllowed('external', 'in_progress')).toBe(false)
    expect(isStageAllowed('hosted', 'in_progress')).toBe(true)
    expect(isStageAllowed('internal', 'delivered')).toBe(false)
    expect(isStageAllowed('internal', 'note')).toBe(true)
    expect(stagesFor('external')).toContain('note')
  })

  it('一覧の札は一番新しい段階。経過メモだけなら札なし', () => {
    expect(latestBadge([])).toBeNull()
    expect(latestBadge([{ stage: 'note', happened_on: '2026-12-01', created_at: '2026-12-01T00:00:00Z' }])).toBeNull()
    expect(
      latestBadge([
        { stage: 'delivered', happened_on: '2026-12-01', created_at: '2026-12-01T01:00:00Z' },
        { stage: 'city_response', happened_on: '2026-12-10', created_at: '2026-12-10T01:00:00Z' },
        { stage: 'note', happened_on: '2026-12-11', created_at: '2026-12-11T01:00:00Z' },
      ]),
    ).toBe('市の受け止めあり')
    // 同じ日なら登録が新しいほう
    expect(
      latestBadge([
        { stage: 'in_progress', happened_on: '2026-12-05', created_at: '2026-12-05T01:00:00Z' },
        { stage: 'done', happened_on: '2026-12-05', created_at: '2026-12-05T02:00:00Z' },
      ]),
    ).toBe('実現')
  })

  it('今日の日付は日本時間', () => {
    expect(todayJst(Date.UTC(2026, 11, 10, 16, 0, 0))).toBe('2026-12-11')
  })
})
