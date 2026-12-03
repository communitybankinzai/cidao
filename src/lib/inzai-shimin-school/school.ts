// いんざい市民スクール（https://inzaiec.machikatsu.co.jp/・街活性室株式会社が運営する講座予約サイト）の
// 一覧・詳細ページを読む部分。印西市市民活動支援センターの講座が載る（2026-12-04 事業主指摘で取り込み開始）。
//
// 一覧（施設で探す・すべて）は「1日程＝1記事」。同じ連続講座でも日程ごとに講座番号が分かれ、
// 詳細ページの「開催日時」には全回の日時が並ぶので、一覧の開催日に合う行から時刻と「第N回」を取る。
// AI は使わない（HTML の解析のみ）。

export const INZAI_SHIMIN_SCHOOL_SOURCE = 'inzai-shimin-school'
export const INZAI_SHIMIN_SCHOOL_BASE = 'https://inzaiec.machikatsu.co.jp'
export const INZAI_SHIMIN_SCHOOL_LIST_URL = `${INZAI_SHIMIN_SCHOOL_BASE}/building/index.html?cat=`

export function detailUrl(no: string): string {
  return `${INZAI_SHIMIN_SCHOOL_BASE}/course/detail.html?no=${no}`
}

export type SchoolListItem = {
  no: string
  title: string
  /** 開催日（YYYY-MM-DD） */
  date: string
  /** 施設名（一覧の帯。例：印西市市民活動支援センター） */
  facility: string
  /** 一覧の受付状態（予約受付中／受付終了 など） */
  acceptance: string
}

export type SchoolSession = { n: number | null; month: number; day: number; start: string; end: string }

export type SchoolDetail = {
  title: string
  sessions: SchoolSession[]
  feeText: string
  target: string
  lecturer: string
  placeCell: string
  /** 講座紹介の本文（タグを除いたもの） */
  intro: string
  capacity: number | null
}

