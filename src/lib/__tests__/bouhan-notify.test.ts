import { describe, expect, it } from 'vitest'
import { baseTownName, bouhanNotice, parseInzaiSuspTsv, pickFresh, townsNear } from '@/lib/bouhan-notify'

// 近くの不審者情報のお知らせ（2026-12-08 事業主決定A）の検査。行の形は県警の一覧（susp.tsv）に合わせた作り物
const row = (id: string, address: string, code: string, registered: string, extra: string[] = []) =>
  [id, '5', '2026-10-06 17:20:00', address, code, '男', '', '', '', '', '', '黒色', '', '', '', '', '徒歩', '説明', ...extra, registered].join('\t')

describe('bouhan-notify', () => {
  it('印西市の行だけを取り出し、載った時刻を日本時間で読む', () => {
    const tsv = [
      row('1', '印西市中央南２丁目', '12231038202', '2026-11-11 15:36:40.591376'),
      row('2', '千葉市中央区南町３丁目', '12101062003', '2026-11-11 15:36:40'),
    ].join('\n')
    const items = parseInzaiSuspTsv(tsv)
    expect(items.map((i) => i.id)).toEqual(['1'])
    expect(items[0].registeredAt.toISOString()).toBe('2026-11-11T06:36:40.000Z')
  })

  it('説明に区切りが混じって列が多い行でも、最後の日時を載った時刻にする', () => {
    const items = parseInzaiSuspTsv(row('3', '印西市草深', '12231034200', '2026-04-07 10:49:00', ['続き']))
    expect(items[0].registeredAt.toISOString()).toBe('2026-04-07T01:49:00.000Z')
  })

  it('載ってから7日以内で、まだ見ていないものだけ選ぶ', () => {
    const now = new Date('2026-11-15T00:00:00Z')
    const items = parseInzaiSuspTsv(
      [
        row('10', '印西市原山１丁目', '12231032001', '2026-11-11 15:36:40'),
        row('11', '印西市原山１丁目', '12231032001', '2026-10-08 13:45:47'),
        row('12', '印西市木下', '12231001000', '2026-11-12 09:00:00'),
      ].join('\n'),
    )
    expect(pickFresh(items, new Set(['12']), now).map((i) => i.id)).toEqual(['10'])
  })

  it('町名の一覧で代用するときの町名（全角数字と丁目を外す）', () => {
    expect(baseTownName('印西市中央南２丁目')).toBe('中央南')
    expect(baseTownName('印西市木下')).toBe('木下')
  })

  it('地点の近くの町を返す（中央南二丁目の地点なら、中央南が入る）', () => {
    const towns = townsNear([35.798218, 140.113663])
    expect(towns.some((t) => t.startsWith('中央南'))).toBe(true)
    expect(towns).not.toContain('大森')
  })

  it('お知らせに番地・日時・事案の中身を入れない', () => {
    const n = bouhanNotice('高花')
    expect(n.title).toContain('高花')
    expect(`${n.title}${n.body}`).not.toMatch(/丁目|露出|盗撮|声かけ|\d+月\d+日/)
  })
})
