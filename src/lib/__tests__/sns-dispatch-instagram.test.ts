import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { postToMedium, type SnsCredentials } from '../sns-dispatch'

const creds = { threads: null, facebook: null, instagram: { user_id: 'u', access_token: 't' } } as SnsCredentials
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 })

// 準備完了までに status を何回返すか（Infinity なら終わらない）
function stub(pendingCount: number) {
  let polls = 0
  const publish = vi.fn(() => json({ id: 'posted' }))
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    if (u.endsWith('/media_publish')) return publish()
    if (u.endsWith('/media')) return json({ id: 'c1' })
    return json({ status_code: polls++ < pendingCount ? 'IN_PROGRESS' : 'FINISHED' })
  }))
  return publish
}

async function post() {
  const p = postToMedium('instagram', '本文', creds, { imageUrl: 'https://example.com/a.jpg' })
  await vi.runAllTimersAsync()
  return p
}

describe('Instagram の投稿', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('画像の準備が長引いても、終わるまで待ってから公開する', async () => {
    const publish = stub(12)
    expect(await post()).toEqual({ status: 'success', posted_id: 'posted' })
    expect(publish).toHaveBeenCalledTimes(1)
  })

  it('準備が終わらないときは公開せず、理由を残す', async () => {
    const publish = stub(Infinity)
    const r = await post()
    expect(r.status).toBe('failed')
    expect(publish).not.toHaveBeenCalled()
  })
})
