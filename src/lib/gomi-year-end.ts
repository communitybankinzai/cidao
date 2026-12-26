// 年末年始のごみの収集日（2026-12-26 事業主指示「期間を指定してゴミのページに掲載」）。画面は /gomi。
// もとの資料：印西市「年末年始のごみ収集のお知らせ」（GOMI_YEAR_END_URL・2026-11-10 更新）の「年末・年始ごみ収集予定表」（PDF）。
// 表の日付をそのまま写した。曜日の決まり（gomi.ts）から計算した日付とも合うことを、テストで確かめている。
// GOMI_YEAR_END_UNTIL を過ぎると、画面から自動で消える。来年使うときは、期間と日付を差し替える。
import type { GomiKind, YMD } from './gomi'

export const GOMI_YEAR_END_PDF_URL = 'https://www.city.inzai.lg.jp/cmsfiles/contents/0000011/11827/R8R9.pdf'
export const GOMI_YEAR_END_AS_OF = '2026年11月10日'
/** 案内を出す期間（両端を含む）。終わりは、いちばん遅い地区の年始最初の収集日 */
export const GOMI_YEAR_END_FROM = '2026-12-20'
export const GOMI_YEAR_END_UNTIL = '2027-01-14'

/** last＝年内最後の収集日、first＝年始最初の収集日（YYYY-MM-DD） */
export type YearEndDates = { last: string; first: string }

const dates = (last: string, first: string): YearEndDates => ({ last: `2026-12-${last}`, first: `2027-01-${first}` })

/** 収集区域ごとの日付（市の表の上からの順＝GOMI_AREAS の順）。燃やさないごみと有害ごみは同じ日 */
export const GOMI_YEAR_END_AREAS: Record<string, { moyasu: YearEndDates; moyasanai: YearEndDates; shigen: YearEndDates }> = {
  a01: { moyasu: dates('28', '04'), moyasanai: dates('22', '12'), shigen: dates('25', '08') },
  a02: { moyasu: dates('28', '04'), moyasanai: dates('23', '13'), shigen: dates('29', '05') },
  a03: { moyasu: dates('28', '04'), moyasanai: dates('25', '08'), shigen: dates('30', '06') },
  a04: { moyasu: dates('29', '05'), moyasanai: dates('25', '08'), shigen: dates('30', '06') },
  a05: { moyasu: dates('29', '05'), moyasanai: dates('23', '13'), shigen: dates('28', '04') },
  a06: { moyasu: dates('29', '05'), moyasanai: dates('24', '14'), shigen: dates('28', '04') },
  a07: { moyasu: dates('29', '05'), moyasanai: dates('24', '14'), shigen: dates('30', '06') },
  a08: { moyasu: dates('30', '06'), moyasanai: dates('28', '11'), shigen: dates('24', '07') },
  a09: { moyasu: dates('30', '06'), moyasanai: dates('24', '14'), shigen: dates('29', '05') },
  a10: { moyasu: dates('28', '04'), moyasanai: dates('15', '05'), shigen: dates('30', '06') },
  a11: { moyasu: dates('29', '05'), moyasanai: dates('16', '06'), shigen: dates('28', '04') },
}

/** 年末年始の表にだけ載っている町名（ふだんの表には無い）。全地区の表に足して出す */
export const GOMI_YEAR_END_EXTRA_TOWNS: Record<string, string[]> = { a09: ['小林'] }

/** 粗大ごみ（申し込み制）。市の表は地区ごとの曜日で4つに分かれているので、曜日（0=日〜6=土）で引く */
export const GOMI_YEAR_END_SODAI: Record<number, YearEndDates> = {
  2: dates('29', '05'),
  3: dates('30', '06'),
  4: dates('24', '07'),
  5: dates('25', '08'),
}

/** 画面の行。燃やさないごみと有害ごみは、市の表と同じく1行にまとめる */
export const GOMI_YEAR_END_ROWS: { key: 'moyasu' | 'moyasanai' | 'shigen'; label: string; kinds: GomiKind[] }[] = [
  { key: 'moyasu', label: '燃やすごみ', kinds: ['moyasu'] },
  { key: 'moyasanai', label: '燃やさないごみ・有害ごみ', kinds: ['moyasanai', 'yugai'] },
  { key: 'shigen', label: '資源物', kinds: ['shigen'] },
]

export function ymdKey(day: YMD): string {
  return `${day.y}-${String(day.m).padStart(2, '0')}-${String(day.d).padStart(2, '0')}`
}

/** 今回の年末年始の案内を出す日か */
export function isGomiYearEndPeriod(day: YMD): boolean {
  const key = ymdKey(day)
  return key >= GOMI_YEAR_END_FROM && key <= GOMI_YEAR_END_UNTIL
}

/** 「12/28（月）」 */
export function yearEndDateLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  return `${m}/${d}（${'日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`
}
