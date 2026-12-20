import { describe, expect, it } from 'vitest'
import {
  bestOptionIds,
  cleanText,
  formatOptionLabel,
  optionsError,
  parseOptionLines,
  sanitizeAnswers,
  tally,
} from '../chousei'

describe('parseOptionLines', () => {
  it('1行に1つ・空行と重複を除く・空白をそろえる', () => {
    expect(parseOptionLines('12/24(水) 19:00〜\n\n  12/25(木)   10:00〜 \r\n12/24(水) 19:00〜')).toEqual([
      '12/24(水) 19:00〜',
      '12/25(木) 10:00〜',
    ])
  })
})

describe('optionsError', () => {
  it('0個・多すぎ・長すぎを止める', () => {
    expect(optionsError([])).toMatch(/1つ以上/)
    expect(optionsError(Array.from({ length: 31 }, (_, i) => `候補${i}`))).toMatch(/30個まで/)
    expect(optionsError(['あ'.repeat(61)])).toMatch(/60字まで/)
    expect(optionsError(['12/24'])).toBeNull()
  })
})

describe('formatOptionLabel', () => {
  it('曜日つきの文字にする', () => {
    expect(formatOptionLabel('2026-12-24', '19:00')).toBe('12/24(木) 19:00〜')
    expect(formatOptionLabel('2027-01-01')).toBe('1/1(金)')
    expect(formatOptionLabel('12/24')).toBeNull()
  })
})

describe('sanitizeAnswers', () => {
  it('その調整の候補と正しい答えだけ残す', () => {
    expect(sanitizeAnswers({ a: 'yes', b: 'maybe', c: 'no', x: 'yes', d: 'ok' }, ['a', 'b', 'c', 'd'])).toEqual({
      a: 'yes',
      b: 'maybe',
      c: 'no',
    })
  })
})

describe('tally / bestOptionIds', () => {
  const rs = [
    { answers: { a: 'yes', b: 'yes', c: 'no' } },
    { answers: { a: 'maybe', b: 'yes', c: 'yes' } },
    { answers: { a: 'yes', b: 'no' } },
  ]
  it('○△×を数え、○=2・△=1で点を付ける', () => {
    const t = tally(['a', 'b', 'c'], rs)
    expect(t).toEqual([
      { optionId: 'a', yes: 2, maybe: 1, no: 0, score: 5 },
      { optionId: 'b', yes: 2, maybe: 0, no: 1, score: 4 },
      { optionId: 'c', yes: 1, maybe: 0, no: 1, score: 2 },
    ])
    expect(bestOptionIds(t)).toEqual(['a'])
  })
  it('同点はすべて・○がなければ空', () => {
    expect(bestOptionIds(tally(['a', 'b'], [{ answers: { a: 'yes', b: 'yes' } }]))).toEqual(['a', 'b'])
    expect(bestOptionIds(tally(['a'], [{ answers: { a: 'maybe' } }]))).toEqual([])
    expect(bestOptionIds(tally(['a'], []))).toEqual([])
  })
})

describe('cleanText', () => {
  it('空は null（必須なら undefined）・長すぎは undefined', () => {
    expect(cleanText('  ', 10)).toBeNull()
    expect(cleanText('', 10, { required: true })).toBeUndefined()
    expect(cleanText('あ'.repeat(11), 10)).toBeUndefined()
    expect(cleanText(' 山田 ', 10, { required: true })).toBe('山田')
  })
})
