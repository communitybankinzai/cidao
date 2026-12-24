import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { carrierAlertNotice, carrierAlertToken, normalizeMobileCarriers, verifyCarrierAlertToken } from '@/lib/mobile-carriers'

const sendWebPushToMany = vi.fn()
vi.mock('@/lib/push', () => ({ sendWebPushToMany: (input: unknown) => sendWebPushToMany(input) }))

// Supabase の代わり。members は「docomo を選んだ2人」、購読があるのは m1 だけ
const log = new Set<string>()
const members = [{ id: 'm1', carriers: ['docomo'] }, { id: 'm2', carriers: ['docomo', 'au'] }, { id: 'm3', carriers: [] as string[] }]
const subs = [{ member_id: 'm1' }, { member_id: 'm1' }, { member_id: 'm3' }]
function fakeAdmin() {
  return {
    from(table: string) {
      if (table === 'members') {
        let carrier = ''
        const q = {
          select: () => q,
          contains: (_c: string, v: string[]) => ((carrier = v[0]), q),
          is: () => q,
          order: () => q,
          range: async () => ({ data: members.filter((m) => m.carriers.includes(carrier)).map((m) => ({ id: m.id })), error: null }),
        }
        return q
      }
      if (table === 'push_subscriptions') {
        return { select: () => ({ in: async (_c: string, ids: string[]) => ({ data: subs.filter((s) => ids.includes(s.member_id)), error: null }) }) }
      }
      return {
        insert: async (row: { event_id: string }) => {
          if (log.has(row.event_id)) return { error: { code: '23505', message: 'duplicate' } }
          log.add(row.event_id)
          return { error: null }
        },
        update: () => ({ eq: async () => ({ error: null }) }),
        delete: () => ({ eq: async (_c: string, id: string) => (log.delete(id), { error: null }) }),
      }
    },
  }
}
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => fakeAdmin() }))

const KEY = 'test-service-key'
const EVENT = 'docomo-202612241230'
async function call(body: unknown, token: string | null = carrierAlertToken(KEY)) {
  const { POST } = await import('@/app/api/disaster/carrier-alert/route')
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers['x-carrier-alert-key'] = token
  const res = await POST(new Request('https://example.test/api/disaster/carrier-alert', { method: 'POST', headers, body: JSON.stringify(body) }))
  return { status: res.status, json: await res.json() }
}

beforeEach(() => {
  log.clear()
  sendWebPushToMany.mockReset().mockResolvedValue(2)
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', KEY)
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'pub')
  vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
})
afterEach(() => vi.unstubAllEnvs())

describe('携帯会社の選び方と文面', () => {
  it('知らない値と重複を落として決まった順にする', () => {
    expect(normalizeMobileCarriers(['rakuten', 'x', 'docomo', 'docomo'])).toEqual(['docomo', 'rakuten'])
    expect(normalizeMobileCarriers(undefined)).toEqual([])
  })
  it('合言葉は鍵から作った値だけを通す', () => {
    expect(verifyCarrierAlertToken(KEY, carrierAlertToken(KEY))).toBe(true)
    expect(verifyCarrierAlertToken(KEY, carrierAlertToken('other'))).toBe(false)
    expect(verifyCarrierAlertToken(KEY, null)).toBe(false)
  })
  it('報道だけなら「報道」、公式があれば「発表」', () => {
    expect(carrierAlertNotice('docomo', 'news').title).toBe('ドコモで通信障害の報道があります')
    expect(carrierAlertNotice('au', 'official').title).toBe('auで通信障害の発表があります')
    expect(carrierAlertNotice('au', 'both').url).toContain('inzai-disaster-map/?mode=cyber')
  })
})

describe('POST /api/disaster/carrier-alert', () => {
  it('合言葉が違えば 401', async () => {
    expect((await call({ carrier: 'docomo', eventId: EVENT }, 'wrong')).status).toBe(401)
    expect((await call({ carrier: 'docomo', eventId: EVENT }, null)).status).toBe(401)
    expect(sendWebPushToMany).not.toHaveBeenCalled()
  })
  it('会社と eventId が合わなければ 400', async () => {
    expect((await call({ carrier: 'au', eventId: EVENT })).status).toBe(400)
    expect((await call({ carrier: 'x', eventId: EVENT })).status).toBe(400)
  })
  it('dryRun は人数だけ返し、送らず記録もしない', async () => {
    expect((await call({ carrier: 'docomo', eventId: EVENT, dryRun: true })).json).toEqual({ dryRun: true, recipients: 1 })
    expect(sendWebPushToMany).not.toHaveBeenCalled()
    expect(log.size).toBe(0)
  })
  it('選んでいて購読のある人にだけ、同じ出来事は1回だけ送る', async () => {
    const first = await call({ carrier: 'docomo', eventId: EVENT, basis: 'news' })
    expect(first.json).toEqual({ recipients: 1, devices: 2 })
    expect(sendWebPushToMany).toHaveBeenCalledWith(expect.objectContaining({ recipientIds: ['m1'], title: 'ドコモで通信障害の報道があります' }))
    expect((await call({ carrier: 'docomo', eventId: EVENT })).json).toEqual({ skipped: 'already_sent' })
    expect(sendWebPushToMany).toHaveBeenCalledTimes(1)
  })
  it('6時間より前に見つけた出来事は送らない', async () => {
    const old = new Date(Date.now() - 7 * 3600_000).toISOString()
    expect((await call({ carrier: 'docomo', eventId: EVENT, firstSeenAt: old })).json).toEqual({ skipped: 'stale' })
    expect(sendWebPushToMany).not.toHaveBeenCalled()
  })
  it('1台にも届かなければ記録を消して、次の回に試せるようにする', async () => {
    sendWebPushToMany.mockResolvedValue(0)
    expect((await call({ carrier: 'docomo', eventId: EVENT })).status).toBe(502)
    expect(log.size).toBe(0)
  })
})

describe('POST /api/disaster/carrier-watch', () => {
  const run = async (auth?: string) => {
    const { POST } = await import('@/app/api/disaster/carrier-watch/route')
    return POST(new Request('https://example.test/api/disaster/carrier-watch', { method: 'POST', headers: auth ? { authorization: auth } : {} }))
  }
  afterEach(() => vi.unstubAllGlobals())

  it('合言葉が無ければ起動しない', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    vi.stubEnv('CRON_SECRET', 's')
    expect((await run()).status).toBe(401)
    expect(f).not.toHaveBeenCalled()
  })
  it('cbi-site の取り込みを起動する', async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', f)
    vi.stubEnv('CRON_SECRET', 's')
    vi.stubEnv('GITHUB_DISPATCH_TOKEN', 't')
    expect((await run('Bearer s')).status).toBe(200)
    expect(f.mock.calls[0][0]).toBe('https://api.github.com/repos/communitybankinzai/cbi-site/dispatches')
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ event_type: 'carrier-watch' })
  })
})
