import { describe, expect, it } from 'vitest'
import { buildMatchMembersBlock } from '../match-members-block'
import type { ProfileFields, TalentTag } from '../types'

const f = (value: string | null, state: 'answered' | 'none' | 'declined' | 'unknown' = 'answered') => ({ state, value, evidence: [], source: 'owner' as const })
const tag = (label: string): TalentTag => ({ id: label, slug: label, label, kind: 'skill', created_at: '' })
const row = (member_id: string, fields: ProfileFields, extra: Partial<{ display_name: string; summary_short: string | null; tags: TalentTag[] }> = {}) => ({
  member_id, display_name: extra.display_name ?? `表示名${member_id}`, summary_short: extra.summary_short ?? null, fields_json: fields, tags: extra.tags ?? [],
})

describe('buildMatchMembersBlock（マッチング相談に渡す登録メンバー一覧・2026-12-20）', () => {
  it('公開中の紹介から、名前・紹介・タグ・答えた項目を並べる', () => {
    const { block, count } = buildMatchMembersBlock([
      row('m1', { display_name: f('はなこ'), can_do: f('チラシの\nデザイン'), areas: f('印西市'), passion: f('想い') }, { summary_short: '子育て支援の活動をしています', tags: [tag('デザイン'), tag('子育て')] }),
    ], new Set())
    expect(count).toBe(1)
    expect(block).toContain('[m1] はなこ')
    expect(block).toContain('紹介: 子育て支援の活動をしています')
    expect(block).toContain('タグ: デザイン, 子育て')
    expect(block).toContain('できること: チラシの デザイン')
    expect(block).toContain('活動可能地域: 印西市')
    expect(block).not.toContain('想い') // 渡す項目に入れていないもの
  })

  it('答えていない・答えないとした項目は渡さない', () => {
    const { block } = buildMatchMembersBlock([
      row('m1', { can_do: f('ひみつ', 'declined'), areas: f(null, 'unknown'), strengths: f('なし', 'none') }),
    ], new Set())
    expect(block).not.toContain('ひみつ')
    expect(block).not.toContain('活動可能地域')
    expect(block).not.toContain('得意なこと')
  })

  it('声がけを受け付けない人と、同じ人の2件目は除く', () => {
    const { block, count } = buildMatchMembersBlock([
      row('m1', {}), row('m2', {}), row('m1', { can_do: f('2件目') }),
    ], new Set(['m2']))
    expect(count).toBe(1)
    expect(block).toContain('[m1]')
    expect(block).not.toContain('[m2]')
    expect(block).not.toContain('2件目')
  })

  it('表示名は紹介の名前を優先し、無ければ会員の表示名', () => {
    expect(buildMatchMembersBlock([row('m1', {}, { display_name: 'たろう' })], new Set()).block).toContain('[m1] たろう')
  })

  it('長い答えは切って末尾に…を付ける', () => {
    const { block } = buildMatchMembersBlock([row('m1', { can_do: f('あ'.repeat(300)) })], new Set())
    expect(block).toContain(`できること: ${'あ'.repeat(200)}…`)
  })
})
