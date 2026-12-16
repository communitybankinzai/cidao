// URL だけで送られた食レポ（gourmet_candidates・source=form）を、投稿者のアカウント名から読む（2026-12-16 事業主決定 A）。
//
// Instagram の URL だけでは本文を読めない（URL から読む oEmbed は Meta の審査が要る・12-16 に (#10) で断られた）。
// アカウント名が分かれば、巡回と同じ business_discovery でそのアカウントの最近の投稿を読み、同じ投稿を探して本文を AI で読む。
// アカウント名が無ければ、これまで食レポを出したアカウントと巡回中の食レポ用アカウント（最大20）から探す（12-16 事業主決定 A）。
//   - 読めるのはビジネス／クリエイターのアカウントだけ（個人のアカウントは読めない）
//   - さかのぼれるのは最近の LOOKUP_LIMIT 件まで
//   - AI の回数は巡回と同じ1日の上限に数える（purpose も巡回と同じ）
//   - 本文は保存しない（caption_hash だけ）。結果は候補のお店を差し替えるだけで、公開は運営の承認のあと

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { anthropicClient, needsWorkspaceHeader } from '@/lib/disaster-sns-road-ai'
import { estimateCost, unavailableCost } from '@/lib/ai/pricing'
import { recordApiUsage } from '@/lib/talent-bank/usage'
import { GOURMET_CRAWL_MODEL, GOURMET_CRAWL_PURPOSE, buildCandidateShops, captionHash, extractGourmet } from '@/lib/gourmet-crawl'
import { gourmetAiRemaining, loadShops } from '@/lib/gourmet-crawl-run'
import type { StoredShop } from '@/lib/gourmet-candidates'
import { instagramShortcode } from '@/lib/gourmet'

const GRAPH_BASE = 'https://graph.facebook.com/v22.0'
export const LOOKUP_LIMIT = 50

export { instagramShortcode }

export type FoundPost = { caption: string; timestamp: string | null; permalink: string }
export type FindResult =
  | { ok: true; post: FoundPost }
  | { ok: false; reason: 'not_business' | 'not_in_recent' | 'no_caption' | 'permission' | 'error'; message: string }

/** アカウントの最近の投稿から、同じ記号の投稿を探す（1回の呼び出し） */
export async function findInstagramPost(
  fetchFn: typeof fetch,
  args: { igUserId: string; token: string; username: string; shortcode: string; limit?: number; timeoutMs?: number },
): Promise<FindResult> {
  const limit = args.limit ?? LOOKUP_LIMIT
  const fields = `business_discovery.username(${args.username}){media.limit(${limit}){caption,permalink,timestamp}}`
  const params = new URLSearchParams({ fields, access_token: args.token })
  let payload: Record<string, unknown> = {}
  let status = 0
  try {
    const res = await fetchFn(`${GRAPH_BASE}/${encodeURIComponent(args.igUserId)}?${params}`, {
      headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(args.timeoutMs ?? 20_000),
    })
    status = res.status
    payload = ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown>
  } catch (e) {
    return { ok: false, reason: 'error', message: `Instagram に届かなかった（${e instanceof Error ? e.message : String(e)}）` }
  }
  const err = (payload.error ?? null) as { code?: number; message?: string } | null
  if (status !== 200 || err) {
    const msg = String(err?.message ?? '')
    if (Number(err?.code) === 10) return { ok: false, reason: 'permission', message: '検索用の鍵に権限が無い（/admin/sns で登録し直す）' }
    if (/not found|does not exist|invalid user|cannot be found|Invalid parameter/i.test(msg)) {
      return { ok: false, reason: 'not_business', message: `@${args.username} は見つからないか、個人のアカウント（ビジネス／クリエイターでないと読めない）` }
    }
    return { ok: false, reason: 'error', message: msg.slice(0, 160) || `Instagram の応答 ${status}` }
  }
  const media = (((payload.business_discovery as Record<string, unknown> | undefined)?.media as { data?: unknown[] } | undefined)?.data ?? []) as Array<Record<string, unknown>>
  const hit = media.find((m) => instagramShortcode(String(m.permalink ?? '')) === args.shortcode)
  if (!hit) return { ok: false, reason: 'not_in_recent', message: `@${args.username} の最近の ${limit} 件に、この投稿がない（別のアカウントか、古い投稿）` }
  const caption = String(hit.caption ?? '').trim()
  if (!caption) return { ok: false, reason: 'no_caption', message: '投稿は見つかったが、本文がない' }
  return { ok: true, post: { caption, timestamp: hit.timestamp ? String(hit.timestamp) : null, permalink: String(hit.permalink ?? '') } }
}

