// PDF の予定表を AI に読ませたときの「書き写し（rows）」と「候補（events）」の突き合わせ（2026-12-28）。
// 表を読ませると、となりの月や区分と取り違えることがあった（市の年間予定表で実際に起きた）。
// 先に1日1行で書き写させ、日付と曜日が合うか・候補と食い違っていないかをここで確かめて、画面で知らせる。

import { scannedDates } from './event-scan-existing'

export type ScanRow = { date: string; weekday: string | null; venue: string | null; section: string | null; start: string | null; end: string | null }

export type RowCheck = {
  /** 候補にあるが、書き写しに無い日・曜日が合わない日。events と同じ並び */
  unsure: string[][]
  /** 書き写しにあるのに、候補に入っていない日 */
  missing: ScanRow[]
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const norm = (s: string | null | undefined) => (s ?? '').normalize('NFKC').replace(/[\s（）()「」・/]/g, '')

/** 会場の名前が同じと見てよいか（片方がもう片方を含む）。どちらかが空なら日付だけで見る */
function sameVenue(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = norm(a)
  const y = norm(b)
  return !x || !y || x.includes(y) || y.includes(x)
}

/** 表に書いてある曜日が、その日付の曜日と合うか。曜日が無ければ合っているものとする */
export function weekdayMatches(row: Pick<ScanRow, 'date' | 'weekday'>): boolean {
  const w = /[日月火水木金土]/.exec(row.weekday ?? '')?.[0]
  if (!w || !DATE_RE.test(row.date)) return !w
  return '日月火水木金土'[new Date(`${row.date}T00:00:00Z`).getUTCDay()] === w
}

export function checkAgainstRows(events: Record<string, unknown>[], rawRows: unknown, today: string): RowCheck {
  const rows = (Array.isArray(rawRows) ? (rawRows as ScanRow[]) : []).filter((r) => DATE_RE.test(r?.date ?? '') && r.date >= today)
  if (rows.length === 0) return { unsure: events.map(() => []), missing: [] }
  const place = (e: Record<string, unknown>) => `${typeof e.location === 'string' ? e.location : ''}`
  // 会場名は題名の側にだけ入っていることもある
  const hit = (e: Record<string, unknown>, r: ScanRow) => sameVenue(place(e), r.venue) || norm(e.title as string).includes(norm(r.venue))
  return {
    unsure: events.map((e) =>
      scannedDates(e).filter((d) => d >= today && !rows.some((r) => r.date === d && weekdayMatches(r) && hit(e, r))),
    ),
    missing: rows.filter((r) => !events.some((e) => scannedDates(e).includes(r.date) && hit(e, r))),
  }
}