export type SchoolCandidate = {
  sourceId: string
  no: string
  title: string
  date: string
  /** JST のローカル日時（YYYY-MM-DDTHH:MM） */
  startAt: string
  endAt: string
  venue: string
  fee: number | null
  capacity: number | null
  facility: string
  description: string
  url: string
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

/** タグを落として改行を保った素のテキストにする */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>[ \t]*\r?\n?/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .split('\n')
    .map((l) => l.replace(/[ \t　]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export function parseListHtml(html: string): SchoolListItem[] {
  const out: SchoolListItem[] = []
  for (const chunk of html.split(/<article[\s>]/).slice(1)) {
    const body = chunk.split('</article>')[0]
    const no = /detail\.html\?no=(\d+)/.exec(body)?.[1]
    const title = /<h3[^>]*>([\s\S]*?)<\/h3>/.exec(body)?.[1]
    const date = /開催日[｜|:：]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(body)
    if (!no || !title || !date) continue
    out.push({
      no,
      title: oneLine(htmlToText(title)),
      date: `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}`,
      facility: oneLine(htmlToText(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.exec(body)?.[1] ?? '')),
      acceptance: oneLine(htmlToText(/<li class="accepting">([\s\S]*?)<\/li>/.exec(body)?.[1] ?? '')),
    })
  }
  return out
}

/** 詳細ページの表（th の見出し → td の中身） */
function tableCell(html: string, label: string): string {
  const re = new RegExp(`<h4[^>]*>[^<]*${label}</h4></th>\\s*<td>([\\s\\S]*?)</td>`)
  const m = re.exec(html)
  return m ? htmlToText(m[1]) : ''
}

const z2h = (s: string) => s.normalize('NFKC')

/** 「第１回　12月 5日（土）13:30〜15:30」の並びを読む */
export function parseSessions(text: string): SchoolSession[] {
  const out: SchoolSession[] = []
  for (const rawLine of text.split('\n')) {
    const line = z2h(rawLine)
    const m = /(?:第\s*(\d+)\s*回)?[^\d]*?(\d{1,2})月\s*(\d{1,2})日[^\d]*?(\d{1,2}):(\d{2})\s*[〜~\-ー－–]\s*(\d{1,2}):(\d{2})/.exec(line)
    if (!m) continue
    out.push({
      n: m[1] ? Number(m[1]) : null,
      month: Number(m[2]),
      day: Number(m[3]),
      start: `${m[4].padStart(2, '0')}:${m[5]}`,
      end: `${m[6].padStart(2, '0')}:${m[7]}`,
    })
  }
  return out
}

export function parseDetailHtml(html: string): SchoolDetail {
  const title = oneLine(htmlToText(/<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? '').replace(/＜詳細＞.*$/, ''))
  const introHtml = /<div class="moji_intro">\s*<p>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ''
  const cap = /定員[^<]*<em>\s*(\d{1,5})\s*<\/em>/.exec(html)
  return {
    title,
    sessions: parseSessions(tableCell(html, '開催日時')),
    feeText: oneLine(tableCell(html, '受講料')),
    target: oneLine(tableCell(html, '対象者')),
    lecturer: oneLine(tableCell(html, '講師')),
    placeCell: oneLine(tableCell(html, '開催場所')),
    intro: htmlToText(introHtml),
    capacity: cap ? Number(cap[1]) || null : null,
  }
}

export function parseFee(text: string): number | null {
  const t = z2h(text)
  if (/無料/.test(t)) return 0
  const m = /([\d,]+)\s*円/.exec(t)
  return m ? Number(m[1].replace(/,/g, '')) : null
}

/** 講座紹介の「開催場所■」以降の行（住所まで）を会場にする。無ければ表の開催場所 */
export function venueOf(d: SchoolDetail, facility: string): string {
  const m = /開催場所■\s*\n?([\s\S]+)$/.exec(d.intro)
  const fromIntro = m ? oneLine(m[1].split('\n\n')[0]) : ''
  const v = fromIntro || d.placeCell || facility || 'いんざい市民スクール'
  return v.length > 120 ? `${v.slice(0, 119)}…` : v
}

const TITLE_MAX = 80
const INTRO_MAX = 600

export function toCandidate(item: SchoolListItem, d: SchoolDetail | null): SchoolCandidate | null {
  const [y, mo, da] = item.date.split('-').map(Number)
  const s = d?.sessions.find((x) => x.month === mo && x.day === da) ?? null
  if (!d || !s) return null // 時刻が読めないものは登録しない（skipped に回す）
  const multi = d.sessions.length > 1
  const label = multi && s.n ? `（第${s.n}回）` : ''
  const base = item.title || d.title
  const title = base.length + label.length > TITLE_MAX ? `${base.slice(0, TITLE_MAX - label.length - 1)}…${label}` : `${base}${label}`
  const ymd = `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`
  const url = detailUrl(item.no)
  const schedule = d.sessions.map((x) => `${x.n ? `第${x.n}回 ` : ''}${x.month}月${x.day}日 ${x.start}〜${x.end}`).join(' ／ ')
  const lecturer = d.lecturer.replace(/[\s　]*氏$/, '').trim()
  const intro = d.intro.length > INTRO_MAX ? `${d.intro.slice(0, INTRO_MAX)}…` : d.intro
  const lines = [
    `いんざい市民スクール（${item.facility || '印西市市民活動支援センター'}）の講座です。`,
    multi ? `日程：${schedule}` : '',
    lecturer ? `講師：${lecturer}` : '',
    d.target ? `対象：${d.target}` : '',
    d.feeText ? `受講料：${d.feeText}` : '',
    '',
    intro,
    '',
    `詳細・申し込み（いんざい市民スクール・前日まで）：${url}`,
  ]
  return {
    sourceId: `course:${item.no}`,
    no: item.no,
    title,
    date: ymd,
    startAt: `${ymd}T${s.start}`,
    endAt: `${ymd}T${s.end}`,
    venue: venueOf(d, item.facility),
    fee: parseFee(d.feeText),
    capacity: d.capacity,
    facility: item.facility,
    description: lines.filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== '')).join('\n').trim(),
    url,
  }
}
