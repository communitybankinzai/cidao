// オプチャの書き込みを貼る（2026-12-22）：書き込みごとに分け、名前を消す
import { describe, expect, it } from 'vitest'
import { parseOpenchatPaste, pastedPostedAt } from '../disaster-openchat-paste'

describe('オプチャの貼り付けを分ける', () => {
  it('トーク履歴の保存形式（時刻・名前・本文のタブ区切り）から名前を消す', () => {
    const raw = '[LINE] 【交通】印西市とその周辺の交通情報のトーク履歴\n保存日時：2026/12/22 19:00\n\n2026/12/22(月)\n07:08\tやまだ\t栄橋凍結してます\n追突あり\n07:35\tすずき\t"大森交差点\n日陰が凍ってる"\n08:00\tたなか\tたなかが参加しました\n08:01\tたなか\t[スタンプ]'
    expect(parseOpenchatPaste(raw, '2026-12-01')).toEqual([
      { date: '2026-12-22', time: '07:08', text: '栄橋凍結してます\n追突あり' },
      { date: '2026-12-22', time: '07:35', text: '大森交差点\n日陰が凍ってる' },
    ])
  })
  it('[名前] 時刻 本文 の形と、午前午後の時刻', () => {
    expect(parseOpenchatPaste('[やまだ] 午前7:08 464号スリップ多発\n[すずき] 午後1:05 解消しました', '2026-12-22')).toEqual([
      { date: '2026-12-22', time: '07:08', text: '464号スリップ多発' },
      { date: '2026-12-22', time: '13:05', text: '解消しました' },
    ])
  })
  it('時刻の無い1件だけのコピーは全体を1件、@メンションは消す（続けて書いた本文は残す）', () => {
    expect(parseOpenchatPaste('@やまだ 吉高交差点 凍結なし\nでした', '2026-12-22')).toEqual([{ date: '2026-12-22', time: null, text: '吉高交差点 凍結なし\nでした' }])
    expect(parseOpenchatPaste('@やまださん栄橋凍結', '2026-12-22')[0].text).toBe('@やまださん栄橋凍結')
  })
  it('空や雑音だけなら0件', () => {
    expect(parseOpenchatPaste('  \n[写真]\n', '2026-12-22')).toEqual([])
  })
  it('時刻は日本時間で ISO に、未来や時刻なしは今', () => {
    const now = new Date('2026-12-22T10:00:00Z')
    expect(pastedPostedAt({ date: '2026-12-22', time: '07:08' }, now)).toBe('2026-12-21T22:08:00.000Z')
    expect(pastedPostedAt({ date: '2026-12-22', time: '23:00' }, now)).toBe(now.toISOString())
    expect(pastedPostedAt({ date: '2026-12-22', time: null }, now)).toBe(now.toISOString())
  })
})
