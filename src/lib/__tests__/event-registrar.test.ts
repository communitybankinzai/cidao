// 代理登録の「だれが・どの経路で」の表示（運営だけに見せる）
import { describe, expect, it } from 'vitest'
import { countByRegistrar, registrarName, registrarRouteLabel } from '@/lib/event-registrar'

const base = { proxy_registration: true, organizer_id: 'm1' }

describe('登録の経路', () => {
  it('取り込み元があれば、その名前を出す', () => {
    expect(registrarRouteLabel({ ...base, external_source: 'inzai-city-calendar' })).toBe('市のイベントカレンダー（自動）')
  })
  it('知らない取り込み元は、元の名前を添えて出す', () => {
    expect(registrarRouteLabel({ ...base, external_source: 'new-source' })).toBe('取り込み（new-source）')
  })
  it('取り込み元が無く、出典が登録フォームなら「登録フォーム」', () => {
    expect(registrarRouteLabel({ ...base, proxy_source_url: 'https://cidao.vercel.app/events/new' })).toBe('登録フォーム')
  })
  it('どちらでもなければ「データの直接登録」', () => {
    expect(registrarRouteLabel({ ...base, proxy_source_url: 'https://example.com/a' })).toBe('データの直接登録')
  })
})

describe('登録した人の名前', () => {
  it('会員なら「さん」を付ける', () => {
    expect(registrarName(base, 'ゆう', 'bot')).toBe('ゆうさん')
  })
  it('取り込み用の会員は、人でないと分かる名前にする', () => {
    expect(registrarName({ ...base, organizer_id: 'bot' }, '取り込み', 'bot')).toBe('自動の登録（取り込み・AIの代行）')
  })
  it('会員が見つからなければ「退会した会員」', () => {
    expect(registrarName(base, null, 'bot')).toBe('退会した会員')
    expect(registrarName(base, '  ', undefined)).toBe('退会した会員')
  })
})

describe('登録者ごとの件数', () => {
  it('多い順に並べる', () => {
    const rows = [{ organizer_id: 'a' }, { organizer_id: 'b' }, { organizer_id: 'b' }]
    expect(countByRegistrar(rows)).toEqual([{ id: 'b', count: 2 }, { id: 'a', count: 1 }])
  })
})
