// ログイン・登録の後に、見ていたページへ戻すための受け渡し（2026-12-28 事業主決定）。
// それまで /login?next=… の next はどこからも読まれず、どのページから登録してもホームに戻っていた。
// LINE の画面を挟むので、押したときに Cookie へ覚え、auth/callback（初めての人は /me/edit の保存後）で読む。
export const LOGIN_RETURN_COOKIE = 'cidao_login_return'
export const LOGIN_RETURN_MAX_AGE = 30 * 60 // 秒。LINE の確認と表示名の確認が終わるまでの猶予

/** 戻り先に使ってよい CiDAO の中のパスだけを返す。外のサイト・ログイン画面・API・記号の混ざったものは null */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value || value.length > 300) return null
  if (!value.startsWith('/') || value.startsWith('//')) return null
  // 空白・制御文字と「\」は、ブラウザが「//」と同じに読むことがあるので通さない
  if (/[\s\\\u0000-\u001f\u007f]/.test(value)) return null
  const path = value.split(/[?#]/)[0]
  if (path.split('/').some((p) => p === '.' || p === '..')) return null
  if (/^\/(login|auth|api)(\/|$)/.test(path)) return null
  return value
}

/** ログインボタンを押したときに置く Cookie の文字列。戻り先が無ければ、前に覚えたものを消す */
export function loginReturnCookie(next: string | null | undefined, secure: boolean): string {
  const path = safeReturnPath(next)
  const tail = `Path=/; SameSite=Lax${secure ? '; Secure' : ''}`
  return path
    ? `${LOGIN_RETURN_COOKIE}=${encodeURIComponent(path)}; Max-Age=${LOGIN_RETURN_MAX_AGE}; ${tail}`
    : `${LOGIN_RETURN_COOKIE}=; Max-Age=0; ${tail}`
}
