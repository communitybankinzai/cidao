// BIG HOP ガーデンモール印西（https://www.bighop.jp/）の「イベントカレンダー」から催しの候補を取り出す（2026-12-06）。
//
// calendar.jsp は掲載中・過去の全記事を、記事ごとに次の形の JavaScript で埋め込んでいる:
//   //開催終了日より、掲載終了日が早い場合の対応
//   if(20261206>20261227){ Calendar_to=20261227 }else{ Calendar_to=20261206 }
//   for (...diff(moment(20261206, "YYYYMMDD")...) { ... '<article ... id="id297">...<p class="e_category catid1">イベント</p>
//     <h4 class="name"><a href=".../item_eventnews.jsp?id=297">題名</a></h4>
//     <table ...><tr><th>開催日時</th><td>12/6(日)、12(土)、26(土)、27(日)　11:00～18:00</td></tr><tr><th>場所</th><td>公園広場</td></tr></table>
// 開催日時の欄には年が無い（Instagram の取り込みで翌年と読み違えた件と同じ形）ので、
// 年は moment(...) の開始日（YYYYMMDD）から取る。題名・日時・場所・記事URLだけを使い、本文・写真は転記しない。

import { blockText } from '@/lib/inzai-bunka/calendar'

export const BIGHOP_ORIGIN = 'https://www.bighop.jp'
export const BIGHOP_SOURCE = 'bighop'
export const BIGHOP_CALENDAR_URL = `${BIGHOP_ORIGIN}/event/calendar.jsp`
export const BIGHOP_NAME = 'BIG HOP ガーデンモール印西'

export function itemUrl(id: string): string {
  return `${BIGHOP_ORIGIN}/event/item_eventnews.jsp?id=${id}`
}

/** カレンダーに埋め込まれた記事1件 */
export type BighopEntry = {
  id: string
  /** 1=イベント・2=お知らせ */
  catId: string
  title: string
  dateText: string
  place: string
  /** 期間の始まり・終わり YYYY-MM-DD（年はここからしか取れない） */
  from: string
  to: string
}

/** CiDAO に入れる候補1件（飛び飛びの日は1日ずつ、続きの期間は1件） */
export type BighopCandidate = {
  sourceId: string
  entryId: string
  /** 開催の初日 YYYY-MM-DD */
  date: string
  /** 開催の最終日 YYYY-MM-DD（1日だけなら date と同じ） */
  lastDate: string
  title: string
  /** JST 壁掛け時刻 YYYY-MM-DDTHH:MM */
  startAt: string
  endAt: string
  venue: string
  url: string
  description: string
}

const ymd = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
const cell = (html: string) => blockText(html).replace(/\s+/g, ' ').trim()

