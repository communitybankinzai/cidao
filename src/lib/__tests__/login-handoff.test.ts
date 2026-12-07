import { describe, expect, it } from 'vitest'
import { generateHandoffCode, handoffHash, normalizeHandoffCode } from '../login-handoff'
import { formatHandoffCode } from '../login-handoff-format'

describe('login-handoff', () => {
  it('番号は数字6けた（先頭0も含む）', () => {
    for (let i = 0; i < 200; i++) expect(generateHandoffCode()).toMatch(/^\d{6}$/)
  })

  it('入力をそろえる：全角・空白・ハイフンを許し、6けた以外は拒む', () => {
    expect(normalizeHandoffCode('012345')).toBe('012345')
    expect(normalizeHandoffCode('０１２ ３４５')).toBe('012345')
    expect(normalizeHandoffCode('012-345')).toBe('012345')
    expect(normalizeHandoffCode('01234')).toBeNull()
    expect(normalizeHandoffCode('0123456')).toBeNull()
    expect(normalizeHandoffCode('01234a')).toBeNull()
    expect(normalizeHandoffCode('')).toBeNull()
  })

  it('HMAC は鍵で変わり、同じ入力なら同じ', () => {
    expect(handoffHash('123456', 'k1')).toBe(handoffHash('123456', 'k1'))
    expect(handoffHash('123456', 'k1')).not.toBe(handoffHash('123456', 'k2'))
    expect(handoffHash('123456', 'k1')).not.toBe(handoffHash('123457', 'k1'))
    expect(() => handoffHash('123456', '')).toThrow()
  })

  it('3けたずつ区切って見せる', () => {
    expect(formatHandoffCode('012345')).toBe('012 345')
  })
})
