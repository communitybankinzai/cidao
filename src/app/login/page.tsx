'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { HandoffCodeForm } from './_components/HandoffCodeForm'
import { SIGNUP_SOURCE_COOKIE, SIGNUP_SOURCE_MAX_AGE, buildSignupSource } from '@/lib/signup-source'
import { classifyLoginError, detectPlatform, loginBrowserWarning } from '@/lib/login-browser'
import { loginReturnCookie } from '@/lib/login-return'

// LINEログイン一本化（仕様書 v2.1、2026-07-20）
// Supabase Custom OIDC Provider として登録した LINE Login を使用。
// プロバイダIDはSupabaseダッシュボードの Custom Providers に登録した値と一致させること。
const LINE_PROVIDER = 'custom:line'

// 利用規約（参加のお約束）のバージョン。規約を改定したらこの日付を上げると、
// 全員に再同意（チェック）を求める。同意済みかは localStorage に端末ごとに記憶する。
// 2026-08-08 改定：第6条に書き込み時のIPアドレス・端末情報の記録（保存期間90日）と
//                  違反投稿の保全を追加したため、全員に再同意を求める
// 2026-11-26：お約束の1番・2番の言い方を直した（代表の案をもとに事業主が決定）。宗教・政治は「活動」でなく「勧誘・支持を求めること」に絞り、
//             ほかは前からの禁止を言い直しただけなので、再同意は求めない（日付は上げない）。規約の全文（cbi-site の terms/）も同じ日に直した
//             同じ日の夜、代表の追加の案で「4つの基本」にした（1番に反社会的な活動を足し、宗教・政治とネットワークビジネスを別の番号に分けた）
const TERMS_VERSION = '2026-08-08'
const TERMS_AGREED_KEY = 'cidao_terms_agreed'

