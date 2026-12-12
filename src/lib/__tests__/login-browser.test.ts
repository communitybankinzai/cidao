import { describe, expect, it } from 'vitest'
import { classifyLoginError, detectBrowser, detectPlatform, loginBrowserWarning } from '../login-browser'

const IOS_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const IOS_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1'
const IOS_INSTAGRAM = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.23.88 (iPhone15,3; iOS 18_1; ja_JP; ja; scale=3.00; 1290x2796; 657018930)'
const IOS_LINE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0'
const IOS_FACEBOOK = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.38.109;FBBV/1;FBDV/iPhone15,3;FBMD/iPhone;FBSN/iOS;FBSV/18.1;FBSS/3;FBLC/ja_JP]'
const IOS_THREADS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Barcelona 360.0.0.0 (iPhone15,3; iOS 18_1; ja_JP)'
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const ANDROID_SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36'
const PC_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

describe('detectBrowser / detectPlatform', () => {
  it.each([
    [IOS_SAFARI, 'safari', 'ios'],
    [IOS_CHROME, 'ios_chrome', 'ios'],
    [IOS_INSTAGRAM, 'instagram', 'ios'],
    [IOS_LINE, 'line', 'ios'],
    [IOS_FACEBOOK, 'facebook', 'ios'],
    [IOS_THREADS, 'threads', 'ios'],
    [ANDROID_CHROME, 'android_chrome', 'android'],
    [ANDROID_SAMSUNG, 'samsung', 'android'],
    [PC_CHROME, 'other', 'other'],
    ['', 'other', 'other'],
  ])('%#', (ua, browser, platform) => {
    expect(detectBrowser(ua)).toBe(browser)
    expect(detectPlatform(ua)).toBe(platform)
  })
})

describe('loginBrowserWarning', () => {
  it('アプリの中の画面では Safari で開き直す案内を出す', () => {
    expect(loginBrowserWarning(IOS_INSTAGRAM)).toEqual({ kind: 'in_app', label: 'Instagram' })
    expect(loginBrowserWarning(IOS_LINE)).toEqual({ kind: 'in_app', label: 'LINE' })
    expect(loginBrowserWarning(IOS_THREADS)).toEqual({ kind: 'in_app', label: 'Threads' })
  })
  it('iPhone の Chrome では Safari を勧める', () => {
    expect(loginBrowserWarning(IOS_CHROME)).toEqual({ kind: 'ios_non_safari', label: 'Chrome' })
  })
  it('Safari・Android の Chrome・パソコンでは案内しない', () => {
    expect(loginBrowserWarning(IOS_SAFARI)).toBeNull()
    expect(loginBrowserWarning(ANDROID_CHROME)).toBeNull()
    expect(loginBrowserWarning(ANDROID_SAMSUNG)).toBeNull()
    expect(loginBrowserWarning(PC_CHROME)).toBeNull()
  })
})

describe('classifyLoginError', () => {
  it('Supabase のエラー文を分ける', () => {
    expect(classifyLoginError('PKCE code verifier not found in storage. This can happen if ...')).toBe('pkce')
    expect(classifyLoginError('invalid flow state, no valid flow state found')).toBe('flow_state')
    expect(classifyLoginError('access_denied')).toBe('cancelled')
    expect(classifyLoginError('Database error saving new user')).toBe('other')
    expect(classifyLoginError(null)).toBe('other')
  })
})
