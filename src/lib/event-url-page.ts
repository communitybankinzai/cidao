// サイト URL からの読み取り（/api/events/scan-url）で、ページの HTML から
// 「AI に渡す本文」と「本文の中のチラシ画像」を取り出す。外部ライブラリなしの素朴な処理。
//
// 2026-11-27：印西市立図書館のページ（3つの館のクリスマス会）が「イベント0件」になった。
// 取り出した 1,351 文字のうち催しの説明は約300文字で、残りはメニューが2回分だった。
// → ヘッダー・メニュー・フッターを先に外す。あわせて、本文中の画像に番号の印を付け、
//   AI が「どの催しのチラシか」を番号で答えられるようにする。

import { toAbsoluteSafe } from '@/lib/url-guard'

export type PageImage = {
  /** 絶対 URL（安全確認済み） */
  url: string
  /** ファイル名（日本語は読める形に戻す） */
  name: string
  alt: string
}

/** ページからリンクされている PDF（予定表・チラシなど） */
export type PagePdf = {
  /** 絶対 URL（安全確認済み） */
  url: string
  /** 画面に出す名前。リンクの文字、無ければファイル名 */
  name: string
}

export type ExtractedPage = {
  /** AI に渡す本文。画像の位置には「[画像0: ファイル名]」の印が入る */
  text: string
  images: PageImage[]
  /** 本文にある PDF のリンク。日程が載っていそうなものを先に並べる */
  pdfs: PagePdf[]
}

const MAX_IMAGES = 8
const MAX_PDFS = 8

// 日程が載っていそうな PDF（2026-12-28：市の「子育てコンシェルジュ相談」は、日程が年間予定表の PDF にしか無かった）
const SCHEDULE_PDF_RE = /予定|日程|年間|カレンダー|スケジュール|チラシ|ちらし|案内|募集|開催|プログラム|schedule|calendar/i

// 飾り・部品の画像（ロゴ・ボタン・アイコンなど）。チラシの候補にしない
const DECORATION_RE = /(^|[\/_.-])(logo|icon|btn|button|banner|bnr|spacer|arrow|bg|sprite|loading|avatar|emoji)([\/_.-]|\d|$)/i
const PHOTO_EXT_RE = /\.(jpe?g|png|webp|gif)$/i

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
}

function attr(tag: string, name: string): string {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return decodeEntities((m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim())
}

function fileName(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''
    try {
      return decodeURIComponent(last)
    } catch {
      return last
    }
  } catch {
    return ''
  }
}

/** メニュー・ヘッダー・フッターなど、本文でない部分を外す */
function stripChrome(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(header|nav|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ')
}

function toText(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|td|th|dd|dt|h[1-6]|section|article|table)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

/**
 * PDF のリンクの文字を、画面に出す名前に整える。市のページは2つの形がある。
 *   「(年間予定表：nenkan.pdf サイズ：348KB)」→「年間予定表」
 *   「子育て支援施設(ファイル名：ichiran.pdf サイズ：4MB)」→「子育て支援施設」
 */
function pdfLabel(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim()
  const wrapped = /^[（(]\s*([^：:（）()]{1,60})[：:][^（）()]*\.pdf/i.exec(t)
  if (wrapped && !/^ファイル名/.test(wrapped[1])) return wrapped[1].trim()
  return t.replace(/\s*[（(]\s*ファイル名[\s\S]*$/, '').trim()
}

/** 本文にある PDF のリンクを拾う。日程が載っていそうな名前のものを先に並べる */
export function pagePdfs(html: string, base: URL): PagePdf[] {
  const out: PagePdf[] = []
  for (const m of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'href')
    const url = href ? toAbsoluteSafe(href, base) : null
    if (!url || !/\.pdf$/i.test(new URL(url).pathname)) continue
    if (out.some((p) => p.url === url)) continue
    // 市のページのように、名前がリンクの外（すぐ後ろの「(年間予定表：…pdf」）に書いてあることがある
    const after = toText(html.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 200)).split('\n')[0]
    const outside = /^[（(]/.test(after) && /\.pdf/i.test(after) ? pdfLabel(after) : ''
    const name = pdfLabel(toText(m[1])) || outside || fileName(url)
    out.push({ url, name: name.slice(0, 80) })
  }
  const score = (p: PagePdf) => (SCHEDULE_PDF_RE.test(`${p.name} ${fileName(p.url)}`) ? 0 : 1)
  return out
    .map((p, i) => ({ p, i }))
    .sort((a, b) => score(a.p) - score(b.p) || a.i - b.i)
    .map(({ p }) => p)
    .slice(0, MAX_PDFS)
}

/**
 * HTML から本文と画像を取り出す。
 * 本文を外しすぎて短くなったとき（本文まで header などに入っているページ）は、外さない版に戻す。
 */
export function extractPage(html: string, base: URL, minChars = 50): ExtractedPage {
  const run = (source: string): ExtractedPage => {
    const images: PageImage[] = []
    const seen = new Set<string>()
    const marked = source.replace(/<img\b[^>]*>/gi, (tag) => {
      const src = attr(tag, 'src') || attr(tag, 'data-src')
      if (!src || src.startsWith('data:')) return ' '
      const url = toAbsoluteSafe(src, base)
      if (!url) return ' '
      let path = ''
      try {
        path = new URL(url).pathname
      } catch {
        return ' '
      }
      if (!PHOTO_EXT_RE.test(path) || DECORATION_RE.test(path)) return ' '
      // 幅・高さが小さいと書いてある画像は部品
      const w = Number(attr(tag, 'width'))
      const h = Number(attr(tag, 'height'))
      if ((w > 0 && w < 120) || (h > 0 && h < 120)) return ' '
      const alt = attr(tag, 'alt')
      const name = fileName(url)
      let idx = images.findIndex((i) => i.url === url)
      if (idx < 0) {
        if (seen.size >= MAX_IMAGES) return ' '
        seen.add(url)
        idx = images.push({ url, name, alt }) - 1
      }
      return ` [画像${idx}: ${name}${alt ? `／${alt}` : ''}] `
    })
    return { text: toText(marked), images, pdfs: pagePdfs(source, base) }
  }

  const noScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
  const stripped = run(stripChrome(html))
  if (stripped.text.length >= minChars) return stripped
  return run(noScripts)
}

/** AI が答えた画像の番号を URL に直す。範囲外・番号なしは null */
export function flyerUrlAt(images: PageImage[], index: unknown): string | null {
  if (typeof index !== 'number' || !Number.isInteger(index)) return null
  return images[index]?.url ?? null
}