export function parseCalendarHtml(html: string): BighopEntry[] {
  const out: BighopEntry[] = []
  const seen = new Set<string>()
  for (const part of html.split('//開催終了日より').slice(1)) {
    const ab = /if\((\d{8})>(\d{8})\)/.exec(part)
    const from = /diff\(moment\((\d{8})/.exec(part)
    const id = /id="id(\d+)"/.exec(part)
    const name = /<h4 class="name"><a[^>]*>([\s\S]*?)<\/a>/.exec(part)
    if (!ab || !from || !id || !name || seen.has(id[1])) continue
    seen.add(id[1])
    const to = [ab[1], ab[2], from[1]].sort().at(-1)!
    out.push({
      id: id[1],
      catId: /catid(\d)/.exec(part)?.[1] ?? '',
      title: cell(name[1]),
      dateText: cell(/<th>開催日時<\/th><td>([\s\S]*?)<\/td>/.exec(part)?.[1] ?? ''),
      place: cell(/<th>場所<\/th><td>([\s\S]*?)<\/td>/.exec(part)?.[1] ?? ''),
      from: ymd(from[1]),
      to: ymd(to),
    })
  }
  return out
}

/** 取り込まない記事なら理由を返す（お知らせ・キッチンカー） */
export function excludeReason(e: BighopEntry): string | null {
  if (e.catId !== '1') return 'お知らせ'
  if (/^【キッチンカー】/.test(e.title)) return 'キッチンカー'
  return null
}

/** 「★毎月第4土曜日★フードドライブ」の飾りを落とす */
export function cleanTitle(t: string): string {
  return t.replace(/^[★☆][^★☆]*[★☆]\s*/, '').trim() || t
}

const z2 = (n: number) => String(n).padStart(2, '0')
const TIME_RE = /(\d{1,2}):(\d{2})\s*[～〜~\-－]\s*(\d{1,2}):(\d{2})/

/**
 * 開催日時の欄を日付の並びに直す。読めない形（「毎週土日」など）は null。
 * - 「12/6(日)、12(土)、26(土)、27(日)」→ 飛び飛びの4日（kind=days）
 * - 「12/5(土)～12/13(日)」→ 続きの期間（kind=range）
 * 年は期間の始まり（from）の年。月が from より前なら翌年（12月→1月）。
 */
export function parseDateText(
  text: string,
  from: string,
): { kind: 'days' | 'range'; dates: string[]; start: string; end: string } | null {
  const t = TIME_RE.exec(text)
  if (!t) return null
  const start = `${z2(Number(t[1]))}:${t[2]}`
  const end = `${z2(Number(t[3]))}:${t[4]}`
  const datePart = text
    .slice(0, t.index)
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/(\d{4})年(\d{1,2})月(\d{1,2})日/g, '$2/$3')
    .replace(/(\d{1,2})月(\d{1,2})日/g, '$1/$2')
    .replace(/(\d{1,2})日/g, '$1')
    .trim()
  const baseYear = Number(from.slice(0, 4))
  const baseMonth = Number(from.slice(5, 7))
  const toDate = (m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null
    return `${m < baseMonth ? baseYear + 1 : baseYear}-${z2(m)}-${z2(d)}`
  }

  const range = /^(\d{1,2})\/(\d{1,2})\s*[～〜~]\s*(?:(\d{1,2})\/)?(\d{1,2})$/.exec(datePart)
  if (range) {
    const a = toDate(Number(range[1]), Number(range[2]))
    const b = toDate(Number(range[3] ?? range[1]), Number(range[4]))
    if (!a || !b || b < a) return null
    return { kind: 'range', dates: [a, b], start, end }
  }

  const tokens = datePart.split(/[、,，・\s]+/).filter(Boolean)
  if (tokens.length === 0) return null
  const dates: string[] = []
  let month = 0
  for (const tok of tokens) {
    const md = /^(\d{1,2})\/(\d{1,2})$/.exec(tok)
    const dOnly = /^(\d{1,2})$/.exec(tok)
    let d: string | null = null
    if (md) {
      month = Number(md[1])
      d = toDate(month, Number(md[2]))
    } else if (dOnly && month) {
      d = toDate(month, Number(dOnly[1]))
    }
    if (!d) return null
    dates.push(d)
  }
  return { kind: 'days', dates, start, end }
}

export function toDescription(e: BighopEntry): string {
  const lines = [`${BIGHOP_NAME}の公式サイト「イベント＆ニュース」に載っている催しを、自動でご紹介しています。詳しくは公式ページをご覧ください。`]
  lines.push([`■開催日時：${e.dateText}`, e.place ? `■場所：${e.place}` : ''].filter(Boolean).join('\n'))
  lines.push(`公式ページ：${itemUrl(e.id)}`)
  return lines.join('\n\n')
}

/** 記事1件を候補に直す。読めない・期間と合わないときは理由を返す */
export function toCandidates(e: BighopEntry): { candidates: BighopCandidate[]; reason: string | null } {
  const p = parseDateText(e.dateText, e.from)
  if (!p) return { candidates: [], reason: `日時が読めない（${e.dateText || '空欄'}）` }
  // 年の読み違い・書き間違いの歯止め：どの日もカレンダーの期間の中にあること
  if (p.dates.some((d) => d < e.from || d > e.to)) return { candidates: [], reason: `日付が掲載の期間（${e.from}〜${e.to}）と合わない（${e.dateText}）` }
  const base = {
    entryId: e.id,
    title: cleanTitle(e.title),
    venue: e.place ? `${BIGHOP_NAME} ${e.place}` : BIGHOP_NAME,
    url: itemUrl(e.id),
    description: toDescription(e),
  }
  if (p.kind === 'range') {
    const [a, b] = p.dates
    return {
      candidates: [{ ...base, sourceId: `bighop:${e.id}`, date: a, lastDate: b, startAt: `${a}T${p.start}`, endAt: `${b}T${p.end}` }],
      reason: null,
    }
  }
  return {
    candidates: [...new Set(p.dates)].map((d) => ({
      ...base,
      sourceId: `bighop:${e.id}:${d}`,
      date: d,
      lastDate: d,
      startAt: `${d}T${p.start}`,
      endAt: `${d}T${p.end}`,
    })),
    reason: null,
  }
}
