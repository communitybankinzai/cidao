// 携帯電話会社ごとの通信障害のお知らせ（2026-12-24 事業主指示「その会社の人だけに届く通知」）。
// 会社の区分・通知の文面・受け口の合言葉。検出は CBI サイト側（inzai-disaster-map/pipeline/carrier_watch.py）。

import { createHmac, timingSafeEqual } from 'node:crypto'
import { DISASTER_MAP_URL } from '@/lib/cbi-site-urls'

export const MOBILE_CARRIERS = [
  { key: 'docomo', name: 'ドコモ', label: 'ドコモ（ahamo を含む）' },
  { key: 'au', name: 'au', label: 'au（UQ mobile・povo を含む）' },
  { key: 'softbank', name: 'ソフトバンク', label: 'ソフトバンク（ワイモバイル・LINEMO を含む）' },
  { key: 'rakuten', name: '楽天モバイル', label: '楽天モバイル' },
] as const

export type MobileCarrierKey = (typeof MOBILE_CARRIERS)[number]['key']

export function isMobileCarrier(value: unknown): value is MobileCarrierKey {
  return MOBILE_CARRIERS.some((c) => c.key === value)
}

/** フォームなどから来た値を、知っている会社だけ・重複なし・決まった順にする */
export function normalizeMobileCarriers(values: unknown): MobileCarrierKey[] {
  if (!Array.isArray(values)) return []
  return MOBILE_CARRIERS.map((c) => c.key).filter((key) => values.includes(key))
}

export function carrierAlertNotice(carrier: MobileCarrierKey, basis: unknown) {
  const name = MOBILE_CARRIERS.find((c) => c.key === carrier)!.name
  return {
    // 報道だけが根拠のときは「報道」、会社の公式の掲載があるときは「発表」と書き分ける
    title: basis === 'news' ? `${name}で通信障害の報道があります` : `${name}で通信障害の発表があります`,
    body: '防災MAPで状況を確かめられます',
    url: `${DISASTER_MAP_URL}?mode=cyber`,
  }
}

/**
 * 受け口の合言葉。消防通知（fireNotifyToken）と同じく Supabase のサービスキーから作る派生値で、
 * Vercel の環境変数は増やさない。CBI サイトの GitHub Actions の secret CARRIER_ALERT_KEY に同じ値を入れる。
 */
export function carrierAlertToken(serviceKey: string): string {
  return createHmac('sha256', serviceKey).update('disaster-carrier-alert').digest('hex')
}

export function verifyCarrierAlertToken(serviceKey: string, token: string | null | undefined): boolean {
  if (!serviceKey || !token) return false
  const expected = Buffer.from(carrierAlertToken(serviceKey), 'utf8')
  const given = Buffer.from(String(token), 'utf8')
  return expected.length === given.length && timingSafeEqual(expected, given)
}
