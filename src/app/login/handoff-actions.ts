'use server'

import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import {
  HANDOFF_FAIL_WINDOW_MS,
  HANDOFF_MAX_FAILS_PER_IP,
  HANDOFF_MAX_FAILS_TOTAL,
  HANDOFF_MAX_ISSUES_PER_HOUR,
  HANDOFF_TTL_MS,
  generateHandoffCode,
  handoffHash,
  normalizeHandoffCode,
} from '@/lib/login-handoff'

/**
 * ホーム画面のCiDAOへのログインの引き継ぎ（2026-12-07 事業主決定A）。
 * - issueLoginHandoff：Safari でログイン中の本人に 6けたの番号（30分・1回限り）を出す
 * - redeemLoginHandoff：ホーム画面の CiDAO で番号を入れると、LINE のパスワードなしでログインする
 * 番号そのものは保存しない（HMAC）。入れ間違いは回線ごと・全体で数えて止める。
 */

type Fail = { ok: false; message: string }

const SERVER_ERROR: Fail = { ok: false, message: 'いまは引き継ぎを受け付けられません。時間をおいてお試しください' }

function hashKey(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
}

export async function issueLoginHandoff(): Promise<{ ok: true; code: string; expiresAt: string } | Fail> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'ログインしてから押してください' }
  const admin = createServiceClient()
  const key = hashKey()
  if (!admin || !key) return SERVER_ERROR

  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count, error: ce } = await admin
    .from('login_handoffs')
    .select('id', { count: 'exact', head: true })
    .eq('member_id', user.id)
    .gte('created_at', hourAgo)
  if (ce) return SERVER_ERROR
  if ((count ?? 0) >= HANDOFF_MAX_ISSUES_PER_HOUR) {
    return { ok: false, message: '番号を続けて出しすぎました。1時間ほどたってから、もう一度押してください' }
  }

  const now = new Date()
  // 前に出した番号は使えなくする（いちばん新しい番号だけが有効）
  await admin.from('login_handoffs').update({ used_at: now.toISOString() }).eq('member_id', user.id).is('used_at', null)

  const expiresAt = new Date(now.getTime() + HANDOFF_TTL_MS).toISOString()
  for (let i = 0; i < 3; i++) {
    const code = generateHandoffCode()
    const codeHash = handoffHash(code, key)
    // 他の人の有効な番号と重なったら作り直す
    const { count: dup } = await admin
      .from('login_handoffs')
      .select('id', { count: 'exact', head: true })
      .eq('code_hash', codeHash)
      .is('used_at', null)
      .gt('expires_at', now.toISOString())
    if ((dup ?? 0) > 0) continue
    const { error } = await admin.from('login_handoffs').insert({ member_id: user.id, code_hash: codeHash, expires_at: expiresAt })
    if (error) return SERVER_ERROR
    return { ok: true, code, expiresAt }
  }
  return SERVER_ERROR
}

async function clientIp(): Promise<string> {
  const h = await headers()
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown'
}

export async function redeemLoginHandoff(input: string): Promise<{ ok: true } | Fail> {
  const code = normalizeHandoffCode(input)
  if (!code) return { ok: false, message: '番号は数字6けたで入れてください' }
  const admin = createServiceClient()
  const key = hashKey()
  if (!admin || !key) return SERVER_ERROR

  const ipHash = handoffHash(await clientIp(), key)
  const since = new Date(Date.now() - HANDOFF_FAIL_WINDOW_MS).toISOString()
  const [ipFails, totalFails] = await Promise.all([
    admin.from('login_handoff_failures').select('id', { count: 'exact', head: true }).eq('ip_hash', ipHash).gte('created_at', since),
    admin.from('login_handoff_failures').select('id', { count: 'exact', head: true }).gte('created_at', since),
  ])
  if (ipFails.error || totalFails.error) return SERVER_ERROR
  if ((ipFails.count ?? 0) >= HANDOFF_MAX_FAILS_PER_IP || (totalFails.count ?? 0) >= HANDOFF_MAX_FAILS_TOTAL) {
    return { ok: false, message: '入れ間違いが続いたため、しばらく受け付けません。15分ほどたってから、もう一度お試しください' }
  }

  // 番号を使った印を先に付ける（同じ番号で2回ログインさせない）
  const nowIso = new Date().toISOString()
  const { data: claimed, error: ue } = await admin
    .from('login_handoffs')
    .update({ used_at: nowIso })
    .eq('code_hash', handoffHash(code, key))
    .is('used_at', null)
    .gt('expires_at', nowIso)
    .select('member_id')
  if (ue) return SERVER_ERROR
  const memberId = claimed?.[0]?.member_id as string | undefined
  if (!memberId) {
    await admin.from('login_handoff_failures').insert({ ip_hash: ipHash })
    await admin.from('login_handoff_failures').delete().lt('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    return { ok: false, message: '番号が違うか、期限（30分）が切れています。Safariで新しい番号を出して、入れ直してください' }
  }

  const { data: member } = await admin.from('members').select('deleted_at').eq('id', memberId).maybeSingle()
  if (!member || member.deleted_at) return { ok: false, message: 'このアカウントは引き継げません。LINEでログインしてください' }

  // LINE 会員はアドレスが無いので、ログインを作る間だけ内部用アドレスを付け、作ったらすぐ外す
  const { data: email, error: pe } = await admin.rpc('login_handoff_prepare', { p_user: memberId })
  if (pe || typeof email !== 'string' || !email) return SERVER_ERROR
  try {
    const { data: link, error: le } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
    const tokenHash = link?.properties?.hashed_token
    if (le || !tokenHash) return SERVER_ERROR
    // この端末（ホーム画面の CiDAO）の Cookie にログインを入れる
    const supabase = await createClient()
    const { error: ve } = await supabase.auth.verifyOtp({ type: 'email', token_hash: tokenHash })
    if (ve) return SERVER_ERROR
  } finally {
    await admin.rpc('login_handoff_finish', { p_user: memberId })
  }
  return { ok: true }
}
