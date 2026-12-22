// 管理画面「オプチャの書き込みを貼る」（2026-12-22 事業主「オプチャの書き込みを管理画面に貼る欄を作って」）。
// LINE オープンチャットには API が無いので、運営が書き込みをコピーして貼る。貼った文を1件ずつに分け、
// 書いた人の名前・@メンションを消してから AI の読み取り（disaster-sns-road-ai）に回す。
// 画面（ブラウザ）でも使うので、node の部品は使わない。

export type PastedMessage = { date: string; time: string | null; text: string }

const DATE_LINE = /^\s*(\d{4})\s*[/.\-年]\s*(\d{1,2})\s*[/.\-月]\s*(\d{1,2})\s*日?\s*(?:[（(][^）)]*[）)])?\s*$/
// LINE のトーク履歴の見出し（「[LINE] …のトーク履歴」「保存日時：…」）
const HEADER_LINE = /^\s*(\[LINE\]|保存日時[:：])/
const TIME = String.raw`(?:(午前|午後)\s*)?(\d{1,2})[:：](\d{2})`
const RE_TAB3 = new RegExp(`^\\s*${TIME}\\t([^\\t]*)\\t(.*)$`)       // 7:08<TAB>名前<TAB>本文（トーク履歴の保存）
const RE_TAB2 = new RegExp(`^\\s*${TIME}\\t(.*)$`)                     // 7:08<TAB>本文
const RE_BRACKET = new RegExp(`^\\s*\\[([^\\]]{1,40})\\]\\s*${TIME}\\s*(.*)$`) // [名前] 7:08 本文
const RE_SPACE = new RegExp(`^\\s*${TIME}\\s+(.+)$`)                   // 7:08 本文（名前が混ざることがある→画面で直してもらう）
// 本文として読まない書き込み（参加・退出・取り消し・写真やスタンプだけ）
const NOISE = /^(\[(写真|スタンプ|画像|動画|ファイル|アルバム|ボイスメッセージ)\]|.*(が参加しました|が退出しました|がメッセージの送信を取り消しました|メッセージの送信を取り消しました|がノートに投稿しました)$)/

function pad(n: number) { return String(n).padStart(2, '0') }

function toTime(ampm: string | undefined, h: string, m: string): string | null {
  let hour = Number(h)
  const minute = Number(m)
  if (ampm === '午後' && hour < 12) hour += 12
  if (ampm === '午前' && hour === 12) hour = 0
  if (hour > 23 || minute > 59) return null
  return `${pad(hour)}:${pad(minute)}`
}

/** 名前・@メンション・前後の引用符を消して整える */
export function cleanOpenchatText(text: string): string {
  return text
    .replace(/@[^\s@　]{1,20}(?=[\s　])/g, '')  // @名前（メンション）。空白の前までのときだけ消す（続けて書いた本文を消さない）
    .replace(/^"([\s\S]*)"$/, '$1')        // トーク履歴の複数行の本文は "…" で囲まれる
    .replace(/[ \t　]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** 貼られた文を書き込みごとに分ける。date は貼った文に日付の行が無いときの日付（YYYY-MM-DD） */
export function parseOpenchatPaste(raw: string, date: string): PastedMessage[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  let current = date
  const out: PastedMessage[] = []
  let open: PastedMessage | null = null
  let sawTime = false
  const push = () => {
    if (!open) return
    const text = cleanOpenchatText(open.text)
    if (text && !NOISE.test(text)) out.push({ ...open, text })
    open = null
  }
  for (const line of lines) {
    if (HEADER_LINE.test(line)) continue
    const d = line.match(DATE_LINE)
    if (d) { push(); current = `${d[1]}-${pad(Number(d[2]))}-${pad(Number(d[3]))}`; continue }
    let m: RegExpMatchArray | null
    let time: string | null = null, body: string | null = null
    if ((m = line.match(RE_TAB3))) { time = toTime(m[1], m[2], m[3]); body = m[5] }
    else if ((m = line.match(RE_TAB2))) { time = toTime(m[1], m[2], m[3]); body = m[4] }
    else if ((m = line.match(RE_BRACKET))) { time = toTime(m[2], m[3], m[4]); body = m[5] }
    else if ((m = line.match(RE_SPACE))) { time = toTime(m[1], m[2], m[3]); body = m[4] }
    if (time && body != null) {
      push(); sawTime = true
      open = { date: current, time, text: body }
    } else if (open) {
      open.text += `\n${line}`
    } else if (line.trim()) {
      open = { date: current, time: null, text: line }
    }
  }
  push()
  // 時刻の付いた書き込みが1つも無い＝1件の書き込みを本文だけコピーしたもの。全体を1件にする
  if (!sawTime) {
    const text = cleanOpenchatText(lines.filter((l) => !HEADER_LINE.test(l) && !DATE_LINE.test(l)).join('\n'))
    return text && !NOISE.test(text) ? [{ date, time: null, text }] : []
  }
  return out
}

/** 書き込みの時刻（日本時間）を ISO にする。時刻が無ければ now */
export function pastedPostedAt(message: Pick<PastedMessage, 'date' | 'time'>, now = new Date()): string {
  if (!message.time || !/^\d{4}-\d{2}-\d{2}$/.test(message.date)) return now.toISOString()
  const t = new Date(`${message.date}T${message.time}:00+09:00`)
  return Number.isFinite(t.getTime()) && t.getTime() <= now.getTime() + 5 * 60000 ? t.toISOString() : now.toISOString()
}