export type LookupResult = { ok: boolean; message: string; shops: number }

export const KNOWN_POSTERS_LIMIT = 20
const SEARCH_CONCURRENCY = 5

/**
 * アカウント名が分からないときに探す先：これまで食レポを地図に出した Instagram のアカウント（件数の多い順）と、
 * 巡回中の食レポ用アカウント。重ねず最大 limit 件（2026-12-16 事業主決定 A）
 */
export async function knownInstagramPosters(db: SupabaseClient, limit = KNOWN_POSTERS_LIMIT): Promise<string[]> {
  const { data: reports } = await db.from('gourmet_reports').select('author_handle')
    .eq('platform', 'instagram').eq('hidden', false).not('author_handle', 'is', null).limit(5000)
  const counts = new Map<string, number>()
  for (const r of (reports ?? []) as Array<{ author_handle: string | null }>) {
    const h = String(r.author_handle ?? '').trim().replace(/^@/, '').toLowerCase()
    if (/^[a-z0-9._]{1,30}$/.test(h)) counts.set(h, (counts.get(h) ?? 0) + 1)
  }
  const { data: monitored } = await db.from('sns_monitor_accounts').select('username').eq('use_gourmet', true)
  for (const m of (monitored ?? []) as Array<{ username: string | null }>) {
    const h = String(m.username ?? '').trim().replace(/^@/, '').toLowerCase()
    if (/^[a-z0-9._]{1,30}$/.test(h) && !counts.has(h)) counts.set(h, 0)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([h]) => h)
}

/** 並べたアカウントの最近の投稿から、同じ投稿を探す（SEARCH_CONCURRENCY ずつ・見つかったら止める） */
export async function searchPosters(
  fetchFn: typeof fetch,
  args: { igUserId: string; token: string; usernames: string[]; shortcode: string },
): Promise<{ username: string; post: FoundPost } | null> {
  for (let i = 0; i < args.usernames.length; i += SEARCH_CONCURRENCY) {
    const batch = args.usernames.slice(i, i + SEARCH_CONCURRENCY)
    const results = await Promise.all(batch.map((username) => findInstagramPost(fetchFn, { igUserId: args.igUserId, token: args.token, username, shortcode: args.shortcode })))
    const k = results.findIndex((r) => r.ok)
    if (k >= 0) return { username: batch[k], post: (results[k] as { ok: true; post: FoundPost }).post }
    if (results.some((r) => !r.ok && r.reason === 'permission')) return null // 鍵の権限が無ければ、続けても読めない
  }
  return null
}

/**
 * URL だけの食レポの候補を読んで、お店の候補を差し替える。
 * アカウント名があればそのアカウントを、無ければ（空）これまでの投稿者から探す。
 * 運営がもう決めたお店がある候補・Instagram 以外・処理済みの候補は触らない。
 */