export default function LoginPage() {
  const [status, setStatus] = useState<'idle' | 'redirecting' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)

  const [notice, setNotice] = useState<string | null>(null)
  const [browserWarning, setBrowserWarning] = useState<ReturnType<typeof loginBrowserWarning>>(null)
  const [isIos, setIsIos] = useState(false)
  // 利用規約（参加のお約束）への同意。チェックするまでログインボタンを押せない。
  // 一度同意した端末では localStorage を見てチェック済みで初期表示する
  const [agreedToTerms, setAgreedToTerms] = useState(false)

  useEffect(() => {
    try {
      if (localStorage.getItem(TERMS_AGREED_KEY) === TERMS_VERSION) {
        setAgreedToTerms(true)
      }
    } catch {
      // プライベートモード等で localStorage が使えない場合は未チェックのまま
    }
  }, [])

  function handleTermsChange(checked: boolean) {
    setAgreedToTerms(checked)
    try {
      if (checked) {
        localStorage.setItem(TERMS_AGREED_KEY, TERMS_VERSION)
      } else {
        localStorage.removeItem(TERMS_AGREED_KEY)
      }
    } catch {
      // 保存できなくてもチェック自体は有効
    }
  }

  // 登録経路（utm）を Cookie に覚える。印西市３次元MAPの受付画面に出す登録QR（utm_source=metaverse）から来た人が
  // 初回ログインしたときに auth/callback が members.signup_source に残し、受付経由の新規登録数を数えられるようにする
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const src = buildSignupSource(q.get('utm_source'), q.get('utm_medium'), q.get('utm_campaign'))
    if (!src) return
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${SIGNUP_SOURCE_COOKIE}=${encodeURIComponent(src)}; Max-Age=${SIGNUP_SOURCE_MAX_AGE}; Path=/; SameSite=Lax${secure}`
  }, [])

  // アプリの中の画面（LINE・Instagram・Facebook・Threads など）や iPhone の Chrome から始めると、
  // LINE アプリから戻るブラウザが変わり「PKCE code verifier not found」でログイン画面に戻る。押す前に案内する。
  // 2026-12-12：スマホの新規登録で、LINE の確認は通るのにログイン画面に戻り続ける人がいた（LINE 以外も見分けるよう広げた）
  useEffect(() => {
    const ua = navigator.userAgent || ''
    // UA は描いた後にしか分からない（サーバーとずれないように effect で入れる）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBrowserWarning(loginBrowserWarning(ua))
    setIsIos(detectPlatform(ua) === 'ios')
  }, [])

  // ホーム画面に追加した CiDAO（standalone）は Safari とログインが別。LINE のパスワードを聞かれて先へ進めない人が多いので、
  // 「番号でログイン」を LINE ログインより前に大きく出す（2026-12-07 事業主決定A）
  const [standalone, setStandalone] = useState(false)
  useEffect(() => {
    const sa =
      window.matchMedia('(display-mode: standalone)').matches ||
      ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true)
    if (sa) {
      // 起動のしかたは描いた後にしか分からない（サーバーとずれないように effect で入れる）
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStandalone(true)
    }
  }, [])

  function openInExternalBrowser() {
    const url = window.location.href
    const ua = navigator.userAgent || ''
    if (/iphone|ipad|ipod/i.test(ua)) {
      // iOS: Safari を強制起動するスキーム
      window.location.href = url.replace(/^https?:\/\//i, 'x-safari-https://')
    } else if (/android/i.test(ua)) {
      // Android: Chrome を強制起動する intent スキーム
      const stripped = url.replace(/^https?:\/\//i, '')
      window.location.href = `intent://${stripped}#Intent;scheme=https;package=com.android.chrome;end`
    } else {
      window.open(url, '_blank')
    }
  }

  // 認証プロバイダから戻された際のエラー（クエリ・ハッシュ両方）を画面に表示する
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    if (search.get('deleted') === '1') {
      setNotice('退会手続きが完了しました。30日以内にLINEで再ログインすればアカウントを復元できます。')
      return
    }
    const desc =
      hash.get('error_description') ??
      search.get('error_description') ??
      hash.get('error_code') ??
      hash.get('error') ??
      search.get('error')
    if (desc) {
      setStatus('error')
      setError(decodeURIComponent(desc.replace(/\+/g, ' ')))
    }
  }, [])

  async function handleLineLogin() {
    setStatus('redirecting')
    setError(null)

    // 見ていたページを覚えて、ログイン・登録の後にそこへ戻す（2026-12-28）。
    // 失敗して戻ってきたとき（?error=…）は next が付いていないので、1回目に覚えたものを残す
    const q = new URLSearchParams(window.location.search)
    if (q.get('next') || !q.get('error')) {
      document.cookie = loginReturnCookie(q.get('next'), window.location.protocol === 'https:')
    }

    const supabase = createClient()
    const { error } = await supabase.auth.signInWithOAuth({
      // Custom Provider は組み込み Provider 型に含まれないためキャストが必要
      provider: LINE_PROVIDER as 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    })

    if (error) {
      setStatus('error')
      setError(error.message)
    }
    // 成功時は LINE の認可画面へリダイレクトされるため後続処理は不要
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-8">
      <main className="max-w-md w-full space-y-6">
        <header className="space-y-2 text-center">
          <p className="text-xs tracking-[0.3em] text-slate-500 uppercase">
            CiDAO · Citizen DAO
          </p>
          <h1 className="text-2xl md:text-3xl font-serif font-bold text-slate-900 dark:text-slate-100">
            ログイン
          </h1>
          <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
            CiDAO（シダオ）は、地域で「やってみたい」「手伝いたい」人と、協力を求める団体をつなぐ、印西市の<strong className="text-[#059c43] dark:text-[#06C755] font-bold">無料</strong>の市民参加サービスです。
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            LINEアカウントでログイン・新規登録ができます
          </p>
        </header>

        <div className="space-y-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          {/* 失敗の知らせはカードの一番上に出す。下に置くとスマホではスクロールしないと見えず、
              同じ画面に戻っただけに見えて押し直しを繰り返していた（2026-12-12） */}
          {error && <LoginErrorBox error={error} isIos={isIos} />}
          {browserWarning && (
            <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 p-3 space-y-2">
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
                {browserWarning.kind === 'in_app'
                  ? `⚠️ ${browserWarning.label}のアプリの中で開いています`
                  : `⚠️ iPhone の ${browserWarning.label} で開いています`}
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                {browserWarning.kind === 'in_app'
                  ? 'このままだと、LINE から戻ったときに別の画面に切り替わり、ログインが最後まで進まないことがあります。下のボタンで Safari（Android は Chrome）に開き直してから、ログインしてください。'
                  : 'このままだと、LINE アプリから戻ったときに Safari に切り替わり、ログインが最後まで進まないことがあります。下のボタンで Safari に開き直してから、ログインしてください。'}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={openInExternalBrowser}
                className="w-full border-amber-400 text-amber-900 dark:text-amber-100"
              >
                {isIos ? 'Safari で開く' : 'Chrome で開く'}
              </Button>
              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                うまく開かない場合は、右下または右上の「…」メニューから「他のアプリで開く」を選んでください。
              </p>
            </div>
          )}
          {notice && (
            <div className="rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 p-3">
              <p className="text-xs text-emerald-900 dark:text-emerald-100">{notice}</p>
            </div>
          )}
          {standalone && <HandoffCodeForm key="standalone" prominent />}
          <div className="rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 p-4 space-y-2">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100 text-center">
              <span className="whitespace-nowrap">参加のお約束（4つの基本）</span>
            </p>
            <ol className="list-decimal pl-5 space-y-1.5 text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
              <li>
                <strong>反社会的な活動、および他の人や団体への非難・誹謗中傷・ハラスメントなど、不当に人を不快にさせる行為は禁止です</strong>
              </li>
              <li>
                <strong>宗教や政治について、勧誘したり支持を求めたりすることは禁止です</strong>
              </li>
              <li>
                <strong>ネットワークビジネスの紹介（集会・案内など）、しつこい勧誘、強引な販売は禁止です</strong>
                （2・3を目的としたご提案もお断りしています）
              </li>
              <li>
                <strong>事務局からのお願いには、真摯にご対応ください</strong>
              </li>
            </ol>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
              <a
                href="https://communitybankinzai.github.io/cbi-site/terms/"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-slate-700 dark:hover:text-slate-200"
              >
                全文（よくある質問・利用規約）を読む ↗
              </a>
            </p>
          </div>
          <label className="flex items-start justify-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={agreedToTerms}
              onChange={(e) => handleTermsChange(e.target.checked)}
              className="mt-0.5 accent-[#06C755]"
            />
            <span>上記のお約束と利用規約に同意します</span>
          </label>
          <Button
            type="button"
            onClick={handleLineLogin}
            disabled={status === 'redirecting' || !agreedToTerms}
            className="w-full h-12 text-base font-bold bg-[#06C755] hover:bg-[#05b34c] text-white shadow-md"
          >
            {status === 'redirecting' ? 'LINEへ移動中…' : 'LINEでログイン'}
          </Button>
          {!agreedToTerms && (
            <p className="text-[11px] text-slate-400 text-center">
              上の「参加のお約束」に同意いただくとログインできます
            </p>
          )}
          <p className="text-[11px] text-slate-500 text-center">
            パスワード不要。初めての方は自動でアカウントが作られます
          </p>
          {/* 2026-11-22 利用者の声：LINE の画面で4けたの数字を聞かれて、登録をあきらめた方がいた */}
          <p className="text-[11px] text-slate-500 text-center leading-relaxed">
            LINE の画面で4けたの数字が出たら、スマホの LINE アプリを開いて、その数字を入れてください（LINE の本人確認です）。
            <Link href="/help/faq#line-4digits" className="ml-1 text-blue-600 hover:underline">くわしく見る</Link>
          </p>
          {!standalone && <HandoffCodeForm key="browser" prominent={false} />}

          <details className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
            <summary className="text-xs font-semibold text-slate-900 dark:text-slate-100 cursor-pointer">
              なぜLINEログインなの？
            </summary>
            <ul className="mt-2 text-xs text-slate-700 dark:text-slate-300 space-y-1 list-disc list-inside leading-relaxed">
              <li><strong>投票の公正性のため</strong>：LINEアカウントは電話番号で本人確認されているため、1人が複数アカウントで投票する不正を防げます。みなさんの1票の重みを守る仕組みです</li>
              <li><strong>かんたん・安全</strong>：パスワードを新しく作る必要がなく、使い慣れたLINEでそのままログインできます</li>
              <li><strong>無料で運営できる</strong>：SMS認証などの有料サービスを使わず、市民活動の限られた予算で本人確認を実現しています</li>
            </ul>
          </details>

          <details className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
            <summary className="text-xs font-semibold text-slate-900 dark:text-slate-100 cursor-pointer">
              安心してご利用ください
            </summary>
            <ul className="mt-2 text-xs text-slate-700 dark:text-slate-300 space-y-1 list-disc list-inside leading-relaxed">
              <li>CiDAOがLINEのトーク内容や友だち情報にアクセスすることはありません</li>
              <li>電話番号がCiDAOに送られることもありません（LINE内での確認に使われるだけです）</li>
              <li>初めての方はログイン後にプロフィール登録へ進みます</li>
            </ul>
          </details>

          <p className="text-xs text-slate-500 text-center pt-2">
            初めての方は自動でアカウント作成されます
          </p>
        </div>

        <p className="text-xs text-slate-400 text-center leading-relaxed">
          以前メールアドレスでご登録いただいた方は、お手数ですが
          LINEログイン後に改めてプロフィール登録をお願いします
          （順次、運営から個別にご案内します）
        </p>
      </main>
    </div>
  )
}

