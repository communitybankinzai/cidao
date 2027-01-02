// 印西市立図書館（https://www.library.city.inzai.lg.jp/）の催しを読む部分。AI は使わない（HTML の解析のみ）。
//
// 1. おはなし会の日程（/children/other_event/）
//    「【1月のおはなし会】」の下に館ごとの箇条書きがある。ほぼひらがなで、年は書いていない:
//      ◆おおもりとしょかん（ばしょ：おはなししつ）／10にち，24にち（にちようび）ごご2じから
//    年は曜日と日付の組み合わせで決め、館ごと・日付ごとに1件にする。終了時刻は書いていないので「未定」。
// 2. 催しもの（/category/event/）の記事。本文に「日程：12月6日（日） 10時30分～」の欄があるものだけを読む。
//    日付か時刻が読めないものは入れない。本文は転記せず、日時・場所・対象・定員だけを使う。

import { isSimilarTitle, type OtherEventRow } from '@/lib/inzai-bunka/sync'
import { WEEKDAYS, dateByWeekday, htmlLines, stripMobileNumbers, type SiteCandidate } from '@/lib/event-sync/site-sync'

export const INZAI_LIBRARY_SOURCE = 'inzai-library'
export const LIBRARY_ORIGIN = 'https://www.library.city.inzai.lg.jp'
export const LIBRARY_EVENT_LIST_URL = `${LIBRARY_ORIGIN}/category/event/`
export const LIBRARY_OHANASHI_URL = `${LIBRARY_ORIGIN}/children/other_event/`
const LIBRARY_NAME = '印西市立図書館'

/** 住所と電話は施設案内（/about/institution/・2027-01 確認） */
export const LIBRARIES = [
  { short: '大森', kana: 'おおもり', address: '印西市大森2535', tel: '0476-42-8686', building: '文化ホール' },
  { short: '小林', kana: 'こばやし', address: '印西市小林北5-1-6', tel: '0476-97-0005', building: '小林コミュニティプラザ' },
  { short: 'そうふけ', kana: 'そうふけ', address: '印西市原3-4', tel: '0476-45-2566', building: 'ふれあい文化館' },
  { short: '小倉台', kana: 'おぐらだい', address: '印西市小倉台4-5', tel: '0476-47-5511', building: '小倉台図書館' },
  { short: '印旛', kana: 'いんば', address: '印西市美瀬1-25', tel: '0476-80-3850', building: 'ふれあいセンターいんば' },
  { short: '本埜', kana: 'もとの', address: '印西市滝野3-4', tel: '0476-97-3210', building: '本埜ファミリア館' },
] as const

export type Library = (typeof LIBRARIES)[number]

const libName = (l: Library) => `${l.short}図書館`

export function findLibrary(text: string): Library | null {
  return LIBRARIES.find((l) => text.includes(`${l.short}図書館`) || text.includes(`${l.kana}としょかん`)) ?? null
}

export type LibraryCandidate = SiteCandidate & {
  kind: 'ohanashi' | 'article'
  library: Library | null
  /** 館名を付ける前の題名（重複の判定に使う） */
  baseTitle: string
}

/** 他の経路で登録済みの同じ催しか（同じ日であることは呼び出し側で確かめる）。館が違えば別の催し */
export function isSameLibraryEvent(c: LibraryCandidate, o: OtherEventRow): boolean {
  const text = `${o.title} ${o.location ?? ''} ${o.organizer_name_text ?? ''}`
  if (!text.includes(c.library ? libName(c.library) : '図書館')) return false
  return c.kind === 'ohanashi' ? /おはなし(会|かい)/.test(o.title) : isSimilarTitle(c.baseTitle, o.title)
}

