import { describe, expect, it, vi } from 'vitest'
import { describeScanCap, fetchPromoSpentUsd, resolveScanCap, scanCapForPromoRatio } from '@/lib/promo-scan-throttle'

const ENV = { PROMO_MONTHLY_USD: '200', PROMO_GRANT_DAY: '15', ANTHROPIC_ADMIN_KEY: 'k' }
const NOW = new Date('2027-01-10T21:30:00Z')

function costFetch(usd: number) {
  return vi.fn(async () => new Response(JSON.stringify({ data: [{ results: [{ amount: String(usd * 100) }] }] }), { status: 200 })) as unknown as typeof fetch
}

describe('scanCapForPromoRatio', () => {
  it('6割までは設定どおり、そこから段階的に減らす', () => {
    expect(scanCapForPromoRatio(24, 0)).toBe(24)
    expect(scanCapForPromoRatio(24, 0.599)).toBe(24)
    expect(scanCapForPromoRatio(24, 0.6)).toBe(12)
    expect(scanCapForPromoRatio(24, 0.749)).toBe(12)
    expect(scanCapForPromoRatio(24, 0.75)).toBe(6)
    expect(scanCapForPromoRatio(24, 0.899)).toBe(6)
    expect(scanCapForPromoRatio(24, 0.9)).toBe(0)
    expect(scanCapForPromoRatio(24, 1.4)).toBe(0)
  })
  it('減らしても 0 にはしない段では最低 1 枚。おかしな値は設定どおり', () => {
    expect(scanCapForPromoRatio(3, 0.8)).toBe(1)
    expect(scanCapForPromoRatio(24, Number.NaN)).toBe(24)
    expect(scanCapForPromoRatio(24, -1)).toBe(24)
  })
})

describe('fetchPromoSpentUsd', () => {
  it('付与日から昨日までを聞き、セントをドルに直す', async () => {
    const f = costFetch(130)
    expect(await fetchPromoSpentUsd('k', new Date('2026-12-15T00:00:00Z'), NOW, f)).toBe(130)
    const url = String((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])
    expect(url).toContain('starting_at=2026-12-15')
    expect(url).toContain('ending_at=2027-01-10')
  })
  it('付与日の当日は、数字がまだ無いので聞かずに 0', async () => {
    const f = costFetch(999)
    expect(await fetchPromoSpentUsd('k', new Date('2027-01-15T00:00:00Z'), new Date('2027-01-15T21:30:00Z'), f)).toBe(0)
    expect(f).not.toHaveBeenCalled()
  })
})

describe('resolveScanCap', () => {
  it('使い具合に応じて枚数を決める', async () => {
    expect(await resolveScanCap(ENV, 24, { now: NOW, fetchImpl: costFetch(40) })).toMatchObject({ cap: 24, state: 'full', spentUsd: 40 })
    expect(await resolveScanCap(ENV, 24, { now: NOW, fetchImpl: costFetch(130) })).toMatchObject({ cap: 12, state: 'reduced' })
    expect(await resolveScanCap(ENV, 24, { now: NOW, fetchImpl: costFetch(160) })).toMatchObject({ cap: 6, state: 'reduced' })
    expect(await resolveScanCap(ENV, 24, { now: NOW, fetchImpl: costFetch(185) })).toMatchObject({ cap: 0, state: 'paused' })
  })
  it('設定なし・鍵なし・API の失敗では、設定どおりの枚数で動かす', async () => {
    expect(await resolveScanCap({}, 24, { now: NOW })).toMatchObject({ cap: 24, state: 'unknown' })
    expect(await resolveScanCap({ ...ENV, ANTHROPIC_ADMIN_KEY: '' }, 24, { now: NOW })).toMatchObject({ cap: 24, state: 'unknown' })
    const bad = vi.fn(async () => new Response('no', { status: 500 })) as unknown as typeof fetch
    expect(await resolveScanCap(ENV, 24, { now: NOW, fetchImpl: bad })).toMatchObject({ cap: 24, state: 'unknown' })
  })
})

describe('describeScanCap', () => {
  it('減らしたとき・休むときが1行で分かる', async () => {
    expect(describeScanCap(await resolveScanCap(ENV, 24, { now: NOW, fetchImpl: costFetch(130) }))).toContain('24→12 枚に減らす')
    expect(describeScanCap(await resolveScanCap(ENV, 24, { now: NOW, fetchImpl: costFetch(185) }))).toContain('休む')
  })
})
