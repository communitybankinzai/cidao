import { describe, expect, it } from 'vitest'
import { kosodateColumns, kosodateInitialInput } from '../kosodate'
import { parsePlaceTag, placeTagLabel } from '../senior-place'

describe('子育て（親向け）の目印', () => {
  it('?tag=kosodate を通し、子どもの居場所とは別に扱う', () => {
    expect(parsePlaceTag('kosodate')).toBe('kosodate')
    expect(placeTagLabel('kosodate')).toBe('子育て（親向け）')
  })
  it('人が選んだときだけ列を返す', () => {
    expect(kosodateColumns('yes')).toEqual({ kosodate: true, kosodate_checked: true })
    expect(kosodateColumns('none')).toEqual({ kosodate: false, kosodate_checked: true })
    expect(kosodateColumns('')).toEqual({})
  })
  it('編集画面の初期値', () => {
    expect(kosodateInitialInput({ kosodate: true, kosodate_checked: true })).toBe('yes')
    expect(kosodateInitialInput({ kosodate: false, kosodate_checked: true })).toBe('none')
    expect(kosodateInitialInput({ kosodate: true, kosodate_checked: false })).toBe('')
  })
})
