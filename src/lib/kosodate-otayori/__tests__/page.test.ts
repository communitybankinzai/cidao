import { describe, expect, it } from 'vitest'
import { issueFromKey, parseFacilityNames, parseOtayoriList, stemOfKey } from '../page'

const a = (key: string) => `<a href="./cmsfiles/contents/0000018/18918/${key}.pdf"><img src="./images/pdf.gif" alt=""> (ファイル名：${key}.pdf)</a>`

const LIST = `<p class="syosai_hiduke">[2026年12月25日]</p>
<div class="mol_attachfileblock"><p class="mol_attachfileblock_title"><strong>おたより1月</strong></p><ul><li>${a('kogituneR9.1')}</li><li>${a('newroomR9.1')}</li></ul></div>
<div class="mol_attachfileblock"><p class="mol_attachfileblock_title"><strong>おたより12月</strong></p><ul><li>${a('kogituneR8.12')}</li><li>${a('kogituneR8.12')}</li></ul></div>
<a href="https://example.com/other.pdf">外のPDF</a>`

const GUIDE = `<table><tr><th>施設名</th><th>12月</th></tr>
<tr><td> そうふけ児童館（印西市立ふれあい文化館）</td><td>${a('kogituneR8.12')}<br ></td></tr>
<tr><td> あひるルーム（私立小さな杜の保育園）<br >（注意）令和8年度は休止</td><td><br ></td></tr></table>`

describe('おたよりのページの解析', () => {
  it('ファイル名から号を読む', () => {
    expect(issueFromKey('kogituneR9.1')).toEqual({ year: 2027, month: 1 })
    expect(issueFromKey('wakupokaR8.12')).toEqual({ year: 2026, month: 12 })
    expect(issueFromKey('otayori')).toBeNull()
    expect(stemOfKey('kogituneR8.12')).toBe('kogitune')
  })

  it('案内ページの表から施設名を引き、断り書きは入れない', () => {
    const names = parseFacilityNames(GUIDE)
    expect(names.get('kogituneR8.12')).toBe('そうふけ児童館（印西市立ふれあい文化館）')
    expect(names.get('kogitune')).toBe('そうふけ児童館（印西市立ふれあい文化館）')
    expect([...names.values()].some((v) => v.includes('注意'))).toBe(false)
  })

  it('一覧の PDF に施設名と号を付ける（重複と市サイト以外は除く）', () => {
    const pdfs = parseOtayoriList(LIST, parseFacilityNames(GUIDE))
    expect(pdfs.map((p) => p.key)).toEqual(['kogituneR9.1', 'newroomR9.1', 'kogituneR8.12'])
    expect(pdfs[0]).toMatchObject({
      facility: 'そうふけ児童館（印西市立ふれあい文化館）',
      issue: { year: 2027, month: 1 },
      url: 'https://www.city.inzai.lg.jp/kosodatenavi/cmsfiles/contents/0000018/18918/kogituneR9.1.pdf',
    })
    expect(pdfs[1].facility).toBe('')
  })

  it('ファイル名に号が無いときは、見出しとページの日付から決める（年をまたぐ）', () => {
    const html = `[2026年12月25日] <strong>おたより1月</strong> ${a('kogitune')}`
    expect(parseOtayoriList(html, new Map())[0].issue).toEqual({ year: 2027, month: 1 })
  })
})
