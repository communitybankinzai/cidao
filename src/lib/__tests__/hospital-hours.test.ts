import { describe, expect, it } from 'vitest'
import { HOSPITALS, hospitalHoursFor, matchesHospitalDept, normalizeDeptWord } from '@/lib/hospitals'
import { HOSPITAL_HOURS, HOSPITAL_HOURS_AS_OF, HOSPITAL_HOURS_DAYS } from '@/lib/hospital-hours'

// 病院マップの「診療科で探す」と診療時間（2026-12-07 事業主決定A）
describe('病院マップ：診療科で探す', () => {
  it('「形成外科」で、形成外科を診ている3か所が出る', () => {
    const names = HOSPITALS.filter((h) => matchesHospitalDept(h, '形成外科')).map((h) => h.name)
    expect(names).toEqual(expect.arrayContaining(['コスモス皮膚科', '日本医科大学千葉北総病院', '印西総合病院']))
  })

  it('書き方の揺れをそろえる（全角・皮フ・いんこう・末尾の科）', () => {
    expect(normalizeDeptWord('形成外科')).toBe(normalizeDeptWord('形成外'))
    expect(normalizeDeptWord('皮フ科')).toBe(normalizeDeptWord('皮膚科'))
    expect(normalizeDeptWord('耳鼻いんこう科')).toBe(normalizeDeptWord('耳鼻咽喉科'))
    expect(normalizeDeptWord(' アレルギー科 ')).toBe('アレルギー')
  })

  it('空のときは全部、どこにも無い科は0件', () => {
    expect(HOSPITALS.filter((h) => matchesHospitalDept(h, '')).length).toBe(HOSPITALS.length)
    expect(HOSPITALS.filter((h) => matchesHospitalDept(h, '宇宙医学科')).length).toBe(0)
  })
})

describe('病院マップ：診療時間', () => {
  it('時点があり、時間のある医療機関はどれも一覧にある', () => {
    expect(HOSPITAL_HOURS_AS_OF).toMatch(/^\d{4}年\d{1,2}月\d{1,2}日$/)
    const ids = new Set(HOSPITALS.map((h) => h.id))
    const keys = Object.keys(HOSPITAL_HOURS)
    expect(keys.length).toBeGreaterThan(50)
    for (const id of keys) expect(ids.has(id), id).toBe(true)
  })

  it('曜日は8つ（月〜日・祝）で、時間は「9:00–12:00」の形', () => {
    for (const groups of Object.values(HOSPITAL_HOURS)) {
      for (const g of groups) {
        expect(g.t.length).toBe(HOSPITAL_HOURS_DAYS.length)
        expect(g.d.length).toBeGreaterThan(0)
        for (const t of g.t) if (t) expect(t).toMatch(/^\d{1,2}:\d{2}–\d{1,2}:\d{2}( \/ \d{1,2}:\d{2}–\d{1,2}:\d{2})*$/)
      }
    }
  })

  it('探している診療科の時間割を先に出す', () => {
    const cosmos = HOSPITALS.find((h) => h.name === 'コスモス皮膚科')!
    expect(hospitalHoursFor(cosmos, '形成外科')[0].d).toContain('形成外科')
    expect(hospitalHoursFor(cosmos).length).toBe((HOSPITAL_HOURS[cosmos.id] ?? []).length)
  })
})
