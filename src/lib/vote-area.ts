// 投票の地域別集計（管理画面 /admin/vote-areas・2026-12-07 事業主決定A「区域ごとに集計」）。
// 会員がマイページで登録した町名（member_residence）を、市の11の収集区域（src/lib/gomi.ts）にまとめて数える。
// だれが投票したかを推測されないように：
// - 町名ではなく収集区域で数える
// - 投票した人が VOTE_AREA_MIN 人未満の区域は、町名未登録の人と一緒に「その他・未登録」にまとめる
// - 「その他・未登録」も VOTE_AREA_MIN 人未満なら、人数も内訳も出さない
// 数えるのは人数（重み weight は使わない）。撤回した票は呼び出し側で外しておく。
import { GOMI_AREAS, areaLabel, areaOfTown } from './gomi'

export const VOTE_AREA_MIN = 5

export type AreaVote = { voterId: string; choice: string }

export type AreaRow = {
  key: string
  label: string
  /** 人数。hidden のときは null */
  total: number | null
  counts: Record<string, number> | null
  hidden: boolean
}

export function aggregateVotesByArea(
  votes: AreaVote[],
  townOf: Map<string, string>,
  min = VOTE_AREA_MIN,
): { rows: AreaRow[]; choices: string[]; total: number } {
  const choices = [...new Set(votes.map((v) => v.choice))].sort()
  const byArea = new Map<string, AreaVote[]>()
  for (const v of votes) {
    const town = townOf.get(v.voterId)
    const key = (town && areaOfTown(town)?.id) || 'other'
    const list = byArea.get(key) ?? []
    list.push(v)
    byArea.set(key, list)
  }

  const count = (list: AreaVote[]) => {
    const c: Record<string, number> = Object.fromEntries(choices.map((ch) => [ch, 0]))
    for (const v of list) c[v.choice] = (c[v.choice] ?? 0) + 1
    return c
  }

  const rows: AreaRow[] = []
  const other: AreaVote[] = [...(byArea.get('other') ?? [])]
  for (const a of GOMI_AREAS) {
    const list = byArea.get(a.id) ?? []
    if (list.length === 0) continue
    if (list.length < min) {
      other.push(...list)
      continue
    }
    rows.push({ key: a.id, label: areaLabel(a), total: list.length, counts: count(list), hidden: false })
  }
  if (other.length > 0) {
    const hidden = other.length < min
    rows.push({
      key: 'other',
      label: 'その他・未登録',
      total: hidden ? null : other.length,
      counts: hidden ? null : count(other),
      hidden,
    })
  }
  return { rows, choices, total: votes.length }
}
