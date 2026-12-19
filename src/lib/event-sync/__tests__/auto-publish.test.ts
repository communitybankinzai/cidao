import { describe, expect, it } from 'vitest'
import { decideSiteAutoPublish, insertedLabel, isSiteAutoPublishSource, parseSiteAutoPublishState } from '../auto-publish'

const TODAY = '2026-12-19'
const row = (over: Partial<{ title: string; location: string; online_flag: boolean; start_at: string; end_at: string }> = {}) => ({
  title: 'いんざい Dog Marche',
  location: '木下駅前にぎわい広場',
  online_flag: false,
  start_at: '2026-12-19T01:30:00Z',
  end_at: '2026-12-19T07:00:00Z',
  ...over,
})

describe('decideSiteAutoPublish', () => {
  it('欠けが無ければ公開', () => {
    expect(decideSiteAutoPublish(row(), TODAY, false)).toEqual({ publish: true })
  })
  it('止めているときは下書き', () => {
    expect(decideSiteAutoPublish(row(), TODAY, true)).toEqual({ publish: false, reason: '自動公開を止めている' })
  })
  it('題名・会場が読めないものは下書き（オンラインなら会場なしでよい）', () => {
    expect(decideSiteAutoPublish(row({ title: '（題名なし）' }), TODAY, false)).toMatchObject({ publish: false, reason: '題名が読めない' })
    expect(decideSiteAutoPublish(row({ location: ' ' }), TODAY, false)).toMatchObject({ publish: false, reason: '会場が読めない' })
    expect(decideSiteAutoPublish(row({ location: '', online_flag: true }), TODAY, false)).toEqual({ publish: true })
  })
  it('終わった催しと半年より先は下書き。会期中の期間の催しは公開', () => {
    expect(decideSiteAutoPublish(row({ start_at: '2026-12-10T01:00:00Z', end_at: '2026-12-18T07:00:00Z' }), TODAY, false)).toMatchObject({ reason: '終わった催し' })
    expect(decideSiteAutoPublish(row({ start_at: '2027-08-01T01:00:00Z', end_at: '2027-08-01T03:00:00Z' }), TODAY, false)).toMatchObject({ publish: false })
    expect(decideSiteAutoPublish(row({ start_at: '2026-12-10T01:00:00Z', end_at: '2026-12-26T07:00:00Z' }), TODAY, false)).toEqual({ publish: true })
  })
})

describe('止める仕組みの設定', () => {
  it('知らない取り込み元や壊れた値は無視する', () => {
    expect(parseSiteAutoPublishState(null)).toEqual({ stopped: {} })
    expect(parseSiteAutoPublishState({ stopped: { bighop: { changed_at: 't', via: 'admin' }, foo: { changed_at: 't' }, inzainet: 1 } })).toEqual({
      stopped: { bighop: { changed_at: 't', via: 'admin' } },
    })
    expect(isSiteAutoPublishSource('inzai-city-calendar')).toBe(true)
    expect(isSiteAutoPublishSource('instagram-hashtag')).toBe(false)
  })
  it('結果の1行：公開は従来どおり、下書きは理由付き', () => {
    expect(insertedLabel(TODAY, 'A', { publish: true })).toBe('2026-12-19 A')
    expect(insertedLabel(TODAY, 'A', { publish: false, reason: '会場が読めない' })).toBe('2026-12-19 A 〔下書き：会場が読めない〕')
  })
})
