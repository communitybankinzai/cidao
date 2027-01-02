import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/cron/cost-alert/route'
import {
  buildPromoAlertLines,
  buildPromoGrantCheckLines,
  evaluatePromo,
  promoCycleStart,
  readPromoConfig,
  type PromoConfig,
} from '@/lib/cost-alert-promo'

const CFG: PromoConfig = { monthlyUsd: 200, grantDay: 15, alertSpentUsd: 150 }

describe('readPromoConfig', () => {
  it('どちらも未設定なら not_configured（既存の動きを変えない）', () => {
    expect(readPromoConfig({})).toEqual({ status: 'not_configured' })
    expect(readPromoConfig({ PROMO_MONTHLY_USD: ' ', PROMO_GRANT_DAY: '' })).toEqual({ status: 'not_configured' })
  })

  it('片方だけなら invalid（黙って無効にしない）', () => {
    expect(readPromoConfig({ PROMO_MONTHLY_USD: '200' }).status).toBe('invalid')
    expect(readPromoConfig({ PROMO_GRANT_DAY: '15' }).status).toBe('invalid')
  })

  it('警告ラインの既定は無料分の 75%', () => {
    expect(readPromoConfig({ PROMO_MONTHLY_USD: '200', PROMO_GRANT_DAY: '15' })).toEqual({ status: 'ok', config: CFG })
  })

  it('おかしな値は invalid', () => {
    expect(readPromoConfig({ PROMO_MONTHLY_USD: '0', PROMO_GRANT_DAY: '15' }).status).toBe('invalid')
    expect(readPromoConfig({ PROMO_MONTHLY_USD: 'abc', PROMO_GRANT_DAY: '15' }).status).toBe('invalid')
    expect(readPromoConfig({ PROMO_MONTHLY_USD: '200', PROMO_GRANT_DAY: '31' }).status).toBe('invalid')
    expect(readPromoConfig({ PROMO_MONTHLY_USD: '200', PROMO_GRANT_DAY: '1.5' }).status).toBe('invalid')
    expect(
      readPromoConfig({ PROMO_MONTHLY_USD: '200', PROMO_GRANT_DAY: '15', PROMO_ALERT_SPENT_USD: '250' }).status,
    ).toBe('invalid')
  })
})

describe('promoCycleStart / evaluatePromo', () => {
  it('付与日より前の日は、前の月の付与日から数える（年またぎも）', () => {
    expect(promoCycleStart(15, new Date('2027-01-01T22:00:00Z')).toISOString()).toBe('2026-12-15T00:00:00.000Z')
    expect(promoCycleStart(15, new Date('2027-01-14T22:00:00Z')).toISOString()).toBe('2026-12-15T00:00:00.000Z')
  })

  it('付与日の当日からは、その日から数える', () => {
    expect(promoCycleStart(15, new Date('2027-01-15T22:00:00Z')).toISOString()).toBe('2027-01-15T00:00:00.000Z')
  })

  it('警告ライン未満は静か、以上で警告。次の付与日も出る', () => {
    const now = new Date('2027-01-01T22:00:00Z')
    const quiet = evaluatePromo(CFG, 9.69, now)
    expect(quiet).toMatchObject({ overAlert: false, grantDayToday: false })
    expect(quiet.remainingUsd).toBeCloseTo(190.31)
    expect(quiet.nextGrant.toISOString()).toBe('2027-01-15T00:00:00.000Z')
    expect(evaluatePromo(CFG, 150, now).overAlert).toBe(true)
  })

  it('付与日の当日だけ grantDayToday', () => {
    expect(evaluatePromo(CFG, 0, new Date('2027-01-15T22:00:00Z')).grantDayToday).toBe(true)
    expect(evaluatePromo(CFG, 0, new Date('2027-01-16T22:00:00Z')).grantDayToday).toBe(false)
  })
})

describe('メールの本文', () => {
  it('警告には消費・警告ライン・次の付与日が入り、使い切ったときは一言足す', () => {
    const now = new Date('2027-01-10T22:00:00Z')
    const a = buildPromoAlertLines(CFG, evaluatePromo(CFG, 160, now)).join('\n')
    expect(a).toContain('$160.00')
    expect(a).toContain('$150.00')
    expect(a).toContain('2027-01-15')
    expect(a).not.toContain('使い切った')
    expect(buildPromoAlertLines(CFG, evaluatePromo(CFG, 210, now)).join('\n')).toContain('使い切った')
  })

  it('月に1回の確認の知らせ', () => {
    expect(buildPromoGrantCheckLines(CFG).join('\n')).toContain('月に1回')
  })
})

