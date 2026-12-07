// ごみの日（/gomi・2026-12-07 事業主決定A）。町名を選ぶと、その地区の収集曜日と「きょう・あした出せるごみ」を出す。
// 出典：印西市「資源物とごみの分け方・出し方」https://www.city.inzai.lg.jp/0000001685.html（2026-09-10 更新）の表を写した。
// 写したのは曜日の決まりだけ（日付ごとの予定表は写さない）。
// - 祝日も収集する（市の「資源物、ごみは祝日も収集」0000001660）
// - 年末年始（12/31〜1/3）は収集なし（市の「年末年始のごみ収集のお知らせ」0000011827・2026-11-10 更新）。
//   年末の最後の日・年始の最初の日は地区ごとの予定表（PDF）で確かめてもらう
// - 「第1・第3」は、その月の何回目のその曜日か（1〜7日＝1回目、8〜14日＝2回目…）。5回目の週は燃やさない・有害は無い
// クライアントの画面と、前日のお知らせ（cron）の両方が読むので、サーバー専用の処理は置かない。

export const GOMI_SOURCE_URL = 'https://www.city.inzai.lg.jp/0000001685.html'
export const GOMI_YEAR_END_URL = 'https://www.city.inzai.lg.jp/0000011827.html'
export const GOMI_APP_URL = 'https://www.city.inzai.lg.jp/0000006906.html'
export const GOMI_SODAI_URL = 'https://www.city.inzai.lg.jp/0000009256.html'
export const GOMI_SOURCE_AS_OF = '2026-09-10'
export const GOMI_SODAI_TEL = '0476-80-8686'

export type GomiKind = 'moyasu' | 'moyasanai' | 'yugai' | 'shigen'

export const GOMI_KINDS: { key: GomiKind; label: string; short: string; color: string }[] = [
  { key: 'moyasu', label: '燃やすごみ', short: '燃やす', color: '#dc2626' },
  { key: 'moyasanai', label: '燃やさないごみ', short: '燃やさない', color: '#2563eb' },
  { key: 'yugai', label: '有害ごみ', short: '有害', color: '#7c3aed' },
  { key: 'shigen', label: '資源物', short: '資源', color: '#16a34a' },
]

export const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'] as const

/** 月に2回の収集：その曜日の何回目か（[1,3]＝第1・第3、[2,4]＝第2・第4） */
type Monthly = { wd: number; weeks: readonly [number, number] }

export type GomiArea = {
  /** 収集区域の番号（市の表の上からの順。投票の地域別集計にも使う） */
  id: string
  towns: readonly string[]
  /** 燃やすごみ（毎週2回）の曜日 0=日〜6=土 */
  moyasu: readonly [number, number]
  moyasanai: Monthly
  yugai: Monthly
  /** 資源物（毎週）の曜日 */
  shigen: number
}

const M1 = [1, 3] as const
const M2 = [2, 4] as const

