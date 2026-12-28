// SNS 実投稿の共通処理。
// /api/sns/dispatch（管理画面からの手動配信）と、提案作成時の全自動配信
// （src/app/proposals/actions.ts）の両方から呼ぶ。二重実装にすると
// 「管理画面からは飛ぶのに自動配信では飛ばない」事故になるため1か所に置く。
//
// 環境変数:
//   FACEBOOK_PAGE_ID + FACEBOOK_PAGE_ACCESS_TOKEN
//   LINE_CHANNEL_ACCESS_TOKEN (Messaging API)
//   THREADS_USER_ID + THREADS_ACCESS_TOKEN (Threads API / graph.threads.net)
//   X_BEARER_TOKEN (※ X API 有料化のため Phase 2 で接続予定)
//   Instagram は画像必須（JPEG）のため、画像生成パイプライン整備後に接続する

import type { SnsMedium } from '@/lib/sns-template'
import { fetchGourmetReportForSns } from '@/lib/sns-target'

export type PostOutcome = { status: 'success' | 'failed' | 'pending'; message?: string; posted_id?: string }

// 各媒体の認証情報。管理画面から保存した DB（app_settings）の値を優先し、
// 無ければ環境変数にフォールバックする。DB 保管にしたのは、
// (1) 運営が Vercel を触らずに管理画面だけでトークンを更新できる
// (2) Threads の60日失効に対して cron が自動リフレッシュで書き戻せる ため。
export type SnsCredentials = {
  threads: { user_id: string; access_token: string } | null
  facebook: { page_id: string; access_token: string } | null
  instagram: { user_id: string; access_token: string } | null
}

export async function loadSnsCredentials(supabase: MinimalSupabase): Promise<SnsCredentials> {
  let rows: Array<{ key: string; value: Record<string, unknown> | null }> = []
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('key, value')
      .in('key', ['sns_threads_auth', 'sns_facebook_auth', 'sns_instagram_auth'])
    rows = data ?? []
  } catch { /* DB が読めなくても env フォールバックで続行 */ }

  const byKey = new Map(rows.map((r) => [r.key, r.value]))

  const th = byKey.get('sns_threads_auth') as { user_id?: string; access_token?: string } | undefined
  const threads =
    th?.user_id && th?.access_token
      ? { user_id: String(th.user_id), access_token: String(th.access_token) }
      : process.env.THREADS_USER_ID && process.env.THREADS_ACCESS_TOKEN
        ? { user_id: process.env.THREADS_USER_ID, access_token: process.env.THREADS_ACCESS_TOKEN }
        : null

  const fb = byKey.get('sns_facebook_auth') as { page_id?: string; access_token?: string } | undefined
  const facebook =
    fb?.page_id && fb?.access_token
      ? { page_id: String(fb.page_id), access_token: String(fb.access_token) }
      : process.env.FACEBOOK_PAGE_ID && process.env.FACEBOOK_PAGE_ACCESS_TOKEN
        ? { page_id: process.env.FACEBOOK_PAGE_ID, access_token: process.env.FACEBOOK_PAGE_ACCESS_TOKEN }
        : null

  const ig = byKey.get('sns_instagram_auth') as { user_id?: string; access_token?: string } | undefined
  const instagram =
    ig?.user_id && ig?.access_token
      ? { user_id: String(ig.user_id), access_token: String(ig.access_token) }
      : null

  return { threads, facebook, instagram }
}

