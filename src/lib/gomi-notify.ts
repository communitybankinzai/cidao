// 前日18時の「あしたのごみ」のお知らせ（2026-12-07 事業主決定A）。文面と宛先の組み分け。
// 送るのは /api/cron/gomi-notify（vercel.json・UTC 9:00＝日本時間18:00）。マイページで町名を登録し、
// 「お知らせを受け取る」を入れた会員だけが宛先（member_residence.gomi_notify）。
// 文面には町名を入れる（受け取る本人にしか見えない）。会員の名前は文面にも応答にも載せない。
import { WEEKDAY_JA, areaOfTown, gomiLabels, gomiOn, weekdayOf, type GomiKind, type YMD } from './gomi'
import { GOMI_YEAR_END_AREAS, GOMI_YEAR_END_ROWS, yearEndDateLabel, ymdKey } from './gomi-year-end'

export type GomiSubscriber = { member_id: string; town: string | null }

/** 同じ日のお知らせを2回送らないための目印（link_url の末尾） */
export function gomiNotifyLink(day: YMD): string {
  const mm = String(day.m).padStart(2, '0')
  const dd = String(day.d).padStart(2, '0')
  return `/gomi#notify-${day.y}-${mm}-${dd}`
}

/**
 * 年末年始の一言（2026-12-26 事業主決定A）。その日が、その区域の年内最後か年始最初の収集日のときだけ返す。
 * 同じ日に別の種類も出せるときは、どの種類のことかが分かるように名前を付ける。ふだんの日は空文字。
 */
export function yearEndNote(areaId: string, kinds: GomiKind[], day: YMD): string {
  const area = GOMI_YEAR_END_AREAS[areaId]
  if (!area) return ''
  const key = ymdKey(day)
  const rows = GOMI_YEAR_END_ROWS.filter((r) => r.kinds.some((k) => kinds.includes(k)))
  return rows
    .map((r) => {
      const { last, first } = area[r.key]
      const name = rows.length > 1 ? `${gomiLabels(r.kinds.filter((k) => kinds.includes(k)))}は、` : ''
      if (key === last) return `${name}年内最後の収集です。次は${yearEndDateLabel(first)}です。`
      if (key === first) return `${name}年始最初の収集です。`
      return ''
    })
    .join('')
}

/** その町名の「あした」のお知らせ。出せるごみが無い日（年末年始を含む）は null */
export function buildGomiNotice(town: string, day: YMD): { title: string; body: string } | null {
  const area = areaOfTown(town)
  if (!area) return null
  const kinds = gomiOn(area, day)
  if (kinds.length === 0) return null
  return {
    title: `🗑 あしたは${gomiLabels(kinds)}の日です（${town}）`,
    body: `${yearEndNote(area.id, kinds, day)}${day.m}月${day.d}日（${WEEKDAY_JA[weekdayOf(day)]}）の朝8時30分までに集積所へ出してください。集積所によっては曜日が違うことがあります。`,
  }
}

/** 宛先を町名ごとにまとめる（同じ町名の人には同じ文面を1回で送る）。町名が無い・知らない町名・出せる日でない人は外す */
export function planGomiNotices(
  subscribers: GomiSubscriber[],
  day: YMD,
): { town: string; title: string; body: string; recipientIds: string[] }[] {
  const byTown = new Map<string, string[]>()
  for (const s of subscribers) {
    if (!s.town) continue
    const ids = byTown.get(s.town) ?? []
    ids.push(s.member_id)
    byTown.set(s.town, ids)
  }
  const out: { town: string; title: string; body: string; recipientIds: string[] }[] = []
  for (const [town, ids] of byTown) {
    const notice = buildGomiNotice(town, day)
    if (notice) out.push({ town, ...notice, recipientIds: [...new Set(ids)] })
  }
  return out
}
