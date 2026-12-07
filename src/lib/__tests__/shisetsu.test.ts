import { describe, expect, it } from 'vitest'
import { SHISETSU, SHISETSU_CATS, countByCat, shisetsuOf } from '@/lib/shisetsu'

// 施設マップのデータの検査（2026-12-07 に出典を5つに広げたため）
describe('shisetsu', () => {
  it('どの種類にも1件以上ある', () => {
    const c = countByCat()
    for (const cat of SHISETSU_CATS) expect(c[cat.key], cat.key).toBeGreaterThan(0)
  })

  it('id が重ならない', () => {
    expect(new Set(SHISETSU.map((s) => s.id)).size).toBe(SHISETSU.length)
  })

  it('位置が印西市のあたりに収まっている', () => {
    for (const s of SHISETSU) {
      expect(s.lat, s.name).toBeGreaterThan(35.72)
      expect(s.lat, s.name).toBeLessThan(35.9)
      expect(s.lon, s.name).toBeGreaterThan(140.03)
      expect(s.lon, s.name).toBeLessThan(140.3)
    }
  })

  it('名前と出典が空でない', () => {
    for (const s of SHISETSU) {
      expect(s.name.trim(), s.id).not.toBe('')
      expect(s.credit.trim(), s.id).not.toBe('')
    }
  })

  it('病院マップと食レポマップから来たものは、くわしく見る先を持つ', () => {
    expect(shisetsuOf('iryo').every((s) => s.url === '/hospitals')).toBe(true)
    expect(shisetsuOf('gourmet').every((s) => s.url.startsWith('https://'))).toBe(true)
  })
})