export async function postToMedium(
  medium: SnsMedium,
  content: string,
  creds?: SnsCredentials,
  opts?: { imageUrl?: string },
): Promise<PostOutcome> {
  if (medium === 'facebook') {
    const pageId = creds?.facebook?.page_id ?? process.env.FACEBOOK_PAGE_ID
    const token = creds?.facebook?.access_token ?? process.env.FACEBOOK_PAGE_ACCESS_TOKEN
    if (!pageId || !token) return { status: 'pending', message: 'credentials missing: 管理画面のSNS接続設定（またはFACEBOOK_PAGE_ID / FACEBOOK_PAGE_ACCESS_TOKEN）' }
    const r = await fetch(`https://graph.facebook.com/v22.0/${pageId}/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message: content, access_token: token }),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { status: 'failed', message: `FB ${r.status}: ${JSON.stringify(j).slice(0, 200)}` }
    return { status: 'success', posted_id: String(j.id ?? '') }
  }

  if (medium === 'line') {
    const token = process.env.LINE_CHANNEL_ACCESS_TOKEN
    if (!token) return { status: 'pending', message: 'credentials missing: LINE_CHANNEL_ACCESS_TOKEN' }
    // LINE Messaging API broadcast（フォロワー全員に配信）
    const r = await fetch('https://api.line.me/v2/bot/message/broadcast', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({ messages: [{ type: 'text', text: content.slice(0, 5000) }] }),
    })
    if (!r.ok) {
      const t = await r.text()
      return { status: 'failed', message: `LINE ${r.status}: ${t.slice(0, 200)}` }
    }
    return { status: 'success' }
  }

  if (medium === 'threads') {
    const userId = creds?.threads?.user_id ?? process.env.THREADS_USER_ID
    const token = creds?.threads?.access_token ?? process.env.THREADS_ACCESS_TOKEN
    if (!userId || !token) return { status: 'pending', message: 'credentials missing: 管理画面のSNS接続設定（またはTHREADS_USER_ID / THREADS_ACCESS_TOKEN）' }
    // Threads API は 2 ステップ：コンテナ作成 → publish（テキスト投稿は 500 字まで）
    const createParams: Record<string, string> = { media_type: 'TEXT', text: content.slice(0, 500), access_token: token }
    // 本文中の最初のURLを link_attachment としても明示添付する。
    // テキスト内に書いただけのURLは Threads 上で確実にはリンク化されず
    // 「リンクがつながらない」状態になるため（2026-09-14 提案告知で発生）。
    // 添付するとタップ可能なリンクカードが投稿に付く。本文（承認済み文面）は変えない
    const firstUrl = content.match(/https?:\/\/[^\s）」]+/)
    // 画像つき投稿（イベント紹介のチラシ）。画像が取れないとき（チラシなし等）はテキスト投稿に落とす。
    // 画像投稿では link_attachment が使えないので付けない（URLは本文に残る）
    let withImage = false
    if (opts?.imageUrl) {
      const probe = await fetch(opts.imageUrl).catch(() => null)
      withImage = !!probe?.ok && (probe.headers.get('content-type') ?? '').startsWith('image/')
    }
    if (withImage && opts?.imageUrl) {
      createParams.media_type = 'IMAGE'
      createParams.image_url = opts.imageUrl
    } else if (firstUrl) {
      createParams.link_attachment = firstUrl[0]
    }
    const create = await fetch(`https://graph.threads.net/v1.0/${userId}/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(createParams),
    })
    const cj = await create.json().catch(() => ({}))
    if (!create.ok || !cj.id) return { status: 'failed', message: `Threads create ${create.status}: ${JSON.stringify(cj).slice(0, 200)}` }
    // container の処理完了を待ってから publish する。テキスト投稿でも作成直後は
    // 稀に処理中のことがあり、即 publish すると「Media Not Found (subcode 4279009)」
    // で失敗する（2026-08-14 の提案告知で実際に発生）
    for (let i = 0; i < 5; i++) {
      const st = await fetch(`https://graph.threads.net/v1.0/${cj.id}?fields=status&access_token=${encodeURIComponent(token)}`)
      const sj = await st.json().catch(() => ({}))
      if (sj.status === 'FINISHED') break
      if (sj.status === 'ERROR' || sj.status === 'EXPIRED') {
        return { status: 'failed', message: `Threads container ${sj.status}: ${JSON.stringify(sj).slice(0, 200)}` }
      }
      await new Promise((r) => setTimeout(r, 2000))
    }
    // publish が Media Not Found で落ちた場合は処理遅延の可能性が高いので1回だけ待って再試行
    let pj: Record<string, unknown> = {}
    for (let attempt = 0; attempt < 2; attempt++) {
      const publish = await fetch(`https://graph.threads.net/v1.0/${userId}/threads_publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ creation_id: String(cj.id), access_token: token }),
      })
      pj = await publish.json().catch(() => ({}))
      if (publish.ok) return { status: 'success', posted_id: String(pj.id ?? cj.id) }
      const subcode = (pj as { error?: { error_subcode?: number } }).error?.error_subcode
      if (attempt === 0 && subcode === 4279009) {
        await new Promise((r) => setTimeout(r, 3000))
        continue
      }
      return { status: 'failed', message: `Threads publish: ${JSON.stringify(pj).slice(0, 200)}` }
    }
    return { status: 'failed', message: `Threads publish: ${JSON.stringify(pj).slice(0, 200)}` }
  }

  if (medium === 'instagram') {
    const userId = creds?.instagram?.user_id
    const token = creds?.instagram?.access_token
    if (!userId || !token) return { status: 'pending', message: 'credentials missing: 管理画面のSNS接続設定（Instagram）' }
    // Instagram は画像必須。告知カード画像（/api/og/proposal/[id]）の公開URLを渡す
    if (!opts?.imageUrl) return { status: 'pending', message: 'Instagram は画像必須のため、この対象は未対応（提案告知のみ対応）' }
    // 1. コンテナ作成（Instagram 側が image_url を取得しに来る）
    const create = await fetch(`https://graph.instagram.com/v22.0/${userId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ image_url: opts.imageUrl, caption: content.slice(0, 2200), access_token: token }),
    })
    const cj = await create.json().catch(() => ({}))
    if (!create.ok || !cj.id) return { status: 'failed', message: `IG create ${create.status}: ${JSON.stringify(cj).slice(0, 200)}` }
    // 2. 画像の準備が終わるまで待つ（かかる時間は毎回違う。約7.5秒で打ち切って公開し「Media ID is not available」で
    //    失敗することがあったため、最長60秒まで待つ・2026-12-28）
    let ready = false
    for (let i = 0; i < 24; i++) {
      const st = await fetch(`https://graph.instagram.com/v22.0/${cj.id}?fields=status_code&access_token=${encodeURIComponent(token)}`)
      const sj = await st.json().catch(() => ({}))
      if (sj.status_code === 'FINISHED') {
        ready = true
        break
      }
      if (sj.status_code === 'ERROR') return { status: 'failed', message: `IG container error: ${JSON.stringify(sj).slice(0, 200)}` }
      await new Promise((r) => setTimeout(r, 2500))
    }
    if (!ready) return { status: 'failed', message: 'Instagram 側の画像の準備が60秒以内に終わりませんでした（未投稿です。時間をおいて再試行してください）' }
    // 3. 公開
    const publish = await fetch(`https://graph.instagram.com/v22.0/${userId}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ creation_id: String(cj.id), access_token: token }),
    })
    const pj = await publish.json().catch(() => ({}))
    if (!publish.ok) return { status: 'failed', message: `IG publish ${publish.status}: ${JSON.stringify(pj).slice(0, 200)}` }
    return { status: 'success', posted_id: String(pj.id ?? '') }
  }

  // x: 有料化のため Phase 2、現状は常に pending
  return { status: 'pending', message: 'X (Twitter) API は有料化により未接続（Phase 2 で接続予定）' }
}

type MinimalSupabase = {
  from: (table: string) => any // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc: (fn: string, args?: Record<string, unknown>) => any // eslint-disable-line @typescript-eslint/no-explicit-any
}

export async function markLog(
  supabase: MinimalSupabase,
  id: string,
  status: 'success' | 'failed' | 'pending',
  message?: string,
  posted_id?: string,
) {
  const payload: Record<string, unknown> = {
    status,
    error_message: status === 'success' ? null : (message ?? null),
  }
  if (status === 'success') {
    payload.posted_at = new Date().toISOString()
    if (posted_id) payload.posted_id = posted_id
  }
  await supabase.from('sns_post_logs').update(payload).eq('id', id)
}

const SITE_BASE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://cidao.vercel.app'

type DispatchableLog = {
  id: string
  medium: SnsMedium
  content: string | null
  // Instagram の画像URL組み立てに使う。省略時は画像なし扱い（Instagram は pending になる）
  target_type?: string
  target_id?: string
}

// 承認済み・未送信のログ行を実際に配信して結果を記録する。
export async function dispatchLogs(
  supabase: MinimalSupabase,
  logs: DispatchableLog[],
): Promise<Array<{ id: string; medium: string; outcome: string; message?: string }>> {
  const results: Array<{ id: string; medium: string; outcome: string; message?: string }> = []
  const creds = logs.length > 0 ? await loadSnsCredentials(supabase) : { threads: null, facebook: null, instagram: null }
  for (const log of logs) {
    // 承認済みの本文をそのまま送る。承認した文面と実際に飛ぶ文面がずれないよう、
    // ここでテンプレートから作り直すことはしない。
    const content = (log.content ?? '').trim()
    if (!content) {
      await markLog(supabase, log.id, 'failed', 'approved but content is empty')
      results.push({ id: log.id, medium: log.medium, outcome: 'failed', message: 'content empty' })
      continue
    }
    // 食レポは「すぐ公開・本人が30分以内なら取り消せる・運営が伏せる」ので、承認までの間に
    // 伏せた／取り消した食レポは配信しない（2026-11-12）
    if (log.target_type === 'gourmet' && log.target_id && !(await fetchGourmetReportForSns(log.target_id))) {
      await markLog(supabase, log.id, 'failed', 'gourmet report hidden, withdrawn or not shared')
      results.push({ id: log.id, medium: log.medium, outcome: 'failed', message: 'gourmet report not available' })
      continue
    }
    try {
      // Instagram 投稿には画像（公開URL・JPEG）を添える。
      // 提案は告知カード画像、FreeFree は1枚目の掲載画像を JPEG・4:5 に直したもの（2026-09-15）
      // イベント紹介は Threads にもチラシ画像を付ける（2026-10-06）
      const imageUrl =
        !log.target_id || (log.medium !== 'instagram' && !(log.medium === 'threads' && log.target_type === 'event'))
          ? undefined
          : log.target_type === 'proposal'
            ? `${SITE_BASE}/api/og/proposal/${log.target_id}`
            : log.target_type === 'freefree'
              ? `${SITE_BASE}/api/og/freefree/${log.target_id}`
              : log.target_type === 'event'
                ? `${SITE_BASE}/api/og/event/${log.target_id}`
                : log.target_type === 'gourmet'
                  ? `${SITE_BASE}/api/og/gourmet/${log.target_id}`
                  : log.target_type === 'org'
                    ? `${SITE_BASE}/api/og/org/${log.target_id}`
                    : undefined
      const out = await postToMedium(log.medium, content, creds, { imageUrl })
      await markLog(supabase, log.id, out.status, out.message, out.posted_id)
      // 「紹介済み」は実際に配信できたときだけ刻む。下書きを作った時点では刻まない
      // （未配信のまま順番が後ろへ回ってしまうため）。sns_rotation は
      // アプリのセッションから直接 UPDATE できないので security definer 関数を使う
      if (out.status === 'success' && log.target_type && log.target_id) {
        const { error: spotErr } = await supabase.rpc('mark_sns_spotlighted', {
          p_target_type: log.target_type,
          p_target_id: log.target_id,
        })
        if (spotErr) console.warn('[sns-dispatch] mark_sns_spotlighted failed:', spotErr.message)
      }
      results.push({ id: log.id, medium: log.medium, outcome: out.status, message: out.message })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await markLog(supabase, log.id, 'failed', msg)
      results.push({ id: log.id, medium: log.medium, outcome: 'failed', message: msg })
    }
  }

  // 編集後の新しい版（supersedes_log_id つき）が配信できると、DB のトリガーが古い版を SNS削除待ちに載せる。
  // 承認・即時配信・日次 cron のどの経路でも運営へ知らせるため、FreeFree の配信が成功したらここで通知する
  // （未通知の削除待ちが無ければ何もしない。失敗しても配信結果は変えない）
  if (results.some((r) => r.outcome === 'success') && logs.some((l) => l.target_type === 'freefree')) {
    try {
      const { notifyPendingSnsTakedowns } = await import('@/lib/sns-takedown')
      await notifyPendingSnsTakedowns()
    } catch (e) {
      console.warn('[sns-dispatch] takedown notify failed:', e instanceof Error ? e.message : e)
    }
  }
  return results
}
