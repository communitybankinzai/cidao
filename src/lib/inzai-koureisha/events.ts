// 印西市高齢者就労支援センター（https://inzai-koureisha.jp/）の「実施スケジュール」の表を読む部分。
// AI は使わない（HTML の解析のみ）。
//
// 表の列: No.／講習会名／開催日時／募集人員／受付期間／備考（受付中・終了）。過去の講習の表も同じページにある。
// 開催日時のセルは <br> 区切りで、年は書いていない:
//   2/2・9・16 ／ 各火曜日　全3回 ／ 13:30～14:30
//   3/16(火) ／ 9:30～15:00 ／ ※ 雨天時は3/18(木) ／ （場所：本埜公民館）
// 年は曜日と日付の組み合わせで決める。曜日が合わない・全◯回と日数が合わないものは入れない。
// 締切を過ぎたもの・初回が過去のものは入れない。

import { isSimilarTitle, type OtherEventRow } from '@/lib/inzai-bunka/sync'
import { WEEKDAYS, dateByWeekday, htmlLines, stripMobileNumbers, type SiteCandidate } from '@/lib/event-sync/site-sync'

export const INZAI_KOUREISHA_SOURCE = 'inzai-koureisha'
export const KOUREISHA_SCHEDULE_URL = 'https://inzai-koureisha.jp/schedule'
const CENTER_NAME = '印西市高齢者就労支援センター'
/** 住所と代表電話はアクセスのページ（/access・2027-01 確認） */
const CENTER_ADDRESS = '印西市浦部557番地'
const CENTER_TEL = '0476-33-7585'

export type ScheduleRow = { name: string; whenLines: string[]; capacityText: string; acceptText: string; status: string }

export type SchedulePage = { rows: ScheduleRow[]; target: string; lottery: boolean }

export function parseScheduleHtml(html: string): SchedulePage {
  const rows: ScheduleRow[] = []
  const seen = new Set<string>()
  for (const table of html.match(/<table[\s\S]*?<\/table>/g) ?? []) {
    let col: Record<'name' | 'when' | 'capacity' | 'accept' | 'status', number> | null = null
    for (const tr of table.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
      const cells = [...tr.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => htmlLines(m[1]))
      if (!col) {
        const head = cells.map((c) => c.join(''))
        const at = (label: string) => head.indexOf(label)
        const found = { name: at('講習会名'), when: at('開催日時'), capacity: at('募集人員'), accept: at('受付期間'), status: at('備考') }
        if (Object.values(found).every((i) => i >= 0)) col = found
        continue
      }
      const row: ScheduleRow = {
        name: (cells[col.name] ?? []).join(''),
        whenLines: cells[col.when] ?? [],
        capacityText: (cells[col.capacity] ?? []).join(' '),
        acceptText: (cells[col.accept] ?? []).join(' '),
        status: (cells[col.status] ?? []).join(' '),
      }
      // 同じ表がスマホ用にもう1つ置いてある
      const key = JSON.stringify(row)
      if (!row.name || seen.has(key)) continue
      seen.add(key)
      rows.push(row)
    }
  }
  const notes = htmlLines(html)
  const target = notes.map((l) => /対象者\s*[:：]\s*(.+)$/.exec(l)?.[1]).find(Boolean) ?? ''
  return { rows, target, lottery: notes.some((l) => /定員を超える.*抽選/.test(l)) }
}

export type CourseWhen = {
  /** 開催日（YYYY-MM-DD・全回分） */
  dates: string[]
  times: { start: string; end: string }[]
  place: string
  notes: string[]
}

const z2 = (n: number) => String(n).padStart(2, '0')
const TIME_RE = /(\d{1,2}):(\d{2})\s*[~〜–―ー-]\s*(\d{1,2}):(\d{2})/g
const dayOfWeek = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

/** 開催日時のセルを、全回の日付と時刻に直す。読めなければ理由を返す */
export function parseWhen(lines: string[], today: string): CourseWhen | { reason: string } {
  const times: CourseWhen['times'] = []
  const notes: string[] = []
  const tokens: { month: number; day: number; weekday: number | null }[] = []
  let place = ''
  let every: number | null = null
  let count: number | null = null
  let month = 0
  for (const raw of lines) {
    const placeMatch = /場所\s*[:：]\s*(.+?)\s*[)）]?\s*$/.exec(raw)
    if (placeMatch) {
      place = placeMatch[1]
      continue
    }
    let line = raw.normalize('NFKC').trim()
    if (line.startsWith('※')) {
      notes.push(raw.replace(/^※\s*/, ''))
      continue
    }
    for (const t of line.matchAll(TIME_RE)) times.push({ start: `${z2(Number(t[1]))}:${t[2]}`, end: `${z2(Number(t[3]))}:${t[4]}` })
    line = line.replace(TIME_RE, '')
    const each = /各\s*([日月火水木金土])曜日?/.exec(line)
    if (each) every = WEEKDAYS.indexOf(each[1])
    const total = /全\s*(\d+)\s*回/.exec(line)
    if (total) count = Number(total[1])
    line = line.replace(/各\s*[日月火水木金土]曜日?|全\s*\d+\s*回|各回\s*\d+\s*人|[①-⑳]/g, '').trim()
    // 「4月24日」の形と「2/2・9・16」の形で始まる行が日付
    if (!/^\d{1,2}\s*[/月]\s*\d/.test(line)) continue
    for (const tok of line.split(/[・、,\s]+/).filter(Boolean)) {
      const m = /^(?:(\d{1,2})\s*[/月])?(\d{1,2})日?(?:\(([日月火水木金土])\))?$/.exec(tok)
      if (!m) return { reason: `日付が読めない（${raw}）` }
      if (m[1]) month = Number(m[1])
      tokens.push({ month, day: Number(m[2]), weekday: m[3] ? WEEKDAYS.indexOf(m[3]) : null })
    }
  }
  const shown = lines.join(' ')
  if (tokens.length === 0) return { reason: `日付が読めない（${shown}）` }
  if (times.length === 0) return { reason: `時刻が読めない（${shown}）` }
  if (count !== null && count !== tokens.length) return { reason: `全${count}回と日付の数が合わない（${shown}）` }

  const first = tokens[0]
  const firstWeekday = first.weekday ?? every
  if (firstWeekday === null) return { reason: `曜日が無く年を決められない（${shown}）` }
  const start = dateByWeekday(first.month, first.day, firstWeekday, today)
  if (!start) return { reason: `曜日と日付が合わない（${shown}）` }
  const dates: string[] = []
  let year = Number(start.slice(0, 4))
  let prev = first.month
  for (const t of tokens) {
    if (t.month < prev) year++
    prev = t.month
    const date = `${year}-${z2(t.month)}-${z2(t.day)}`
    const dow = dayOfWeek(date)
    if (Number.isNaN(dow) || new Date(`${date}T00:00:00Z`).getUTCDate() !== t.day) return { reason: `日付が読めない（${shown}）` }
    if ((t.weekday !== null && t.weekday !== dow) || (every !== null && every !== dow)) return { reason: `曜日と日付が合わない（${shown}）` }
    dates.push(date)
  }
  return { dates, times, place, notes }
}

