import { createHmac, randomInt } from 'node:crypto'

/**
 * ホーム画面のCiDAOへのログインの引き継ぎ（2026-12-07 事業主決定A）。
 * Safari でログイン中の本人に 6けたの番号を出し、ホーム画面の CiDAO で入れるとログインする。
 * LINE のパスワードを忘れていて、ホーム画面への移行（プッシュ通知の設定）が進まない人のため。
 * 表と内部用アドレスの付け外しは supabase/migrations/20261207200000_login_handoff.sql。
 */

/** 番号の有効時間 */
export const HANDOFF_TTL_MS = 30 * 60 * 1000
/** 1人が1時間に出せる番号の数 */
export const HANDOFF_MAX_ISSUES_PER_HOUR = 5
/** 入れ間違いを数える時間 */
export const HANDOFF_FAIL_WINDOW_MS = 15 * 60 * 1000
/** 同じ回線（IP）の入れ間違いの上限（この時間内） */
export const HANDOFF_MAX_FAILS_PER_IP = 5
/** 全体の入れ間違いの上限（総当たり対策・この時間内） */
export const HANDOFF_MAX_FAILS_TOTAL = 50

/** 6けたの番号（先頭の0も含む） */
export function generateHandoffCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

export { normalizeHandoffCode } from './login-handoff-format'

/** 番号・IP をそのまま持たないための HMAC（鍵はサーバーだけが持つ） */
export function handoffHash(value: string, key: string): string {
  if (!key) throw new Error('handoff key missing')
  return createHmac('sha256', key).update(`cidao-handoff:${value}`).digest('hex')
}
