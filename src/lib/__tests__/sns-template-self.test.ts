import { describe, expect, it } from 'vitest'
import { CBI_ORG_ID } from '../freefree-endorsement'
import { generateSnsContent, type SnsMedium, type SnsTarget } from '../sns-template'

const MEDIA: SnsMedium[] = ['threads', 'facebook', 'instagram', 'x', 'line']
const now = Date.parse('2026-12-28T11:30:00+09:00')
const text = (poster_name: string | null, m: SnsMedium, poster_org_id: string | null = null) => {
  const t: SnsTarget = {
    target_type: 'freefree', target_id: 'x', title: '出店者募集', body: '本文', category: 'event',
    location: '牧の原モア北口広場 ほか', poster_name, poster_org_id, end_date: '2027-01-22',
  }
  return generateSnsContent(t, m, now)
}

describe.each(MEDIA)('掲示板のSNS紹介文の書き出し（%s）', (m) => {
  it('CBI の団体として載せたら、団体名が何であっても「お知らせ」と書く', () => {
    for (const name of ['CBI（Community Bank Inzai）', '新しい名前の会', null]) {
      const s = text(name, m, CBI_ORG_ID)
      expect(s).toContain('CBIからのお知らせです。')
      expect(s).not.toContain('応援しています。')
    }
  })

  it.each([
    'CBI', 'ＣＢＩ', 'cbi', ' CBI 事務局', 'CBI（Community Bank Inzai）', 'Community Bank INZAI', 'Community  Bank Inzai（CBI）',
    'コミュニティバンク印西', 'コミュニティーバンク印西',
  ])('名前を手で入れた代理投稿でも「CBIさん」と書かない：%s', (name) => {
    const s = text(name, m)
    expect(s).toContain('CBIからのお知らせです。')
    expect(s).not.toContain('応援しています。')
  })

  it.each(['いんざい落語愛好会（CBI掲載）', '印西市×CBI', '会CBI'])('名前の途中に CBI が入るときは、名指しをせずに紹介する：%s', (name) => {
    const s = text(name, m)
    expect(s).toContain('CBIは、印西で続けられているこの活動を応援しています。')
    expect(s).not.toContain(name)
  })

  it('ほかの団体は、これまでどおり名指しで応援する', () => {
    expect(text('いんざい落語愛好会', m, 'other-org')).toContain('CBIは、いんざい落語愛好会さんの地域での活動を応援しています。')
    expect(text('CBIS合唱団', m)).toContain('CBIは、CBIS合唱団さんの')
    expect(text('フードバンクISS', m)).toContain('CBIは、フードバンクISSさんの')
  })
})
