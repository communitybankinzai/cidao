// 凍結・積雪の地点登録の受け付け（2026-12-22）
import { describe, expect, it } from 'vitest'
import { parseIceReport, pathMidpoint, toPublicIce } from '../disaster-ice-reports'
import { matchesScope, type MonitorItem } from '../disaster-sns-monitor'

const now = Date.parse('2026-12-22T09:00:00Z')
const ok = { deviceId: 'device_12345', kind: 'ice', lat: 35.8326, lng: 140.1456 }

describe('凍結の地点登録', () => {
  it('印西市内の1地点を受け、見た時刻が無ければ今にする', () => {
    const r = parseIceReport(ok, now)
    expect('row' in r && r.row).toMatchObject({ kind: 'ice', latitude: 35.8326, longitude: 140.1456, observed_at: '2026-12-22T09:00:00.000Z' })
  })
  it('知らない種類は凍結、メモは空白を詰めて120字まで', () => {
    const r = parseIceReport({ ...ok, kind: 'x', note: ' 橋の上が  ツルツル '.padEnd(300, 'あ') }, now)
    expect('row' in r && r.row.kind).toBe('ice')
    expect('row' in r && r.row.note.startsWith('橋の上が ツルツル')).toBe(true)
    expect('row' in r && r.row.note.length).toBe(120)
  })
  it('範囲の外・24時間より前・未来・端末IDなしは受けない', () => {
    expect(parseIceReport({ ...ok, lat: 35.0 }, now)).toEqual({ error: 'out_of_area' })
    expect(parseIceReport({ ...ok, observedAt: '2026-12-21T08:00:00Z' }, now)).toEqual({ error: 'observed_too_old' })
    expect(parseIceReport({ ...ok, observedAt: '2026-12-22T10:00:00Z' }, now)).toEqual({ error: 'observed_in_future' })
    expect(parseIceReport({ ...ok, deviceId: 'x' }, now)).toEqual({ error: 'invalid_device_id' })
  })
  it('「溶けていた」も受け、一般向けの形でもそのまま返す', () => {
    const r = parseIceReport({ ...ok, kind: 'melted' }, now)
    expect('row' in r && r.row.kind).toBe('melted')
    expect(toPublicIce({ id: 'm', kind: 'melted', latitude: 35.8, longitude: 140.1, observed_at: 't', created_at: 'c', note: '' }).kind).toBe('melted')
  })
  it('一般向けの形に端末IDを出さない', () => {
    const p = toPublicIce({ id: 'a', kind: 'snow', latitude: 35.8, longitude: 140.1, observed_at: 't', created_at: 'c', note: '', device_id: 'secret', ip_hash: 'h', hidden: true })
    expect(p).toEqual({ id: 'a', kind: 'snow', lat: 35.8, lng: 140.1, observedAt: 't', createdAt: 'c', note: '' })
  })
})

const item = (text: string, query = '凍結'): MonitorItem => ({
  platform: 'threads', externalId: '1', permalink: 'https://www.threads.net/@a/post/1', username: 'a', text, commentsText: '',
  mediaUrl: '', timestamp: '2026-12-22T01:00:00Z', locationName: '', lat: null, lng: null, query, raw: {},
})

describe('SNS巡回で凍結の投稿を拾う', () => {
  it('場所語と凍結・スリップがあれば候補にする', () => {
    expect(matchesScope(item('印西の464号、路面凍結でスリップ事故'))).toBe(true)
    expect(matchesScope(item('千葉ニュータウン中央駅前の坂が凍ってて危ない'))).toBe(true)
  })
  it('場所語の無い凍結の話は候補にしない', () => {
    expect(matchesScope(item('北海道は路面凍結がひどい'))).toBe(false)
  })
})

describe('凍結の線の登録（2026-12-22）', () => {
  const line = [[35.8300, 140.1400], [35.8300, 140.1400], [35.8310, 140.1420], [35.8320, 140.1440]]
  it('線を受け、続けて同じ点はまとめ、地点には線の真ん中を入れる', () => {
    const r = parseIceReport({ deviceId: 'device_12345', kind: 'snow', path: line }, now)
    expect('row' in r).toBe(true)
    if (!('row' in r)) return
    expect(r.row.kind).toBe('snow')
    expect(r.row.path).toEqual([[35.83, 140.14], [35.831, 140.142], [35.832, 140.144]])
    expect(r.row.latitude).toBeCloseTo(35.831, 4)
    expect(r.row.longitude).toBeCloseTo(140.142, 4)
  })
  it('1点だけ・範囲外・10km超の線は受けない', () => {
    expect(parseIceReport({ ...ok, path: [[35.83, 140.14], [35.83, 140.14]] }, now)).toEqual({ error: 'invalid_path' })
    expect(parseIceReport({ ...ok, path: [[35.83, 140.14], [35.0, 140.14]] }, now)).toEqual({ error: 'out_of_area' })
    expect(parseIceReport({ ...ok, path: [[35.75, 140.0], [35.90, 140.3]] }, now)).toEqual({ error: 'path_too_long' })
    expect(parseIceReport({ ...ok, path: 'x' }, now)).toEqual({ error: 'invalid_path' })
  })
  it('線が無い行はこれまでどおり地点、線のある行は path も返す', () => {
    expect(parseIceReport(ok, now)).toMatchObject({ row: { path: null } })
    const row = { id: 'a', kind: 'ice', latitude: 35.83, longitude: 140.14, path: [[35.83, 140.14], [35.831, 140.142]], observed_at: 't', created_at: 'c', note: '' }
    expect(toPublicIce(row).path).toEqual([[35.83, 140.14], [35.831, 140.142]])
    expect(toPublicIce({ ...row, path: null }).path).toBeUndefined()
    expect(pathMidpoint([[35.83, 140.14], [35.84, 140.14]])).toEqual([35.835, 140.14])
  })
})
