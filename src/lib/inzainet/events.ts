// いんざいネット.com（https://inzainet.com/event/）の「イベント情報」から催しの候補を取り出す（2026-12-19 事業主指示）。
//
// 一覧（/event/）は1ページに掲載中の記事が並ぶ（/event/page/2/ も同じ中身を返す）。カードの形:
//   <li id="post-14397"> <a href="https://inzainet.com/event/dogmarche-261108/" ...> <h2>いんざい Dog Marche</h2>
//     <span class="kioroshi">木下地区</span><p class="event_day"> <time class="update_date">12月19日(土)</time></p> ...
// 地区には我孫子市・取手市・白井市・成田市なども混じるので、「印西市」と「〜地区」だけを読む。
// 記事のページは <dl class="pc_table"> に「日時」「会場」「料金」などの表があり、掲載日は ld+json の datePublished。
// 題名・日時・会場・料金・定員・記事URLだけを使い、本文・写真は転記しない。AI は使わない。
// robots.txt は /wp-json/ を禁止しているので、普通のページだけを読む。

import { blockText, inlineText, parseFeeText, parseTimeText } from '@/lib/inzai-bunka/calendar'
import { parseCapacity } from '@/lib/inzai-bunka/sync'

export const INZAINET_ORIGIN = 'https://inzainet.com'
export const INZAINET_SOURCE = 'inzainet'
export const INZAINET_LIST_URL = `${INZAINET_ORIGIN}/event/`
export const INZAINET_NAME = 'いんざいネット.com'

/** これより長い期間（見頃・常設展など）は催しとして入れない */
export const MAX_RANGE_DAYS = 62

/** 一覧のカード1枚 */
export type InzainetCard = {
  postId: string
  url: string
  title: string
  /** 「印西市」「木下地区」「我孫子市」など。無いこともある */
  area: string | null
  /** 一覧に出ている日付の文字（「12月19日(土)」など） */
  dayText: string
}

/** 記事のページから読むもの */
export type InzainetDetail = {
  /** <dl class="pc_table"> の dt → dd（同じ見出しは最初のもの） */
  fields: Record<string, string>
  /** 掲載日 YYYY-MM-DD（年の無い日付の年を決めるのに使う） */
  published: string | null
  /** お問い合わせの最初の行（主催・問い合わせ先の名前） */
  contact: string | null
}

/** CiDAO に入れる候補1件 */
export type InzainetCandidate = {
  sourceId: string
  postId: string
  /** 開催の初日・最終日 YYYY-MM-DD */
  date: string
  lastDate: string
  title: string
  /** JST 壁掛け時刻 YYYY-MM-DDTHH:MM */
  startAt: string
  endAt: string
  timeAssumed: boolean
  venue: string
  organizer: string
  capacity: number | null
  fee: number | null
  url: string
  description: string
}

const z2 = (n: number) => String(n).padStart(2, '0')
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function parseListHtml(html: string): InzainetCard[] {
  const out: InzainetCard[] = []
  const seen = new Set<string>()
  const re = /<li id="post-(\d+)">([\s\S]*?)<\/li>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const body = m[2]
    const href = /href="(https:\/\/inzainet\.com\/event\/[^"#?]+)"/.exec(body)
    const title = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(body)
    if (!href || !title || seen.has(m[1])) continue
    seen.add(m[1])
    const area = /<span class="[a-z0-9_-]+">([\s\S]*?)<\/span>/.exec(body)
    const day = /<time[^>]*>([\s\S]*?)<\/time>/.exec(body)
    out.push({
      postId: m[1],
      url: href[1],
      title: inlineText(title[1]),
      area: area ? inlineText(area[1]) || null : null,
      dayText: day ? inlineText(day[1]) : '',
    })
  }
  return out
}

/** 印西市の外の記事なら理由を返す。地区の表示が無いものは記事の会場で決める（toCandidates） */
export function areaExcludeReason(card: InzainetCard): string | null {
  if (!card.area) return null
  if (card.area === '印西市' || /地区$/.test(card.area)) return null
  return `市外（${card.area}）`
}

