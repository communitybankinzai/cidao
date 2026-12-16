// URL だけの食レポを、アカウント名から読む（2026-12-16）
import { describe, expect, it } from 'vitest'
import { instagramShortcode } from '@/lib/gourmet'
import { findInstagramPost, searchPosters } from '@/lib/gourmet-url-lookup'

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

// アカウントごとに返事を変える偽の fetch（呼ばれた順も記録する）
const byUser = (map: Record<string, unknown>, calls: string[]) => (async (input: string | URL) => {
  const u = /business_discovery\.username\(([^)]+)\)/.exec(decodeURIComponent(String(input)))?.[1] ?? ''
  calls.push(u)
  const body = map[u] ?? { error: { code: 110, message: 'Invalid user id' } }
  return new Response(JSON.stringify(body), { status: 'error' in (body as object) ? 400 : 200 })
}) as unknown as typeof fetch

describe('searchPosters', () => {
  const hitBody = { business_discovery: { media: { data: [{ caption: 'ラーメン', permalink: 'https://www.instagram.com/reel/DhAUYwUS_NB/' }] } } }
  const missBody = { business_discovery: { media: { data: [] } } }
  it('並べた中から投稿のあるアカウントを見つけ、見つかった組で止める', async () => {
    const calls: string[] = []
    const names = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'hit', 'a8', 'a9', 'a10', 'a11', 'a12']
    const map: Record<string, unknown> = Object.fromEntries(names.map((n) => [n, missBody]))
    map.hit = hitBody
    const r = await searchPosters(byUser(map, calls), { igUserId: '1', token: 't', usernames: names, shortcode: 'DhAUYwUS_NB' })
    expect(r?.username).toBe('hit')
    expect(r?.post.caption).toBe('ラーメン')
    expect(calls).toHaveLength(10) // 5件ずつ2組目で見つかり、3組目は呼ばない
  })
  it('どこにも無ければ null（個人のアカウントは飛ばして続ける）', async () => {
    const calls: string[] = []
    const r = await searchPosters(byUser({ a: missBody, b: missBody }, calls), { igUserId: '1', token: 't', usernames: ['a', 'b', 'c'], shortcode: 'DhAUYwUS_NB' })
    expect(r).toBeNull()
    expect(calls).toHaveLength(3)
  })
  it('鍵の権限が無ければ、次の組に進まず止める', async () => {
    const calls: string[] = []
    const denied = { error: { code: 10, message: '(#10) need permission' } }
    const names = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']
    const r = await searchPosters(byUser(Object.fromEntries(names.map((n) => [n, denied])), calls), { igUserId: '1', token: 't', usernames: names, shortcode: 'DhAUYwUS_NB' })
    expect(r).toBeNull()
    expect(calls).toHaveLength(5)
  })
})
