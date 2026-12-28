import { describe, expect, it } from 'vitest'
import { generateSnsContent, type SnsTarget } from '../sns-template'

const target = (poster_name: string): SnsTarget => ({
  target_type: 'freefree', target_id: 'x', title: '出店者募集', body: '本文', category: 'event',
  location: '牧の原モア北口広場 ほか', poster_name, end_date: '2027-01-22',
})
const now = Date.parse('2026-12-28T11:30:00+09:00')

describe('掲示板のSNS紹介文（掲載者の名乗り）', () => {
  it.each(['threads', 'facebook', 'instagram', 'x'] as const)('CBI 自身の掲載は「お知らせ」と書く（%s）', (m) => {
    const s = generateSnsContent(target('CBI（Community Bank Inzai）'), m, now)
    expect(s).toContain('CBIからのお知らせです。')
    expect(s).not.toContain('応援しています。')
  })
  it('ほかの団体は、これまでどおり名指しで応援する', () => {
    expect(generateSnsContent(target('いんざい落語愛好会'), 'threads', now)).toContain('CBIは、いんざい落語愛好会さんの地域での活動を応援しています。')
    expect(generateSnsContent(target('CBIS合唱団'), 'threads', now)).toContain('CBIS合唱団さん')
  })
})
