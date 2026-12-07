import { describe, expect, it } from 'vitest'
import { aggregateVotesByArea } from '@/lib/vote-area'

// 投票の地域別集計：5人未満の区域を出さないことの検査（2026-12-07）
const votes = (n: number, prefix: string, choice: string) => Array.from({ length: n }, (_, i) => ({ voterId: `${prefix}${i}`, choice }))

describe('vote-area', () => {
  it('5人以上の区域は出し、5人未満の区域は「その他・未登録」にまとめる', () => {
    const v = [...votes(5, 'm', '賛成'), ...votes(2, 'o', '反対'), ...votes(3, 'x', '賛成')]
    const townOf = new Map<string, string>([
      ...v.filter((x) => x.voterId.startsWith('m')).map((x) => [x.voterId, '牧の原'] as [string, string]),
      ...v.filter((x) => x.voterId.startsWith('o')).map((x) => [x.voterId, '大森'] as [string, string]),
      // x は町名未登録
    ])
    const r = aggregateVotesByArea(v, townOf)
    expect(r.total).toBe(10)
    expect(r.rows.map((x) => [x.key, x.total])).toEqual([
      ['a02', 5],
      ['other', 5],
    ])
    expect(r.rows[1].counts).toEqual({ 賛成: 3, 反対: 2 })
    // 大森（2人）の区域名はどこにも出ない
    expect(r.rows.some((x) => x.label.includes('大森'))).toBe(false)
  })

  it('「その他・未登録」も5人未満なら、人数も内訳も出さない', () => {
    const v = [...votes(6, 'm', '賛成'), ...votes(1, 'o', '反対')]
    const townOf = new Map(v.filter((x) => x.voterId.startsWith('m')).map((x) => [x.voterId, '小倉台'] as [string, string]))
    const r = aggregateVotesByArea(v, townOf)
    const other = r.rows.find((x) => x.key === 'other')!
    expect(other.hidden).toBe(true)
    expect(other.total).toBeNull()
    expect(other.counts).toBeNull()
  })

  it('知らない町名は「その他・未登録」に入る', () => {
    const v = votes(5, 'z', '保留')
    const r = aggregateVotesByArea(v, new Map(v.map((x) => [x.voterId, '東京'] as [string, string])))
    expect(r.rows).toEqual([{ key: 'other', label: 'その他・未登録', total: 5, counts: { 保留: 5 }, hidden: false }])
  })
})