/** 受付期間（「～1/8(金)」「3/2(月)～3/9(月)」）の締切日。曜日が合わないときは null */
export function parseDeadline(text: string, today: string): string | null {
  const last = [...text.normalize('NFKC').matchAll(/(\d{1,2})\s*[/月]\s*(\d{1,2})日?\s*\(([日月火水木金土])\)/g)].at(-1)
  return last ? dateByWeekday(Number(last[1]), Number(last[2]), WEEKDAYS.indexOf(last[3]), today) : null
}

export type CourseCandidate = SiteCandidate & { courseName: string }

const jp = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${WEEKDAYS[dayOfWeek(date)]}）`

/** 1行を候補に直す。終了した講習と過ぎた日は黙って外し（reason も無し）、読めないもの・締切後は理由を返す */
export function toCandidate(
  row: ScheduleRow,
  page: Pick<SchedulePage, 'target' | 'lottery'>,
  today: string,
): { candidate: CourseCandidate | null; reason: string | null } {
  const none = (reason: string | null) => ({ candidate: null, reason })
  if (/終了/.test(row.status)) return none(null)
  const name = row.name.replace(/\(/g, '（').replace(/\)/g, '）').trim()
  if (/中止|満員|締め?切|定員に達/.test(row.status)) return none(`受付していない（${row.status}）: ${name}`)
  const when = parseWhen(row.whenLines, today)
  if ('reason' in when) return none(`${when.reason}: ${name}`)
  const date = when.dates[0]
  if (date < today) return none(null)
  const deadline = parseDeadline(row.acceptText, today)
  if (!deadline) return none(`締切が読めない（${row.acceptText || '空欄'}）: ${name}`)
  if (deadline < today) return none(`締切を過ぎた（${jp(deadline)}）: ${name}`)

  const start = when.times[0].start
  const end = when.times.at(-1)!.end
  const timeText = when.times.map((t) => `${t.start}〜${t.end}`).join(' ／ ')
  const cap = /(\d{1,4})\s*人/.exec(row.capacityText.normalize('NFKC'))
  const venue = when.place || `${CENTER_NAME}（${CENTER_ADDRESS}）`
  const description = [
    `${CENTER_NAME}の公式サイト「実施スケジュール」に載っている講習を、自動でご紹介しています。申し込みの前に公式ページをご確認ください。`,
    [
      `■日程：${when.dates.map(jp).join('、')}${when.dates.length > 1 ? `（全${when.dates.length}回）` : ''}`,
      `■時間：${timeText}`,
      `■場所：${when.place || CENTER_NAME}`,
      `■対象：${page.target || '公式ページをご確認ください'}`,
      row.capacityText ? `■募集人員：${row.capacityText}${page.lottery ? '（超えた場合は抽選）' : ''}` : '',
      `■受付期間：${row.acceptText}`,
      `■申し込み：受付期間内にお電話で（${CENTER_TEL}・平日9:00〜17:00）`,
      ...when.notes.map((n) => `※${n}`),
    ]
      .filter(Boolean)
      .join('\n'),
    `公式ページ：${KOUREISHA_SCHEDULE_URL}`,
  ].join('\n\n')

  return {
    candidate: {
      courseName: name,
      sourceId: `course:${date}:${name}`,
      date,
      title: `${name}（高齢者就労支援センター）`,
      startAt: `${date}T${start}`,
      endAt: `${date}T${end}`,
      venue: stripMobileNumbers(venue),
      organizer: CENTER_NAME,
      category: 'fukushi',
      capacity: cap ? Number(cap[1]) || null : null,
      url: KOUREISHA_SCHEDULE_URL,
      description: stripMobileNumbers(description),
    },
    reason: null,
  }
}

/** 他の経路で登録済みの同じ講習か（同じ日であることは呼び出し側で確かめる） */
export function isSameCourse(c: CourseCandidate, o: OtherEventRow): boolean {
  if (!/高齢者就労支援センター/.test(`${o.title} ${o.location ?? ''} ${o.organizer_name_text ?? ''}`)) return false
  return isSimilarTitle(c.courseName, o.title)
}
