// 防犯マップ（/bouhan・2026-12-07）の集計。データは scripts/build-bouhan.py が作る bouhan-data.ts。
// 発案は運営メンバー。CiDAO の提案（議論・投票）を経て公開する（2026-12-07 事業主決定A）。
import { ACCIDENTS, ACCIDENT_YEARS, THEFT_KINDS, THEFT_TOTAL, THEFT_TOWNS, THEFT_YEARS } from './bouhan-data'

export { ACCIDENT_YEARS, THEFT_KINDS, THEFT_TOTAL, THEFT_YEARS }

export type TheftKind = (typeof THEFT_KINDS)[number]
/** 'latest'＝いちばん新しい1年、'all'＝データのある全部の年 */
export type Span = 'latest' | 'all'

export type TownTheft = { town: string; lat: number; lon: number; total: number; byKind: { kind: TheftKind; n: number }[] }

function yearsOf(all: number[], span: Span): number[] {
  return span === 'latest' ? all.slice(-1) : all
}

/** 町ごとの盗難の件数。kind を渡すとその手口だけ数える。0件の町は返さない。多い順 */
export function theftByTown(span: Span, kind: TheftKind | 'all' = 'all'): TownTheft[] {
  const ys = new Set(yearsOf(THEFT_YEARS, span))
  const out: TownTheft[] = []
  for (const [town, lat, lon, byYear] of THEFT_TOWNS) {
    const sums = THEFT_KINDS.map(() => 0)
    byYear.forEach((counts, i) => {
      if (!ys.has(THEFT_YEARS[i])) return
      counts.forEach((n, k) => (sums[k] += n))
    })
    const byKind = THEFT_KINDS.map((k, i) => ({ kind: k, n: sums[i] })).filter((x) => x.n > 0)
    const total = kind === 'all' ? byKind.reduce((t, x) => t + x.n, 0) : (byKind.find((x) => x.kind === kind)?.n ?? 0)
    if (total > 0) out.push({ town, lat, lon, total, byKind })
  }
  return out.sort((a, b) => b.total - a.total)
}

export type Who = 0 | 1 | 2
export const WHO_LABEL: Record<Who, string> = { 0: '歩行者', 1: '自転車', 2: '車・バイク' }
export const WHO_COLOR: Record<Who, string> = { 0: '#dc2626', 1: '#ea580c', 2: '#64748b' }

export type Accident = { lat: number; lon: number; year: number; month: number; hour: number; who: Who; dead: boolean }

/** 人身事故の地点。who を渡すと、歩行者・自転車がかかわったものなどに絞る */
export function accidentsOf(span: Span, who: Who | 'all' = 'all'): Accident[] {
  const ys = new Set(yearsOf(ACCIDENT_YEARS, span))
  return ACCIDENTS.filter((a) => ys.has(a[2]) && (who === 'all' || a[5] === who)).map(([lat, lon, year, month, hour, w, d]) => ({
    lat,
    lon,
    year,
    month,
    hour,
    who: w,
    dead: d === 1,
  }))
}

/** 「2019〜2025年」のような期間の言い方 */
export function spanLabel(all: number[], span: Span): string {
  const ys = yearsOf(all, span)
  return ys.length === 1 ? `${ys[0]}年` : `${ys[0]}〜${ys[ys.length - 1]}年`
}

/** 和暦の年（令和7年 など）。県警のデータは和暦で出ているため、案内に添える */
export function wareki(y: number): string {
  if (y >= 2019) return y === 2019 ? '令和元年' : `令和${y - 2018}年`
  return `平成${y - 1988}年`
}