// 曜日：0=日 1=月 2=火 3=水 4=木 5=金 6=土
export const GOMI_AREAS: readonly GomiArea[] = [
  {
    id: 'a01',
    towns: ['大森', '西埜原', '七畝割', '六軒', '中の口', '発作上', '発作下', '亀成'],
    moyasu: [1, 4], moyasanai: { wd: 2, weeks: M2 }, yugai: { wd: 2, weeks: M2 }, shigen: 5,
  },
  {
    id: 'a02',
    towns: ['西の原', '東の原', '牧の原', '牧の台', '原（千葉ニュータウン）'],
    moyasu: [1, 4], moyasanai: { wd: 3, weeks: M2 }, yugai: { wd: 3, weeks: M2 }, shigen: 2,
  },
  {
    id: 'a03',
    towns: ['木下（上町・下町・幸町）', '木下東', '竹袋', '木下南'],
    moyasu: [1, 4], moyasanai: { wd: 5, weeks: M2 }, yugai: { wd: 5, weeks: M2 }, shigen: 3,
  },
  {
    id: 'a04',
    towns: ['宗甫', '石道台', '七軒屋', '内川', '寺台', '仲の側', '柏木台', '原（草深）', '結縁寺', '松崎'],
    moyasu: [2, 5], moyasanai: { wd: 5, weeks: M2 }, yugai: { wd: 5, weeks: M2 }, shigen: 3,
  },
  {
    id: 'a05',
    towns: ['鹿黒', '鹿黒南', '泉', '草深上', '多々羅田', '船尾', '戸神', '戸神台', '武西', '武西学園台', '中央南', '中央北', '内野', '原山', '高花'],
    moyasu: [2, 5], moyasanai: { wd: 3, weeks: M2 }, yugai: { wd: 3, weeks: M2 }, shigen: 1,
  },
  {
    id: 'a06',
    towns: ['古新田'],
    moyasu: [2, 5], moyasanai: { wd: 4, weeks: M2 }, yugai: { wd: 4, weeks: M2 }, shigen: 1,
  },
  {
    id: 'a07',
    towns: ['別所', '鳴沢'],
    moyasu: [2, 5], moyasanai: { wd: 4, weeks: M2 }, yugai: { wd: 4, weeks: M2 }, shigen: 3,
  },
  {
    id: 'a08',
    towns: ['本郷', '宮内', '白幡', '浦部', '浦幡新田', '小倉', '和泉', '木刈', '牧の木戸', '大塚', '小倉台', '高西新田'],
    moyasu: [3, 6], moyasanai: { wd: 1, weeks: M2 }, yugai: { wd: 1, weeks: M2 }, shigen: 4,
  },
  {
    id: 'a09',
    towns: ['平岡', '馬場', '小林牧場', '小林台方', '小林新田', '砂田', '小林北', '小林浅間', '小林大門下'],
    moyasu: [3, 6], moyasanai: { wd: 4, weeks: M2 }, yugai: { wd: 4, weeks: M2 }, shigen: 2,
  },
  {
    id: 'a10',
    towns: ['岩戸', '大廻', '鎌苅', '瀬戸', '造谷', 'つくりや台', '萩原', '平賀', '平賀学園台', '舞姫', '松虫', '美瀬', '師戸', '山田', '吉高', '吉田', '若萩'],
    moyasu: [1, 4], moyasanai: { wd: 2, weeks: M1 }, yugai: { wd: 2, weeks: M1 }, shigen: 3,
  },
  {
    id: 'a11',
    towns: [
      '安食卜杭', '和泉屋', '押付', '笠神', '川向', '行徳', '荒野', '酒直卜杭', '桜野', '佐野屋', '下井', '下曽根', '将監', '甚兵衛',
      '滝', '滝野', '立埜原', '角田', '中', '中田切', '中根', '長門屋', '萩埜', '松木', 'みどり台', '本埜小林', '物木', '竜腹寺',
      'レーベンプラッツ印西牧の原ブランクラス',
    ],
    moyasu: [2, 5], moyasanai: { wd: 3, weeks: M1 }, yugai: { wd: 3, weeks: M1 }, shigen: 1,
  },
]

// 粗大ごみ（要申込）の収集曜日。市の表の地区名は上の表と少し違う（「発作」「木下」「草深」「小林」など）ので、
// 町名がそのまま載っているか、下の SODAI_ALIAS で言い換えられるときだけ曜日を出す。分からないときは「申し込みのときに案内されます」
const SODAI_DAYS: { wd: number; towns: readonly string[] }[] = [
  { wd: 2, towns: ['浦部', '小倉', '和泉', '白幡', '浦幡新田', '高西新田', '浦部村新田', '木刈', '大塚', '小倉台', '牧の木戸'] },
  {
    wd: 3,
    towns: ['船尾', '武西', '戸神', '戸神台', '結縁寺', '多々羅田', '松崎', '草深', '泉', '高花', '小林', '小林北', '小林浅間', '小林大門下', '武西学園台', '中央南', '中央北'],
  },
  {
    wd: 4,
    towns: [
      '内野', '原山', '安食卜杭', '和泉屋', '押付', '笠神', '川向', '行徳', '荒野', '酒直卜杭', '桜野', '佐野屋', '下井', '下曽根', '将監', '甚兵衛',
      '滝', '滝野', '立埜原', '角田', '中', '中田切', '中根', '長門屋', '萩埜', '松木', 'みどり台', '本埜小林', '物木', '竜腹寺',
    ],
  },
  {
    wd: 5,
    towns: [
      '木下', '木下南', '木下東', '竹袋', '平岡', '別所', '宗甫', '大森', '鹿黒', '鹿黒南', '亀成', '発作', '相嶋', '浅間前', '西の原', '原', '東の原',
      '牧の原', '牧の台', '岩戸', '大廻', '鎌苅', '瀬戸', '造谷', 'つくりや台', '萩原', '平賀', '平賀学園台', '舞姫', '松虫', '美瀬', '師戸', '山田',
      '吉高', '吉田', '若萩',
    ],
  },
]
const SODAI_ALIAS: Record<string, string> = {
  発作上: '発作',
  発作下: '発作',
  '木下（上町・下町・幸町）': '木下',
  '原（千葉ニュータウン）': '原',
}