// ログインに失敗して戻ってきたときの案内。失敗の種類ごとに、次に何をすればよいかを先に書く
function LoginErrorBox({ error, isIos }: { error: string; isIos: boolean }) {
  const kind = classifyLoginError(error)
  if (kind === 'cancelled') {
    return (
      <div role="alert" className="rounded-md border-2 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 p-4 space-y-1">
        <p className="text-sm font-bold text-red-700 dark:text-red-300">LINE の画面でログインが取り消されました</p>
        <p className="text-xs text-red-700 dark:text-red-300 leading-relaxed">
          もう一度、下の「LINEでログイン」を押すとやり直せます。
        </p>
      </div>
    )
  }
  if (kind === 'pkce' || kind === 'flow_state') {
    return (
      <div role="alert" className="rounded-md border-2 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 p-4 space-y-2">
        <p className="text-sm font-bold text-red-700 dark:text-red-300">ログインが最後まで進みませんでした</p>
        <p className="text-sm text-red-700 dark:text-red-300 leading-relaxed">
          <strong>この画面のまま</strong>、下の「お約束」にチェックを入れて「LINEでログイン」を<strong>もう一度</strong>押してください。たいていは2回目で進めます。
        </p>
        <p className="text-xs text-red-600 dark:text-red-400 leading-relaxed">
          それでもこの画面に戻るときは、{isIos ? 'Safari' : 'Chrome などのブラウザ'}を開き、アドレス欄に
          <span className="font-mono"> cidao.vercel.app/login </span>
          と入れて、そこから押してください（LINE や Instagram の中のリンク、ホーム画面に追加した CiDAO からは始めないでください）。
        </p>
        {isIos && (
          <p className="text-[11px] text-red-600 dark:text-red-400 leading-relaxed">
            iPhone で何度も戻るときは、「設定」→「アプリ」→「Safari」の「すべての Cookie をブロック」がオフになっているか確かめてください。
          </p>
        )}
      </div>
    )
  }
  return (
    <div role="alert" className="rounded-md border-2 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 p-4 space-y-1">
      <p className="text-sm font-bold text-red-700 dark:text-red-300">ログインに失敗しました</p>
      <p className="text-xs text-red-600 dark:text-red-400 leading-relaxed">
        もう一度、下の「LINEでログイン」を押してください。続くときは、お手数ですが事務局へお知らせください。
      </p>
      <p className="text-[11px] text-red-500 dark:text-red-400 break-all">（{error}）</p>
    </div>
  )
}
