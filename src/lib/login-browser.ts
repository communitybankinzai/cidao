// ログインの失敗を防ぐための、ブラウザの見分けと失敗の分類（2026-12-12 事業主決定A）
//
// LINE ログインは「始めたブラウザ」と「LINE から戻ってくるブラウザ」が同じでないと、
// 最後の照合（PKCE）に失敗してログイン画面に戻る。スマホでは次の場合に戻り先が変わりやすい。
//   - Instagram・Facebook・Threads・LINE などのアプリの中の画面で開いた
//   - iPhone で Chrome・Firefox・Edge から始めた（LINE アプリからの戻り先は Safari になる）
// login ページ（押す前の案内）と auth/callback（失敗の記録）の両方で使う。

export type BrowserKind =
  | 'line' | 'instagram' | 'facebook' | 'threads' | 'tiktok' | 'x'
  | 'ios_chrome' | 'ios_firefox' | 'ios_edge'
  | 'safari' | 'android_chrome' | 'samsung' | 'other'

export type Platform = 'ios' | 'android' | 'other'

export type LoginErrorKind = 'pkce' | 'flow_state' | 'cancelled' | 'other'

export function detectPlatform(ua: string): Platform {
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios'
  if (/android/i.test(ua)) return 'android'
  return 'other'
}

export function detectBrowser(ua: string): BrowserKind {
  if (/\bLine\//i.test(ua)) return 'line'
  if (/Instagram/i.test(ua)) return 'instagram'
  if (/Barcelona/i.test(ua)) return 'threads' // Threads アプリの中の画面は UA に Barcelona が入る
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'facebook'
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return 'tiktok'
  if (/Twitter/i.test(ua)) return 'x'
  if (/CriOS/i.test(ua)) return 'ios_chrome'
  if (/FxiOS/i.test(ua)) return 'ios_firefox'
  if (/EdgiOS/i.test(ua)) return 'ios_edge'
  if (/SamsungBrowser/i.test(ua)) return 'samsung'
  const platform = detectPlatform(ua)
  if (platform === 'ios' && /Safari/i.test(ua)) return 'safari'
  if (platform === 'android' && /Chrome/i.test(ua)) return 'android_chrome'
  return 'other'
}

const IN_APP: ReadonlySet<BrowserKind> = new Set(['line', 'instagram', 'facebook', 'threads', 'tiktok', 'x'])
const IOS_NON_SAFARI: ReadonlySet<BrowserKind> = new Set(['ios_chrome', 'ios_firefox', 'ios_edge'])

const APP_LABEL: Partial<Record<BrowserKind, string>> = {
  line: 'LINE',
  instagram: 'Instagram',
  facebook: 'Facebook',
  threads: 'Threads',
  tiktok: 'TikTok',
  x: 'X',
  ios_chrome: 'Chrome',
  ios_firefox: 'Firefox',
  ios_edge: 'Edge',
}

/**
 * ログインを押す前に「Safari（Chrome）で開き直して」と案内すべきか。
 * 返り値の label は「◯◯の中で開いています」「◯◯で開いています」の◯◯。案内が要らなければ null。
 */
export function loginBrowserWarning(ua: string): { kind: 'in_app' | 'ios_non_safari'; label: string } | null {
  const b = detectBrowser(ua)
  if (IN_APP.has(b)) return { kind: 'in_app', label: APP_LABEL[b] ?? 'アプリ' }
  if (IOS_NON_SAFARI.has(b)) return { kind: 'ios_non_safari', label: APP_LABEL[b] ?? 'ブラウザ' }
  return null
}

/** Supabase のエラー文を、利用者向けの案内と記録のための種類に分ける */
export function classifyLoginError(message: string | null | undefined): LoginErrorKind {
  const m = message ?? ''
  if (/PKCE|code verifier/i.test(m)) return 'pkce'
  if (/flow.?state|expired|already been used|invalid.*code|bad_code_verifier/i.test(m)) return 'flow_state'
  if (/access_denied|cancel/i.test(m)) return 'cancelled'
  return 'other'
}
