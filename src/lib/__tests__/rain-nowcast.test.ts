import { describe, expect, it } from 'vitest'
import {
  isQuietHour,
  maxMmhAround,
  mmhOfPixel,
  parseJmaTime,
  pickTimes,
  pickTownsToNotify,
  rainLabel,
  rainNotice,
  readTownRain,
  tilePixelOf,
  tileUrl,
  type NowcastTime,
  type RgbaTile,
} from '@/lib/rain-nowcast'
import { TOWN_CENTERS } from '@/lib/town-centers'

// 雨の前のお知らせ（2026-12-19 事業主決定B）の検査。色は気象庁のナウキャストのタイルで実測したもの
const BLUE1: [number, number, number] = [160, 210, 255] // 1〜5mm/h
const YELLOW: [number, number, number] = [250, 245, 0] // 20〜30mm/h
const PALE: [number, number, number] = [242, 242, 255] // 0〜1mm/h

function tile(paint: { px: number; py: number; rgb: [number, number, number] }[] = []): RgbaTile {
  const data = new Uint8Array(256 * 256 * 4)
  for (const p of paint) {
    const i = (p.py * 256 + p.px) * 4
    data.set([...p.rgb, 255], i)
  }
  return { width: 256, height: 256, data }
}

const times = (base: string, mins: number[]): NowcastTime[] =>
  mins.map((m) => {
    const d = new Date(parseJmaTime(base).getTime() + m * 60_000)
    const s = d.toISOString().replace(/[-:T]/g, '').slice(0, 14)
    return { basetime: base, validtime: s }
  })

describe('rain-nowcast', () => {
  it('色を雨の強さに読む。透明・知らない色は雨なし', () => {
    expect(mmhOfPixel(...BLUE1, 255)).toBe(1)
    expect(mmhOfPixel(...YELLOW, 255)).toBe(20)
    expect(mmhOfPixel(...PALE, 255)).toBe(0)
    expect(mmhOfPixel(0, 0, 0, 0)).toBeNull()
    expect(mmhOfPixel(1, 2, 3, 255)).toBeNull()
    expect(rainLabel(1)).toBe('雨')
    expect(rainLabel(10)).toBe('やや強い雨')
    expect(rainLabel(30)).toBe('激しい雨')
  })

  it('印西の中心はズーム10のタイル 910/402 に入る（気象庁のタイルで実測した位置）', () => {
    expect(tilePixelOf(35.8323, 140.1458)).toMatchObject({ x: 910, y: 402 })
    const t: NowcastTime = { basetime: '20261219093500', validtime: '20261219100500' }
    expect(tileUrl(t, 910, 402)).toBe('https://www.jma.go.jp/bosai/jmatile/data/nowc/20261219093500/none/20261219100500/surf/hrpns/10/910/402.png')
  })

  it('町の中心のまわり3×3画素のいちばん強い雨を読む。外は見ない', () => {
    const t = tile([{ px: 11, py: 10, rgb: BLUE1 }, { px: 13, py: 10, rgb: YELLOW }])
    expect(maxMmhAround(t, 10, 10)).toBe(1)
    expect(maxMmhAround(t, 0, 0)).toBeNull()
    expect(maxMmhAround(tile([{ px: 0, py: 0, rgb: BLUE1 }]), 0, 0)).toBe(1)
  })

  it('いまの観測と、同じ発表の30分先までの予報を選ぶ', () => {
    const base = '20261219093500'
    const n1: NowcastTime[] = [{ basetime: base, validtime: base }, { basetime: '20261219093000', validtime: '20261219093000' }]
    const n2 = [...times(base, [60, 35, 30, 5, 10]), ...times('20261219093000', [5])]
    const r = pickTimes(n1, n2)
    expect(r.now.basetime).toBe(base)
    expect(r.ahead.map((t) => t.validtime)).toEqual(['20261219094000', '20261219094500', '20261219100500'])
    expect(() => pickTimes([], n2)).toThrow()
  })

  it('町ごとに、いまと30分以内の雨を読み、同じタイルは1回だけ読む', async () => {
    const base = '20261219093500'
    const now: NowcastTime = { basetime: base, validtime: base }
    const ahead = times(base, [5, 10, 15])
    const town = Object.keys(TOWN_CENTERS)[0]
    const [lat, lon] = TOWN_CENTERS[town]
    const tp = tilePixelOf(lat, lon)
    const urls: string[] = []
    const rains = await readTownRain([town, town, 'ない町'], { now, ahead }, async (url) => {
      urls.push(url)
      if (url.includes(`/${ahead[1].validtime}/`)) return tile([{ px: tp.px, py: tp.py, rgb: BLUE1 }])
      if (url.includes(`/${ahead[2].validtime}/`)) return tile([{ px: tp.px, py: tp.py, rgb: YELLOW }])
      return tile()
    })
    expect(rains).toHaveLength(2) // 知らない町は外す
    expect(rains[0]).toMatchObject({ town, nowMmh: null, peakMmh: 20 })
    expect(rains[0].startAt?.toISOString()).toBe('2026-12-19T09:45:00.000Z')
    expect(urls).toHaveLength(4) // いま＋3つの時刻。2つ目の同じ町では読み直さない
  })

  it('いま降っていない町・3時間以内に送っていない町だけを選ぶ', () => {
    const now = new Date('2026-12-19T03:00:00Z')
    const startAt = new Date('2026-12-19T03:20:00Z')
    const rains = [
      { town: 'A', nowMmh: null, startAt, peakMmh: 1 },
      { town: 'B', nowMmh: 5, startAt, peakMmh: 5 }, // いま降っている
      { town: 'C', nowMmh: 0, startAt, peakMmh: 1 }, // 0〜1mm/h はまだ降っていない扱い
      { town: 'D', nowMmh: null, startAt: null, peakMmh: null }, // 来ない
      { town: 'E', nowMmh: null, startAt, peakMmh: 1 }, // 2時間前に送った
      { town: 'F', nowMmh: null, startAt, peakMmh: 1 }, // 4時間前に送った
    ]
    const last = new Map([
      ['E', new Date('2026-12-19T01:00:00Z')],
      ['F', new Date('2026-12-18T23:00:00Z')],
    ])
    expect(pickTownsToNotify(rains, last, now).map((r) => r.town)).toEqual(['A', 'C', 'F'])
  })

  it('文面に町名・降りだす時刻（日本時間）・強さを入れる', () => {
    const n = rainNotice({ town: '大森', nowMmh: null, startAt: new Date('2026-12-19T03:05:00Z'), peakMmh: 10 })
    expect(n.title).toBe('☔ まもなくやや強い雨（大森）')
    expect(n.body).toContain('12時05分ごろから降りだす見込み')
    expect(n.body).toContain('気象庁')
  })

  it('夜22時〜朝6時（日本時間）は送らない', () => {
    expect(isQuietHour(new Date('2026-12-19T13:00:00Z'))).toBe(true) // 22:00
    expect(isQuietHour(new Date('2026-12-19T20:59:00Z'))).toBe(true) // 5:59
    expect(isQuietHour(new Date('2026-12-19T21:00:00Z'))).toBe(false) // 6:00
    expect(isQuietHour(new Date('2026-12-19T12:59:00Z'))).toBe(false) // 21:59
  })
})