export function parseDetailHtml(html: string): InzainetDetail {
  const fields: Record<string, string> = {}
  const dlRe = /<dl class="pc_table[^"]*">([\s\S]*?)<\/dl>/g
  let dl: RegExpExecArray | null
  while ((dl = dlRe.exec(html)) !== null) {
    const re = /<dt>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(dl[1])) !== null) {
      const key = inlineText(m[1]).replace(/[：:]\s*$/, '')
      if (key && !(key in fields)) fields[key] = blockText(m[2])
    }
  }
  const pub = /"datePublished":\s*"(\d{4}-\d{2}-\d{2})/.exec(html)
  const contact = /<div class="notice_box[^"]*">\s*<p[^>]*>([\s\S]*?)<\/p>/.exec(html)
  const contactText = contact ? inlineText(contact[1]).replace(/\s*(?:TEL|ＴＥＬ|mail|メール)[\s\S]*$/i, '').trim() : ''
  return { fields, published: pub ? pub[1] : null, contact: contactText || null }
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/** 全角数字・令和・元旦をそろえ、「10時30分」「14時」を「10:30」「14:00」にする */
export function normalizeDateText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/令和\s*(\d{1,2})\s*年/g, (_, n) => `${2018 + Number(n)}年`)
    .replace(/令和\s*元\s*年/g, '2019年')
    .replace(/元旦|元日/g, '1月1日')
    .replace(/午後\s*(\d{1,2})(?=時|:)/g, (_, h) => String(Number(h) < 12 ? Number(h) + 12 : Number(h)))
    .replace(/午前\s*(?=\d)/g, '')
    .replace(/(\d{1,2})時(\d{1,2})分/g, (_, h, mi) => `${h}:${z2(Number(mi))}`)
    .replace(/(\d{1,2})時(?![間代])/g, (_, h) => `${h}:00`)
}

export type DateSegment = { first: string; last: string }

/**
 * 日時の欄から開催日の区切り（1日・期間）を並べる。年が無い日付は掲載日（無ければ今日）の年とし、
 * 掲載日より60日以上前になるなら翌年とする（12月掲載の「1月9日」→翌年）。
 * 「11月21日(土)～28日(土)」「12月19日～令和9年1月11日」のような期間は1区切り。読めなければ空。
 */
export function parseDateSegments(text: string, base: string): DateSegment[] {
  const norm = normalizeDateText(text)
  const fix = (y: number | null, mo: number, d: number, ref: string): string | null => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
    if (y) return `${y}-${z2(mo)}-${z2(d)}`
    let ymd = `${Number(ref.slice(0, 4))}-${z2(mo)}-${z2(d)}`
    if (daysBetween(ref, ymd) < -60) ymd = `${Number(ref.slice(0, 4)) + 1}-${z2(mo)}-${z2(d)}`
    return ymd
  }
  const DATE_RE = /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/g
  const RANGE_TAIL_RE = /^[^～〜~0-9]{0,12}[～〜~]\s*(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})日/
  const out: DateSegment[] = []
  let m: RegExpExecArray | null
  let ref = base
  while ((m = DATE_RE.exec(norm)) !== null) {
    const first = fix(m[1] ? Number(m[1]) : null, Number(m[2]), Number(m[3]), ref)
    if (!first) continue
    const tail = RANGE_TAIL_RE.exec(norm.slice(m.index + m[0].length))
    let last = first
    if (tail) {
      const mo = tail[2] ? Number(tail[2]) : Number(m[2])
      const y = tail[1] ? Number(tail[1]) : Number(first.slice(0, 4)) + (mo < Number(m[2]) ? 1 : 0)
      const l = fix(y, mo, Number(tail[3]), first)
      if (l && l >= first) last = l
      DATE_RE.lastIndex = m.index + m[0].length + tail[0].length
    }
    if (!out.some((s) => s.first === first && s.last === last)) out.push({ first, last })
    ref = first
  }
  return out
}