/** 選べる町名（市の表の順）と、その町名の収集区域 */
export const GOMI_TOWNS: { town: string; areaId: string }[] = GOMI_AREAS.flatMap((a) => a.towns.map((town) => ({ town, areaId: a.id })))

const TOWN_TO_AREA = new Map(GOMI_TOWNS.map((t) => [t.town, t.areaId]))

export function isGomiTown(town: unknown): town is string {
  return typeof town === 'string' && TOWN_TO_AREA.has(town)
}

export function areaOfTown(town: string): GomiArea | null {
  const id = TOWN_TO_AREA.get(town)
  return id ? (GOMI_AREAS.find((a) => a.id === id) ?? null) : null
}

/** 収集区域の短い呼び名（投票の地域別集計の見出し）。例「大森・亀成ほか（8町）」 */
export function areaLabel(a: GomiArea): string {
  if (a.towns.length <= 2) return a.towns.join('・')
  return `${a.towns[0]}・${a.towns[a.towns.length - 1]}ほか（${a.towns.length}町）`
}

export function sodaiWeekday(town: string): number | null {
  const name = SODAI_ALIAS[town] ?? town
  return SODAI_DAYS.find((d) => d.towns.includes(name))?.wd ?? null
}

/** 年月日（日本時間の暦）。m は 1〜12 */
export type YMD = { y: number; m: number; d: number }

/** いまの日本時間の日付から days 日先 */
export function jstDate(days = 0, now: Date = new Date()): YMD {
  const t = new Date(now.getTime() + 9 * 3600_000 + days * 86_400_000)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

export function weekdayOf(day: YMD): number {
  return new Date(Date.UTC(day.y, day.m - 1, day.d)).getUTCDay()
}

/** 年末年始の休み（12/31〜1/3） */
export function isYearEndBreak(day: YMD): boolean {
  return (day.m === 12 && day.d === 31) || (day.m === 1 && day.d <= 3)
}

/** その日がその曜日の「第何」か（1〜5） */
export function nthWeekdayOfMonth(day: YMD): number {
  return Math.ceil(day.d / 7)
}

/** その日にその地区で出せるごみ（並びは GOMI_KINDS の順）。年末年始は空 */
export function gomiOn(area: GomiArea, day: YMD): GomiKind[] {
  if (isYearEndBreak(day)) return []
  const wd = weekdayOf(day)
  const nth = nthWeekdayOfMonth(day)
  const monthly = (r: Monthly) => r.wd === wd && r.weeks.includes(nth)
  const out: GomiKind[] = []
  if (area.moyasu.includes(wd)) out.push('moyasu')
  if (monthly(area.moyasanai)) out.push('moyasanai')
  if (monthly(area.yugai)) out.push('yugai')
  if (area.shigen === wd) out.push('shigen')
  return out
}

export function gomiLabels(kinds: GomiKind[]): string {
  return kinds.map((k) => GOMI_KINDS.find((g) => g.key === k)?.label ?? k).join('・')
}

/** 曜日の決まりを文で（画面の一覧用）。例「毎週 月・木」「第2・第4 火曜」 */
export function ruleText(area: GomiArea, kind: GomiKind): string {
  if (kind === 'moyasu') return `毎週 ${area.moyasu.map((w) => WEEKDAY_JA[w]).join('・')}曜`
  if (kind === 'shigen') return `毎週 ${WEEKDAY_JA[area.shigen]}曜`
  const r = kind === 'moyasanai' ? area.moyasanai : area.yugai
  return `第${r.weeks[0]}・第${r.weeks[1]} ${WEEKDAY_JA[r.wd]}曜`
}

/** 年末年始の案内を出す時期（12/20〜1/7） */
export function isYearEndNoticeSeason(day: YMD): boolean {
  return (day.m === 12 && day.d >= 20) || (day.m === 1 && day.d <= 7)
}
