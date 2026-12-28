import { describe, expect, it } from 'vitest'
import { loginReturnCookie, safeReturnPath } from '../login-return'

describe('safeReturnPath（ログイン後の戻り先）', () => {
  it('CiDAO の中のページはそのまま通す', () => {
    for (const p of ['/', '/events', '/events/abc-123', '/events?ym=2027-01&tag=child', '/me?handoff=1#push', '/freefree/new']) {
      expect(safeReturnPath(p)).toBe(p)
    }
  })
  it('外のサイトへ飛ぶ形は通さない', () => {
    for (const p of ['https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', '@evil.example', '.evil.example', 'javascript:alert(1)', '/..//evil.example']) {
      expect(safeReturnPath(p)).toBeNull()
    }
  })
  it('ログイン画面・認証・API へは戻さない（名前が似たページは通す）', () => {
    for (const p of ['/login', '/login?next=/events', '/auth/callback', '/api/metaverse-auth']) expect(safeReturnPath(p)).toBeNull()
    expect(safeReturnPath('/login-help')).toBe('/login-help')
  })
  it('空・長すぎる値は通さない', () => {
    expect(safeReturnPath(null)).toBeNull()
    expect(safeReturnPath('')).toBeNull()
    expect(safeReturnPath('/' + 'a'.repeat(300))).toBeNull()
  })
})

describe('loginReturnCookie', () => {
  it('戻り先を覚える', () => {
    expect(loginReturnCookie('/events/a?x=1', true)).toBe('cidao_login_return=%2Fevents%2Fa%3Fx%3D1; Max-Age=1800; Path=/; SameSite=Lax; Secure')
  })
  it('戻り先が無い・使えないときは、前に覚えたものを消す', () => {
    expect(loginReturnCookie(null, false)).toBe('cidao_login_return=; Max-Age=0; Path=/; SameSite=Lax')
    expect(loginReturnCookie('//evil.example', false)).toContain('Max-Age=0')
  })
})
