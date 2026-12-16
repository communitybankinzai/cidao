// URL だけの食レポを、アカウント名から読む（2026-12-16）
import { describe, expect, it } from 'vitest'
import { instagramShortcode } from '@/lib/gourmet'
import { findInstagramPost } from '@/lib/gourmet-url-lookup'

describe('instagramShortcode', () => {
  it('リール・投稿・アカウント名つき・追跡パラメータつきから記号を取る', () => {
    expect(instagramShortcode('https://www.instagram.com/reel/DhAUYwUS_NB/')).toBe('DhAUYwUS_NB')
    expect(instagramShortcode('https://www.instagram.com/p/C9abc-12_x/?igsh=xyz')).toBe('C9abc-12_x')
    expect(instagramShortcode('https://instagram.com/someone/p/C9abc12/')).toBe('C9abc12')
    expect(instagramShortcode('https://www.instagram.com/reels/DhAUYwUS_NB')).toBe('DhAUYwUS_NB')
  })
  it('Instagram 以外・投稿でない URL は null', () => {
    expect(instagramShortcode('https://www.threads.com/@a/post/DhAUYwUS_NB')).toBeNull()
    expect(instagramShortcode('https://www.instagram.com/someone/')).toBeNull()
    expect(instagramShortcode('not a url')).toBeNull()
  })
})

const okFetch = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
const args = { igUserId: '1', token: 't', username: 'foodie', shortcode: 'DhAUYwUS_NB' }

describe('findInstagramPost', () => {
  it('最近の投稿から同じ記号の投稿を見つけ、本文を返す', async () => {
    const r = await findInstagramPost(okFetch({ business_discovery: { media: { data: [
      { caption: '別の投稿', permalink: 'https://www.instagram.com/p/AAAAAAA/', timestamp: '2026-12-15T01:00:00+0000' },
      { caption: '印西のラーメン屋さん', permalink: 'https://www.instagram.com/reel/DhAUYwUS_NB/', timestamp: '2026-12-16T03:00:00+0000' },
    ] } } }), args)
    expect(r).toEqual({ ok: true, post: { caption: '印西のラーメン屋さん', timestamp: '2026-12-16T03:00:00+0000', permalink: 'https://www.instagram.com/reel/DhAUYwUS_NB/' } })
  })
  it('最近の投稿に無ければ not_in_recent', async () => {
    const r = await findInstagramPost(okFetch({ business_discovery: { media: { data: [{ caption: 'x', permalink: 'https://www.instagram.com/p/AAAAAAA/' }] } } }), args)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('not_in_recent')
  })
  it('個人のアカウント（見つからない）は not_business', async () => {
    const r = await findInstagramPost(okFetch({ error: { code: 110, message: 'Invalid user id' } }, 400), args)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('not_business')
  })
  it('権限が無ければ permission', async () => {
    const r = await findInstagramPost(okFetch({ error: { code: 10, message: '(#10) need permission' } }, 400), args)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('permission')
  })
  it('本文が空なら no_caption', async () => {
    const r = await findInstagramPost(okFetch({ business_discovery: { media: { data: [{ caption: '  ', permalink: 'https://www.instagram.com/reel/DhAUYwUS_NB/' }] } } }), args)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('no_caption')
  })
})
