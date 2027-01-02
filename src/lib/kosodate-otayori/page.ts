// 印西市「いんざい子育てナビ」の、子育て支援拠点・児童館の『おたより』ページの解析（AI は使わない）。
//   おたよりの一覧（0000018918）… 月ごとの PDF へのリンク。施設名はファイル名（ローマ字）しか書かれていない
//   各施設のおたより（0000018917）… 駅圏ごとの表。施設名と PDF の対応はここから取る
// ファイル名は「kogituneR9.1.pdf」の形（R9.1＝令和9年1月号）。

export const OTAYORI_LIST_URL = 'https://www.city.inzai.lg.jp/kosodatenavi/0000018918.html'
export const OTAYORI_GUIDE_URL = 'https://www.city.inzai.lg.jp/kosodatenavi/0000018917.html'

export type Issue = { year: number; month: number }

export type OtayoriPdf = {
  /** 読んだ印に使う名前（ファイル名から .pdf を除いたもの） */
  key: string
  url: string
  /** 施設名。案内ページの表に無ければ空（PDF の中の名前を使う） */
  facility: string
  /** 何年何月号か。分からなければ null */
  issue: Issue | null
}

type Link = { url: string; key: string; index: number }

const ALLOWED_PREFIX = 'https://www.city.inzai.lg.jp/'

function pdfLinks(html: string, baseUrl: string): Link[] {
  const out: Link[] = []
  for (const m of html.matchAll(/<a\s[^>]*?href\s*=\s*["']([^"']+?\.pdf)["']/gi)) {
    let url: URL
    try {
      url = new URL(m[1], baseUrl)
    } catch {
      continue
    }
    if (!url.href.startsWith(ALLOWED_PREFIX)) continue
    const file = url.pathname.split('/').pop() ?? ''
    const key = safeDecode(file).replace(/\.pdf$/i, '')
    if (key) out.push({ url: url.href, key, index: m.index ?? 0 })
  }
  return out
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function textOf(html: string): string {
  return html
    .replace(/<br[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim()
}

/** ファイル名の末尾の号（R9.1 → 2027年1月） */
export function issueFromKey(key: string): Issue | null {
  const m = /R(\d{1,2})[._-](\d{1,2})(?:\D*)$/i.exec(key.normalize('NFKC'))
  if (!m) return null
  const year = 2018 + Number(m[1])
  const month = Number(m[2])
  return month >= 1 && month <= 12 ? { year, month } : null
}

/** 施設ごとのローマ字の部分（号を除いたファイル名）。来月分が案内の表に無くても施設名を引けるように */
export function stemOfKey(key: string): string {
  return key.replace(/[._\- ]?R\d{1,2}[._-]\d{1,2}.*$/i, '').toLowerCase()
}

/** 案内ページの表から「ファイル名／ローマ字の部分 → 施設名」を作る */
export function parseFacilityNames(html: string, baseUrl: string = OTAYORI_GUIDE_URL): Map<string, string> {
  const out = new Map<string, string>()
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const td = /<td[^>]*>([\s\S]*?)<\/td>/i.exec(tr[1])
    if (!td) continue
    // 「（注意）令和8年度は休止」などの断り書きは名前に入れない
    const name = textOf(td[1]).split(/[（(]注意[）)]/)[0].replace(/[\s　]+/g, ' ').trim()
    if (!name) continue
    for (const l of pdfLinks(tr[1], baseUrl)) {
      out.set(l.key, name)
      out.set(stemOfKey(l.key), name)
    }
  }
  return out
}

/** 一覧ページの PDF を、施設名と号を付けて返す（同じファイルは1回だけ） */
export function parseOtayoriList(html: string, names: Map<string, string>, baseUrl: string = OTAYORI_LIST_URL): OtayoriPdf[] {
  const seen = new Set<string>()
  const out: OtayoriPdf[] = []
  // ファイル名に号が無いときは、直前の見出し「おたより1月」と、ページの日付から決める
  const stamp = /\[(\d{4})年(\d{1,2})月\d{1,2}日\]/.exec(html)
  const headings = [...html.matchAll(/おたより\s*(\d{1,2}|[０-９]{1,2})月/g)]
  for (const l of pdfLinks(html, baseUrl)) {
    if (seen.has(l.key)) continue
    seen.add(l.key)
    let issue = issueFromKey(l.key)
    if (!issue && stamp) {
      const heading = headings.filter((h) => (h.index ?? 0) < l.index).pop()
      const month = heading ? Number(heading[1].normalize('NFKC')) : 0
      if (month >= 1 && month <= 12) {
        const pageYear = Number(stamp[1])
        const diff = month - Number(stamp[2])
        issue = { year: diff < -6 ? pageYear + 1 : diff > 6 ? pageYear - 1 : pageYear, month }
      }
    }
    out.push({ key: l.key, url: l.url, facility: names.get(l.key) ?? names.get(stemOfKey(l.key)) ?? '', issue })
  }
  return out
}
