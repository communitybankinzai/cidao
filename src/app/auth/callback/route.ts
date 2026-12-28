import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { SIGNUP_SOURCE_COOKIE, isValidSignupSource } from '@/lib/signup-source'
import { needsProfileSetup } from '@/lib/member-onboarding'
import { createServiceClient } from '@/lib/supabase/service'
import { LOGIN_RETURN_COOKIE, safeReturnPath } from '@/lib/login-return'
import { classifyLoginError, detectBrowser, detectPlatform } from '@/lib/login-browser'

// 新規登録とみなす猶予：auth.users の作成（＝members の自動作成）からこの時間内の初回ログインだけ signup_source を書く。
// 既存会員が登録QRを読んでログインし直しても「新規登録」に数えない
const NEW_MEMBER_WINDOW_MS = 30 * 60 * 1000

function readCookie(request: Request, name: string): string | null {
  const raw = request.headers.get('cookie') ?? ''
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return decodeURIComponent(v.join('='))
  }
  return null
}

// ログインの失敗を記録する（2026-12-12 事業主決定A）。失敗の種類とブラウザの種類だけを残し、
// 名前・LINE の情報・IP・UA の全文は残さない。記録できなくても利用者の画面の流れは変えない
async function recordLoginFailure(
  request: Request,
  stage: 'exchange' | 'provider' | 'missing_code',
  message: string | null,
) {
  try {
    const admin = createServiceClient()
    if (!admin) return
    const ua = request.headers.get('user-agent') ?? ''
    await admin.from('login_failures').insert({
      stage,
      error_kind: classifyLoginError(message),
      error_text: message ? message.slice(0, 300) : null,
      browser: detectBrowser(ua),
      platform: detectPlatform(ua),
    })
  } catch {
    // 記録の失敗でログインの案内を止めない
  }
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  // 戻り先：/login?next=… を押したときに Cookie へ覚えたもの。CiDAO の外へは飛ばさない（safeReturnPath）
  const next = safeReturnPath(searchParams.get('next')) ?? safeReturnPath(readCookie(request, LOGIN_RETURN_COOKIE)) ?? '/'
  // メタバース印西（別オリジン）からログインしに来た場合は、/api/metaverse-auth が
  // Cookie に覚えた戻り先へ署名トークン付きで返す（2026-09-04 夜景タイムトライアルの参加制限）。
  // 初回ログイン（表示名の確認）を挟む場合は /me/edit の保存後に同じ Cookie を見て戻す（2026-09-06）
  const mvReturn = readCookie(request, 'mv_return') !== null
  const signupSource = readCookie(request, SIGNUP_SOURCE_COOKIE)
  const go = (path: string) => {
    const res = NextResponse.redirect(`${origin}${path}`)
    if (signupSource !== null) res.cookies.set(SIGNUP_SOURCE_COOKIE, '', { maxAge: 0, path: '/' })
    return res
  }

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      // 初回ログイン（プロフィール未確定）はLINE名がそのまま表示名になっているため、
      // 実名公開を防ぐ目的で表示名の確認・変更ページへ誘導する
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: member } = await supabase
          .from('members')
          .select('profile_confirmed_at, deleted_at, created_at, signup_source')
          .eq('id', user.id)
          .single()
        // 登録経路の記録：作成直後の会員（＝いま初めて登録した人）で未記録なら、/login が Cookie に覚えた utm を残す
        if (member && !member.signup_source && !member.deleted_at && isValidSignupSource(signupSource) &&
            Date.now() - new Date(member.created_at).getTime() < NEW_MEMBER_WINDOW_MS) {
          await supabase.from('members').update({ signup_source: signupSource }).eq('id', user.id)
        }
        // 退会済みユーザーの再ログイン → アカウント復元（仕様書 v2.1：30日以内復元可。
        // 30日経過後の物理削除バッチが未実装のため、それまでは期限によらず復元する）
        if (member?.deleted_at) {
          await supabase.from('members').update({ deleted_at: null }).eq('id', user.id)
          return go(mvReturn ? '/api/metaverse-auth' : '/me?restored=1')
        }
        // 表示名の確認がまだの人だけ、確認の画面へ（2026-11-28：仮登録・本登録の区別をやめた。確認しなくても全部使える）
        // （戻り先の Cookie は消さない。保存した後に /me/edit が読む）
        if (member && needsProfileSetup(member)) {
          return go('/me/edit?welcome=1')
        }
      }
      if (mvReturn) return go('/api/metaverse-auth')
      const res = go(next)
      res.cookies.set(LOGIN_RETURN_COOKIE, '', { maxAge: 0, path: '/' })
      return res
    }
    await recordLoginFailure(request, 'exchange', error.message)
    return go(`/login?error=${encodeURIComponent(error.message)}`)
  }

  // LINE や認証の側から失敗で戻されたとき（取り消しを含む）は、その理由をログイン画面へ渡す
  const providerError = searchParams.get('error_description') ?? searchParams.get('error')
  if (providerError) {
    await recordLoginFailure(request, 'provider', providerError)
    return go(`/login?error=${encodeURIComponent(providerError)}`)
  }

  await recordLoginFailure(request, 'missing_code', null)
  return go('/login?error=missing_code')
}
