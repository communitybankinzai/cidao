import { describe, expect, it } from 'vitest'
import { OUTSIDE_CHOICE, initialResidenceChoice, parseResidenceChoice } from '@/lib/residence-choice'

// 登録の「住んでいる町」の選び欄（2026-12-11 新井さんの意見→事業主決定A）
describe('residence-choice', () => {
  it('町名を選んだ人は市民、市外を選んだ人は関係人口', () => {
    expect(parseResidenceChoice('高花')).toEqual({ residency_type: 'citizen', town: '高花' })
    expect(parseResidenceChoice(OUTSIDE_CHOICE)).toEqual({ residency_type: 'related_population', town: null })
  })

  it('空・知らない町名・文字以外は null（今の記録を変えない）', () => {
    expect(parseResidenceChoice('')).toBeNull()
    expect(parseResidenceChoice('東京都千代田区')).toBeNull()
    expect(parseResidenceChoice(null)).toBeNull()
    expect(parseResidenceChoice(undefined)).toBeNull()
  })

  it('開いたときの値：登録済みの町名＞関係人口なら市外＞市民で町名なしは空', () => {
    expect(initialResidenceChoice('citizen', '牧の原')).toBe('牧の原')
    expect(initialResidenceChoice('related_population', '牧の原')).toBe('牧の原')
    expect(initialResidenceChoice('related_population', null)).toBe(OUTSIDE_CHOICE)
    expect(initialResidenceChoice('citizen', null)).toBe('')
    expect(initialResidenceChoice('citizen', '存在しない町')).toBe('')
  })
})