// ---- 入口（GET）を通した確認 ----

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function costOf(cents: number) {
  return { data: [{ starting_at: '2026-12-20T00:00:00Z', results: [{ amount: String(cents), model: 'm', token_type: 't' }] }] }
}

let calls: string[]

function stubFetch(handler: (path: string) => Response) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const u = new URL(String(input))
      calls.push(u.pathname)
      return handler(u.pathname)
    }),
  )
}

async function callCron() {
  const res = await GET(new Request('http://localhost/api/cron/cost-alert', { headers: { authorization: 'Bearer s3cret' } }))
  return (await res.json()) as { promo: Record<string, unknown>; remaining_usd: unknown; alerted: boolean }
}

describe('cost-alert: 毎月の無料分', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-01T22:00:00Z'))
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.stubEnv('ANTHROPIC_ADMIN_KEY', 'sk-ant-admin01-test')
    for (const k of [
      'SHARED_CREDIT_BASELINE_USD',
      'SHARED_CREDIT_BASELINE_AT',
      'PROMO_ALERT_SPENT_USD',
      'RESEND_API_KEY',
      'MAIL_FROM',
      'COST_ALERT_TO',
    ]) {
      vi.stubEnv(k, '')
    }
    // CiDAO 分の判定は、設定が残っていても止まることを確かめるため、マイナスになる値を入れておく
    vi.stubEnv('CREDIT_BASELINE_USD', '16.70')
    vi.stubEnv('CREDIT_BASELINE_AT', '2026-10-11T00:00:00Z')
    vi.stubEnv('PROMO_MONTHLY_USD', '200')
    vi.stubEnv('PROMO_GRANT_DAY', '15')
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('無料分に余裕があれば警告しない。CiDAO 分の引き算はしない（キー別の使用量を取りに行かない）', async () => {
    stubFetch((p) => (p.endsWith('/cost_report') ? json(costOf(969)) : json({ data: [] })))
    const body = await callCron()
    expect(body.promo).toMatchObject({
      status: 'ok',
      cycle_start: '2026-12-15',
      next_grant: '2027-01-15',
      spent_usd: 9.69,
      remaining_usd: 190.31,
      over_alert: false,
    })
    expect(body.remaining_usd).toBeNull()
    expect(body.alerted).toBe(false)
    expect(calls.some((p) => p.endsWith('/usage_report/messages'))).toBe(false)
  })

  it('無料分の 75% 以上を使ったら警告する', async () => {
    stubFetch((p) => (p.endsWith('/cost_report') ? json(costOf(15500)) : json({ data: [] })))
    const body = await callCron()
    expect(body.promo).toMatchObject({ spent_usd: 155, over_alert: true })
    expect(body.alerted).toBe(true)
  })

  it('付与日の当日は、月に1回の確認の知らせを出す', async () => {
    vi.setSystemTime(new Date('2027-01-15T22:00:00Z'))
    stubFetch((p) => (p.endsWith('/cost_report') ? json(costOf(0)) : json({ data: [] })))
    const body = await callCron()
    expect(body.promo).toMatchObject({ cycle_start: '2027-01-15', grant_day_today: true, over_alert: false })
    expect(body.alerted).toBe(true)
  })

  it('設定が壊れているときは警告に出し、CiDAO 分の判定に戻す', async () => {
    vi.stubEnv('PROMO_GRANT_DAY', '')
    vi.stubEnv('CREDIT_BASELINE_USD', '')
    vi.stubEnv('CREDIT_BASELINE_AT', '')
    stubFetch(() => json({ data: [] }))
    const body = await callCron()
    expect(body.promo.status).toBe('invalid')
    expect(body.alerted).toBe(true)
  })

  it('費用の取得に失敗したら、失敗を警告に出す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubFetch((p) => (p.endsWith('/cost_report') ? json({ error: 'x' }, 500) : json({ data: [] })))
    const body = await callCron()
    expect(body.promo).toEqual({ status: 'error' })
    expect(body.alerted).toBe(true)
  })
})