export function toDescription(card: InzainetCard, detail: InzainetDetail, timeAssumed: boolean): string {
  const f = detail.fields
  const lines = [`${INZAINET_NAME}の「イベント情報」に載っている催しを、自動でご紹介しています。詳しくは元のページをご覧ください。`]
  const facts = [
    `■日時：${clip((f['日時'] ?? f['日程'] ?? f['開催日'] ?? f['期間'] ?? card.dayText).replace(/\n/g, ' '), 160)}`,
    f['時間'] ? `■時間：${clip(f['時間'].replace(/\n/g, ' '), 80)}` : '',
    venueOf(detail) ? `■会場：${clip(venueOf(detail), 120)}` : '',
    feeTextOf(detail) ? `■料金：${clip(feeTextOf(detail).replace(/\n/g, ' '), 160)}` : '',
    f['定員'] ? `■定員：${clip(f['定員'].replace(/\n/g, ' '), 80)}` : '',
    detail.contact ? `■お問い合わせ：${clip(detail.contact, 60)}` : '',
  ].filter(Boolean)
  lines.push(facts.join('\n'))
  if (timeAssumed) lines.push('※時刻は元のページで確かめてください（ここでは仮に 9:00〜17:00 としています）。')
  lines.push(`元のページ：${card.url}`)
  return lines.join('\n\n')
}

function venueOf(detail: InzainetDetail): string {
  const f = detail.fields
  return (f['会場'] ?? f['場所'] ?? f['開催場所'] ?? '').replace(/\n/g, ' ').trim()
}

function feeTextOf(detail: InzainetDetail): string {
  const f = detail.fields
  return f['料金'] ?? f['入場料'] ?? f['参加費'] ?? f['参加料'] ?? ''
}

/** 記事1件を候補に直す。入れないときは理由を返す */
export function toCandidates(card: InzainetCard, detail: InzainetDetail, today: string): { candidates: InzainetCandidate[]; reason: string | null } {
  const venue = venueOf(detail)
  if (!card.area && !/印西/.test(venue)) return { candidates: [], reason: `市外の可能性（地区の表示が無く、会場に「印西」が無い：${venue || '会場なし'}）` }
  const dateText = detail.fields['日時'] ?? detail.fields['日程'] ?? detail.fields['開催日'] ?? detail.fields['期間'] ?? card.dayText
  const segments = parseDateSegments(dateText, detail.published ?? today)
  if (segments.length === 0) return { candidates: [], reason: `日付が読めない（${clip(dateText.replace(/\n/g, ' '), 40) || '空欄'}）` }
  const long = segments.filter((s) => daysBetween(s.first, s.last) > MAX_RANGE_DAYS)
  const usable = segments.filter((s) => daysBetween(s.first, s.last) <= MAX_RANGE_DAYS)
  if (usable.length === 0) return { candidates: [], reason: `期間が長い（${long[0].first}〜${long[0].last}・見頃や常設展など）` }
  // 時刻は「日時」の欄のほか、「時間」の欄に分かれていることがある（ギャラリーの展示など）
  const time = parseTimeText(normalizeDateText(`${dateText}\n${detail.fields['時間'] ?? ''}`))
  const organizer = detail.contact ? `${clip(detail.contact, 40)}（${INZAINET_NAME} 掲載）` : `${INZAINET_NAME} 掲載のイベント`
  const fee = feeTextOf(detail) ? parseFeeText(feeTextOf(detail)) : null
  const base = {
    postId: card.postId,
    title: clip(card.title, 100),
    timeAssumed: time.assumed,
    venue: clip(venue, 200),
    organizer,
    capacity: parseCapacity(detail.fields['定員']),
    fee,
    url: card.url,
    description: toDescription(card, detail, time.assumed),
  }
  const candidates = usable
    .filter((s) => s.last >= today)
    .map((s) => ({
      ...base,
      sourceId: usable.length === 1 ? `inzainet:${card.postId}` : `inzainet:${card.postId}:${s.first}`,
      date: s.first,
      lastDate: s.last,
      startAt: `${s.first}T${time.start}`,
      endAt: `${s.last}T${time.end}`,
    }))
  return { candidates, reason: candidates.length === 0 ? '終わった催し' : null }
}
