import { describe, expect, it } from 'vitest'
import { GOMI_TOWNS } from '@/lib/gomi'
import { GOMI_TOWNS_KANA_ORDER, TOWN_KANA, foldKana, kanaRowLabel, searchTowns } from '@/lib/town-kana'

// 町名の50音順と、ひらがなで探す（2026-12-10 新井さんの声→事業主「はい」）
describe('town-kana', () => {
  it('ごみの日の町名すべてに読みがある', () => {
    for (const t of GOMI_TOWNS) expect(TOWN_KANA[t.town], t.town).toMatch(/^[ァ-ヶー]+$/)
    expect(GOMI_TOWNS_KANA_ORDER).toHaveLength(GOMI_TOWNS.length)
  })

  it('50音順に並ぶ（安食卜杭が先頭・若萩が最後）', () => {
    const order = GOMI_TOWNS_KANA_ORDER.map((t) => t.town)
    expect(order[0]).toBe('安食卜杭')
    expect(order.indexOf('高花')).toBeLessThan(order.indexOf('中央南'))
    expect(order.indexOf('小倉台')).toBeLessThan(order.indexOf('木下東'))
    expect(order[order.length - 1]).toBe('若萩')
  })

  it('ひらがな・カタカナ・濁点なしでも当たる', () => {
    expect(searchTowns('たかばな')).toContain('高花')
    expect(searchTowns('たかはな')).toContain('高花')
    expect(searchTowns('タカバナ')).toContain('高花')
    expect(searchTowns('きおろし')).toEqual(expect.arrayContaining(['木下（上町・下町・幸町）', '木下東', '木下南']))
    expect(searchTowns('もろと')).toEqual(['師戸'])
  })

  it('漢字の一部でも当たる', () => {
    expect(searchTowns('牧の')).toEqual(expect.arrayContaining(['牧の原', '牧の台', '牧の木戸']))
    expect(searchTowns('')).toEqual([])
  })

  it('行の見出し', () => {
    expect(kanaRowLabel('アイジマ')).toBe('あ行')
    expect(kanaRowLabel('ガクエン')).toBe('か行')
    expect(kanaRowLabel('ワカハギ')).toBe('わ行')
    expect(foldKana('ボックイ')).toBe('ほっくい')
  })
})