export async function lookupFormCandidate(
  db: SupabaseClient,
  candidateId: string,
  usernameRaw: string | null,
  opts: { memberId: string; fetchFn?: typeof fetch },
): Promise<LookupResult> {
  const given = (usernameRaw ?? '').trim().replace(/^@/, '')
  if (given && !/^[A-Za-z0-9._]{1,30}$/.test(given)) return { ok: false, message: 'アカウント名の形が正しくありません（英数字・ピリオド・下線）', shops: 0 }
  const { data: c, error } = await db.from('gourmet_candidates')
    .select('id, source, platform, post_url, status, shops').eq('id', candidateId).maybeSingle()
  if (error || !c) return { ok: false, message: '候補が見つかりません', shops: 0 }
  if (c.source !== 'form') return { ok: false, message: 'URL だけで送られた食レポだけ読めます', shops: 0 }
  if (c.status !== 'pending') return { ok: false, message: 'この候補はもう処理済みです', shops: 0 }
  if (((c.shops ?? []) as StoredShop[]).some((s) => s.decision)) return { ok: false, message: 'もう承認・却下したお店があるので、読み直せません', shops: 0 }
  const shortcode = c.platform === 'instagram' ? instagramShortcode(String(c.post_url)) : null
  if (!shortcode) return { ok: false, message: 'Instagram の投稿だけ読めます', shops: 0 }

  const { remaining, limit } = await gourmetAiRemaining(db)
  if (remaining === 0) return { ok: false, message: `今日の AI の上限（${limit} 回）に達しました。明日もう一度押してください`, shops: 0 }

  const { data: authRow } = await db.from('app_settings').select('value').eq('key', 'sns_instagram_discovery_auth').maybeSingle()
  const auth = (authRow?.value ?? null) as { user_id?: string; access_token?: string } | null
  if (!auth?.user_id || !auth.access_token) return { ok: false, message: 'Instagram の検索用の鍵が未登録です（/admin/sns）', shops: 0 }

  const fetchFn = opts.fetchFn ?? fetch
  const key = { igUserId: String(auth.user_id), token: String(auth.access_token), shortcode }
  let username: string
  let found: { ok: true; post: FoundPost }
  if (given) {
    const r = await findInstagramPost(fetchFn, { ...key, username: given })
    if (!r.ok) {
      await db.from('gourmet_candidates').update({ author_handle: given }).eq('id', candidateId)
      return { ok: false, message: `読めませんでした：${r.message}`, shops: 0 }
    }
    username = given
    found = r
  } else {
    const usernames = await knownInstagramPosters(db)
    const hit = usernames.length ? await searchPosters(fetchFn, { ...key, usernames }) : null
    if (!hit) {
      const note = `これまでの投稿者 ${usernames.length} アカウントの最近の ${LOOKUP_LIMIT} 件には見つからなかった（初めての投稿者かも）。投稿の上のアカウント名を入れて「アカウント名から読む」を押すか、元の投稿を見てお店を探してください`
      const shops = ((c.shops ?? []) as StoredShop[]).map((s) => ({ ...s, reason: note }))
      await db.from('gourmet_candidates').update({ shops }).eq('id', candidateId)
      return { ok: false, message: `見つかりませんでした：${note}`, shops: 0 }
    }
    username = hit.username
    found = { ok: true, post: hit.post }
  }

  let client = anthropicClient()
  let r: Awaited<ReturnType<typeof extractGourmet>>
  try {
    try { r = await extractGourmet(client, found.post.caption) } catch (e) {
      if (!needsWorkspaceHeader(e)) throw e
      client = anthropicClient(true)
      r = await extractGourmet(client, found.post.caption)
    }
  } catch (e) {
    return { ok: false, message: `AI で読めませんでした（${e instanceof Error ? e.message.slice(0, 80) : ''}）`, shops: 0 }
  }
  const usage = { input_tokens: r.usage.input, output_tokens: r.usage.output, cache_creation_tokens: 0, cache_read_tokens: 0 }
  const cost = await estimateCost({ model: GOURMET_CRAWL_MODEL, usage }).catch(() => unavailableCost())
  await recordApiUsage({
    run_id: randomUUID(), case_id: null, subject_id: null, member_id: opts.memberId,
    provider: 'anthropic', model: GOURMET_CRAWL_MODEL, purpose: GOURMET_CRAWL_PURPOSE,
    input_tokens: r.usage.input, output_tokens: r.usage.output, cache_creation_tokens: 0, cache_read_tokens: 0, ...cost, error: null,
  })

  // 批判的なお店は外す（巡回と同じ）。範囲外の市町は残す（管理画面の絞り込みで見せる）
  const keep = buildCandidateShops(r.extraction, await loadShops(db))
    .filter((s) => s.status === 'ok' || s.status === 'unmatched' || s.status === 'out_of_area')
  const posted = found.post.timestamp ? new Date(found.post.timestamp.replace(/(\d{2})(\d{2})$/, '$1:$2')) : null
  const base = {
    author_handle: username,
    posted_at: posted && !Number.isNaN(posted.getTime()) ? posted.toISOString() : null,
    caption_hash: captionHash(found.post.caption),
    model: GOURMET_CRAWL_MODEL, input_tokens: r.usage.input, output_tokens: r.usage.output, est_cost_jpy: cost.est_cost_jpy ?? null,
  }
  if (!keep.length) {
    // 店名が読めなかったときは、今の候補（店名なし）のまま、理由だけ書き換える
    const shops = ((c.shops ?? []) as StoredShop[]).map((s) => ({ ...s, reason: `@${username} の投稿を読んだが、本文から店名を読み取れなかった。元の投稿を開いて、お店を探して選んでください` }))
    await db.from('gourmet_candidates').update({ ...base, shops }).eq('id', candidateId)
    return { ok: true, message: '投稿は見つかりましたが、本文から店名を読み取れませんでした。元の投稿を見て、お店を探してください', shops: 0 }
  }
  const shops = keep.map((s) => ({ ...s, decision: null, report_id: null }))
  const { error: upErr } = await db.from('gourmet_candidates').update({ ...base, shops, more_shops: r.extraction.more_than_10 === true }).eq('id', candidateId)
  if (upErr) return { ok: false, message: `保存できませんでした（${upErr.message}）`, shops: 0 }
  return { ok: true, message: `@${username} の投稿を読み、お店の候補を ${shops.length} 件付けました`, shops: shops.length }
}
