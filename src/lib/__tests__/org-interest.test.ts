import { describe, expect, it } from 'vitest'
import { acceptsInterest, canAcceptJoin, interestPrompt, joinAcceptanceLabel } from '../org-interest'
import { PLACEHOLDER_REPRESENTATIVE_ID } from '../org-placeholder'

const REP = '11111111-1111-4111-8111-111111111111'

describe('interestPrompt（団体ページの申し出の欄・2026-12-20）', () => {
  it('代表者が本登録していない団体は、募集の状況に関係なく出さない', () => {
    for (const s of ['unknown', 'open', null]) {
      expect(interestPrompt(s, PLACEHOLDER_REPRESENTATIVE_ID)).toBeNull()
      expect(interestPrompt(s, null)).toBeNull()
    }
  })
  it('「募集していない」「紹介・招待のみ」は出さない', () => {
    expect(interestPrompt('closed', REP)).toBeNull()
    expect(interestPrompt('invitation_only', REP)).toBeNull()
  })
  it('「募集しています」は「募集中」を選んだ団体だけ', () => {
    expect(interestPrompt('open', REP)?.title).toBe('この団体で活動したい人を募集しています')
  })
  it('募集の状況が未設定なら、募集しているとは書かない', () => {
    for (const s of ['unknown', null, undefined]) {
      const p = interestPrompt(s, REP)
      expect(p?.title).toBe('この団体の活動に関心がある方へ')
      expect(p?.title).not.toContain('募集')
    }
  })
  it('「この団体に参加する」は代表者のいる団体だけ（canAcceptJoin）', () => {
    expect(canAcceptJoin(REP)).toBe(true)
    expect(canAcceptJoin(PLACEHOLDER_REPRESENTATIVE_ID)).toBe(false)
    expect(canAcceptJoin(null)).toBe(false)
  })
  it('AI に渡す参加受付の札', () => {
    expect(joinAcceptanceLabel('open', PLACEHOLDER_REPRESENTATIVE_ID)).toBe('受付なし（代表者未登録）')
    expect(joinAcceptanceLabel('closed', REP)).toBe('受付なし（募集していない）')
    expect(joinAcceptanceLabel('invitation_only', REP)).toBe('受付なし（募集していない）')
    expect(joinAcceptanceLabel('open', REP)).toBe('募集中')
    expect(joinAcceptanceLabel('unknown', REP)).toBe('受付あり（募集の状況は未設定）')
  })
  it('acceptsInterest は欄を出す団体だけ true', () => {
    expect(acceptsInterest('unknown', REP)).toBe(true)
    expect(acceptsInterest('unknown', PLACEHOLDER_REPRESENTATIVE_ID)).toBe(false)
    expect(acceptsInterest('closed', REP)).toBe(false)
  })
})