const z2 = (n: number) => String(n).padStart(2, '0')
const md = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日（${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`

// ===========================
// おはなし会
// ===========================

export type OhanashiBlock = { month: number; libraryLabel: string; library: Library | null; room: string; schedule: string }

/** ひらがなの場所の名前を、読みやすい表記に直す（知らない名前はそのまま） */
const ROOM_LABEL: Record<string, string> = {
  おはなししつ: 'おはなし室',
  'こばやしこうみんかん ゆうぎしつ': '小林公民館 遊戯室',
  いんばじどうかん: 'いんば児童館',
}

export function parseOhanashiHtml(html: string): OhanashiBlock[] {
  const section = html.replace(/<!--[\s\S]*?-->/g, '').split('id="kids_event"')[0]
  const out: OhanashiBlock[] = []
  for (const part of section.split(/(?=【\s*[0-9０-９]{1,2}\s*月のおはなし会)/).slice(1)) {
    const month = Number(/【\s*(\d{1,2})\s*月/.exec(part.slice(0, 20).normalize('NFKC'))?.[1])
    const list = /<ul[^>]*p-event__list[^>]*>([\s\S]*?)<\/ul>/.exec(part)?.[1] ?? ''
    for (const li of list.split(/<li[^>]*>/).slice(1)) {
      const [head = '', ...rest] = htmlLines(li)
      const m = /^[◆■●・]?\s*(.+?)\s*[（(]\s*ばしょ\s*[:：]\s*(.+?)\s*[）)]/.exec(head)
      if (!month || !m) continue
      out.push({ month, libraryLabel: m[1], library: findLibrary(m[1]), room: ROOM_LABEL[m[2]] ?? m[2], schedule: rest.join(' ') })
    }
  }
  return out
}

const KANA_WEEKDAYS = ['にち', 'げつ', 'か', 'すい', 'もく', 'きん', 'ど']

/** 「10にち，24にち（にちようび） ごご2じから」→ 日と曜日の並びと開始時刻。読めなければ理由 */
export function parseOhanashiSchedule(
  text: string,
): { days: { day: number; weekday: number }[]; time: string } | { reason: string } {
  const t = text.normalize('NFKC')
  if (/おやすみ|お休み|休み|休館|きゅうかん|中止|ちゅうし/.test(t)) return { reason: 'お休み' }

  const days: { day: number; weekday: number }[] = []
  let pending: number[] = []
  const re = /(\d{1,2})\s*(?:にち|日(?!曜))|(にち|げつ|か|すい|もく|きん|ど)ようび|\(\s*([日月火水木金土])(?:曜日?)?\s*\)|([日月火水木金土])曜/g
  for (const m of t.matchAll(re)) {
    if (m[1]) {
      pending.push(Number(m[1]))
      continue
    }
    const weekday = m[2] ? KANA_WEEKDAYS.indexOf(m[2]) : WEEKDAYS.indexOf(m[3] ?? m[4])
    days.push(...pending.map((day) => ({ day, weekday })))
    pending = []
  }
  if (days.length === 0 || pending.length > 0) return { reason: `日付と曜日が読めない（${text}）` }

  const times = new Set<string>()
  for (const m of t.matchAll(/(ごぜん|ごご|午前|午後)?\s*(\d{1,2})\s*(?:じ|時|:)\s*(?:(\d{1,2})\s*(?:ふん|ぷん|分)?|(はん|半))?/g)) {
    let h = Number(m[2])
    if ((m[1] === 'ごご' || m[1] === '午後') && h < 12) h += 12
    times.add(`${z2(h)}:${z2(m[4] ? 30 : Number(m[3] ?? 0))}`)
  }
  if (times.size !== 1) return { reason: `時刻が読めない（${text}）` }
  return { days, time: [...times][0] }
}

export function toOhanashiCandidates(b: OhanashiBlock, today: string): { candidates: LibraryCandidate[]; reasons: string[] } {
  const label = b.library ? libName(b.library) : b.libraryLabel
  const p = parseOhanashiSchedule(b.schedule)
  if ('reason' in p) return { candidates: [], reasons: [`${p.reason}: おはなし会（${label}）`] }

  const candidates: LibraryCandidate[] = []
  const reasons: string[] = []
  for (const { day, weekday } of p.days) {
    const date = dateByWeekday(b.month, day, weekday, today)
    if (!date) {
      reasons.push(`曜日と日付が合わない: ${b.month}月${day}日（${WEEKDAYS[weekday]}） おはなし会（${label}）`)
      continue
    }
    const room = b.room.includes('小林公民館') || b.room.includes('児童館') ? b.room : `${label} ${b.room}`
    // 会場が図書館の外（小林公民館・いんば児童館）のときは、図書館の住所を付けない
    const venue = b.library && room.startsWith(label) ? `${room}（${b.library.address}）` : room
    const lines = [
      `${LIBRARY_NAME}の公式サイトに載っている「おはなし会」（絵本や紙しばいなどの読み聞かせ）を、自動でご紹介しています。`,
      [`■日時：${md(date)} ${p.time}から`, `■場所：${room}`, b.library ? `■問い合わせ：${label} ${b.library.tel}` : ''].filter(Boolean).join('\n'),
      '日程は変わることがあります。お出かけの前に公式ページをご確認ください。',
      `公式ページ：${LIBRARY_OHANASHI_URL}`,
    ]
    candidates.push({
      kind: 'ohanashi',
      library: b.library,
      baseTitle: 'おはなし会',
      sourceId: `ohanashi:${b.library?.short ?? b.libraryLabel}:${date}`,
      date,
      title: `おはなし会（${label}）`,
      startAt: `${date}T${p.time}`,
      endAt: null,
      venue,
      organizer: label,
      category: 'kodomo',
      capacity: null,
      url: LIBRARY_OHANASHI_URL,
      description: lines.join('\n\n'),
    })
  }
  return { candidates, reasons }
}

// ===========================
// 催しものの記事
// ===========================

export type LibraryPost = { id: string; url: string; postedOn: string; title: string; term: string }

export function parseEventListHtml(html: string): LibraryPost[] {
  const out: LibraryPost[] = []
  for (const chunk of html.split(/<article[^>]*c-news__item[^>]*>/).slice(1)) {
    const body = chunk.split('</article>')[0]
    const link = /href="(https:\/\/www\.library\.city\.inzai\.lg\.jp\/(\d+)\/)"/.exec(body)
    const posted = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(body)
    const title = /c-news__txt">([\s\S]*?)<\/p>/.exec(body)?.[1]
    if (!link || !posted || !title) continue
    out.push({
      id: link[2],
      url: link[1],
      postedOn: `${posted[1]}-${z2(Number(posted[2]))}-${z2(Number(posted[3]))}`,
      title: htmlLines(title).join(' '),
      term: htmlLines(/c-library_term">([\s\S]*?)<\/li>/.exec(body)?.[1] ?? '').join(''),
    })
  }
  return out
}

const POST_MAX_AGE_DAYS = 180
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/** 記事のページを読まなくてよいなら理由を返す */
export function postExcludeReason(p: LibraryPost, today: string): string | null {
  const t = p.title.normalize('NFKC')
  if (/^\d{1,2}月のおはなし会$/.test(t)) return 'おはなし会は日程のページから取り込む'
  if (/中止|延期/.test(t)) return '中止・延期のお知らせ'
  if (daysBetween(p.postedOn, today) > POST_MAX_AGE_DAYS) return '古い記事'
  return null
}

export function articleLines(html: string): string[] {
  const body = html.split('class="p-singular"')[1]?.split('</main>')[0] ?? ''
  return htmlLines(body.replace(/^[^>]*>/, '')).map((l) => l.normalize('NFKC'))
}

const DATE_LABEL = /^[■●◆◇○▼・【]?\s*(?:日 ?時|日 ?程|日 ?付|開催日時|開催日)\s*】?\s*(?:[:;]\s*(.*))?$/
const labelValue = (lines: string[], label: RegExp): string => {
  const re = new RegExp(`^[■●◆◇○▼・【]?\\s*(?:${label.source})\\s*】?\\s*[:;]\\s*(.+)$`)
  for (const l of lines) {
    const m = re.exec(l)
    if (m) return m[1].trim()
  }
  return ''
}

/** 記事の「日時」の値を日付に直す。期間（～）や年が決められないものは理由を返す */
export function parseArticleDates(value: string, postedOn: string): { dates: string[] } | { reason: string } {
  const re = /(?:(令和\s*\d+|20\d{2})\s*年\s*)?(\d{1,2})\s*(?:月|\/)\s*(\d{1,2})\s*日?\s*(?:\(\s*([日月火水木金土])[^)]*\))?/g
  const text = value.normalize('NFKC')
  const found = [...text.matchAll(re)]
  if (found.length === 0) return { reason: '日付が読めない' }
  if (/(?:日|\))\s*[~〜–-]\s*(?:令和\s*\d+年)?(?:\d{1,2}月)?\s*\d{1,2}日/.test(text)) return { reason: '期間の催し' }

  const dates: string[] = []
  for (const m of found) {
    const [, era, mm, dd, wd] = m
    const month = Number(mm)
    const py = Number(postedOn.slice(0, 4))
    const explicit = era ? (era.startsWith('令和') ? 2018 + Number(era.replace(/\D/g, '')) : Number(era)) : null
    if (!explicit && !wd) return { reason: '年が決められない（曜日も年も無い）' }
    let date: string | null = null
    for (const y of explicit ? [explicit] : [py, py + 1]) {
      const d = new Date(Date.UTC(y, month - 1, Number(dd)))
      if (d.getUTCMonth() !== month - 1 || (wd && WEEKDAYS[d.getUTCDay()] !== wd)) continue
      const iso = d.toISOString().slice(0, 10)
      const diff = daysBetween(postedOn, iso)
      if (diff >= -30 && diff <= 300) {
        date = iso
        break
      }
    }
    if (!date) return { reason: '曜日と日付が合わない' }
    dates.push(date)
  }
  return { dates }
}

/** 「10時30分～（開場10時20分）」→ 開始10:30・終了未定 */
export function parseArticleTime(value: string): { start: string; end: string | null } | null {
  const t = value.normalize('NFKC').replace(/\([^)]*(?:開場|受付)[^)]*\)/g, '')
  const found = [...t.matchAll(/(午前|午後)?\s*(\d{1,2})\s*(?::(\d{2})|時(?!間)\s*(?:(\d{1,2})\s*分|(半))?)/g)]
  if (found.length === 0) return null
  const hm = (m: RegExpExecArray, ampm: string | undefined) => {
    let h = Number(m[2])
    if (ampm === '午後' && h < 12) h += 12
    return `${z2(h)}:${z2(m[5] ? 30 : Number(m[3] ?? m[4] ?? 0))}`
  }
  const [a, b] = found
  const start = hm(a, a[1])
  const between = b ? t.slice(a.index + a[0].length, b.index).trim() : ''
  const end = b && /^(?:頃)?\s*(?:[~〜–―ー-]|から)$/.test(between) ? hm(b, b[1] ?? a[1]) : null
  return { start, end: end && end > start ? end : null }
}

export function cleanArticleTitle(title: string): string {
  const t = title
    .replace(/[【\[][^】\]]*\d[^】\]]*[】\]]\s*$/, '')
    .replace(/(?:の開催)?(?:について|のお知らせ|のご案内)[!！]?$/, '')
    .replace(/(?:を)?(?:開催|実施)(?:します|いたします)[!！]?$/, '')
    .trim()
  return t || title
}

const CHILD_RE = /子ども|こども|小学|幼児|赤ちゃん|親子|おはなし|えほん|絵本|児童|クリスマス会/

export function toArticleCandidates(post: LibraryPost, lines: string[]): { candidates: LibraryCandidate[]; reasons: string[] } {
  const marks = lines.map((l, i) => ({ i, m: DATE_LABEL.exec(l) })).filter((x) => x.m)
  if (marks.length === 0) return { candidates: [], reasons: [`本文に日時の欄が無い: ${post.title}`] }

  const candidates: LibraryCandidate[] = []
  const reasons: string[] = []
  const baseTitle = cleanArticleTitle(post.title)
  marks.forEach(({ i, m }, n) => {
    const seg = lines.slice(i, marks[n + 1]?.i ?? lines.length)
    const value = m![1]?.trim() || seg[1] || ''
    // 館の名前は、この日時の欄の直前の見出し → 一覧の館の欄 の順で決める（「全館」は決めない）
    const before = lines.slice(Math.max(n > 0 ? marks[n - 1].i + 1 : 0, i - 3), i).reverse()
    const library = before.map(findLibrary).find(Boolean) ?? LIBRARIES.find((l) => l.short === post.term) ?? null
    const heading = `${baseTitle}${library ? `（${libName(library)}）` : ''}`

    const d = parseArticleDates(value, post.postedOn)
    if ('reason' in d) {
      reasons.push(`${d.reason}: ${heading}`)
      return
    }
    const time = parseArticleTime(value) ?? parseArticleTime(labelValue(seg, /時 ?間/))
    if (!time) {
      reasons.push(`時刻が読めない: ${heading}`)
      return
    }
    const scope = marks.length === 1 ? lines : seg
    const place = labelValue(scope, /場 ?所|会 ?場|ところ/)
    const target = labelValue(scope, /対 ?象/)
    const capacityText = labelValue(scope, /定 ?員/)
    const cap = /(\d{1,4})\s*(?:名|人)/.exec(capacityText)
    const inLibrary = !!library && (!place || place.includes(libName(library)) || place.includes(library.building))
    const venue = place ? (inLibrary ? `${place}（${library!.address}）` : place) : library ? `${libName(library)}（${library.address}）` : ''
    const organizer = library ? libName(library) : LIBRARY_NAME

    for (const date of d.dates) {
      const when = `${md(date)} ${time.start}${time.end ? `〜${time.end}` : 'から'}`
      const description = [
        `${LIBRARY_NAME}の公式サイト「催しもの」に載っている催しを、自動でご紹介しています。申し込みの有無などは公式ページをご確認ください。`,
        [
          `■日時：${when}`,
          place ? `■場所：${place}` : '',
          target ? `■対象：${target}` : '',
          capacityText ? `■定員：${capacityText}` : '',
          library ? `■問い合わせ：${libName(library)} ${library.tel}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        `公式ページ：${post.url}`,
      ].join('\n\n')
      candidates.push({
        kind: 'article',
        library,
        baseTitle,
        sourceId: `post:${post.id}:${library?.short ?? '館不明'}:${date}`,
        date,
        title: heading,
        startAt: `${date}T${time.start}`,
        endAt: time.end ? `${date}T${time.end}` : null,
        venue: stripMobileNumbers(venue),
        organizer,
        category: CHILD_RE.test(`${post.title} ${target}`) ? 'kodomo' : 'bunka',
        capacity: cap ? Number(cap[1]) || null : null,
        url: post.url,
        description: stripMobileNumbers(description),
      })
    }
  })
  return { candidates, reasons }
}
