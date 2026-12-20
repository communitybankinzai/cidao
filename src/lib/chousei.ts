// 日程調整（2026-12-21 事業主決定A）の、画面とサーバーの両方で使う決まりと計算。
// データベースには触らない（テストしやすいように、ここは入力の整え方と集計だけ）。

export const CHOUSEI_LIMITS = {
  title: 80,
  description: 1000,
  optionLabel: 60,
  options: 30,        // 候補は30個まで
  name: 30,
  comment: 200,
  responses: 200,     // 1つの調整に答えられるのは200人まで（いたずらで埋められないように）
  pollsPerDay: 20,    // 1人が1日に作れる数
} as const

export const ANSWERS = ['yes', 'maybe', 'no'] as const
export type Answer = (typeof ANSWERS)[number]
export const ANSWER_MARK: Record<Answer, string> = { yes: '○', maybe: '△', no: '×' }
export const ANSWER_LABEL: Record<Answer, string> = { yes: '参加できる', maybe: 'たぶん・未定', no: '参加できない' }

export function isAnswer(v: unknown): v is Answer {
  return typeof v === 'string' && (ANSWERS as readonly string[]).includes(v)
}

/** 候補の欄（1行に1つ）を候補の一覧にする。空の行と、同じ候補の重複は除く */
export function parseOptionLines(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const label = raw.replace(/\s+/g, ' ').trim()
    if (!label || seen.has(label)) continue
    seen.add(label)
    out.push(label)
  }
  return out
}

/** 候補の一覧が決まりに合うか。合わなければ理由を返す（合えば null） */
export function optionsError(labels: string[]): string | null {
  if (labels.length === 0) return '候補の日時を1つ以上入れてください'
  if (labels.length > CHOUSEI_LIMITS.options) return `候補は${CHOUSEI_LIMITS.options}個までです`
  const long = labels.find((l) => l.length > CHOUSEI_LIMITS.optionLabel)
  if (long) return `候補は1つ${CHOUSEI_LIMITS.optionLabel}字までです（「${long.slice(0, 15)}…」）`
  return null
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土']

/** 日付（YYYY-MM-DD）と時刻（HH:MM・任意）から候補の文字を作る。例「12/24(水) 19:00〜」 */
export function formatOptionLabel(date: string, time?: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  if (Number.isNaN(d.getTime())) return null
  const base = `${Number(m[2])}/${Number(m[3])}(${WEEK[d.getUTCDay()]})`
  return time && /^\d{2}:\d{2}$/.test(time) ? `${base} ${time}〜` : base
}

/** 答えの入力（候補id → 答え）を、その調整の候補だけ・正しい答えだけに絞る */
export function sanitizeAnswers(input: Record<string, unknown>, optionIds: string[]): Record<string, Answer> {
  const out: Record<string, Answer> = {}
  for (const id of optionIds) {
    const v = input[id]
    if (isAnswer(v)) out[id] = v
  }
  return out
}

export type Tally = { optionId: string; yes: number; maybe: number; no: number; score: number }

/** 候補ごとに ○△× を数える。score は ○=2・△=1 の合計（いちばん集まりやすい日を見つけるため） */
export function tally(optionIds: string[], responses: { answers: Record<string, unknown> }[]): Tally[] {
  return optionIds.map((optionId) => {
    let yes = 0, maybe = 0, no = 0
    for (const r of responses) {
      const a = r.answers?.[optionId]
      if (a === 'yes') yes++
      else if (a === 'maybe') maybe++
      else if (a === 'no') no++
    }
    return { optionId, yes, maybe, no, score: yes * 2 + maybe }
  })
}

/** いちばん集まりやすい候補（score が最大・○が1つ以上）。同点はすべて返す。回答がなければ空 */
export function bestOptionIds(t: Tally[]): string[] {
  const max = Math.max(0, ...t.filter((x) => x.yes > 0).map((x) => x.score))
  if (max === 0) return []
  return t.filter((x) => x.yes > 0 && x.score === max).map((x) => x.optionId)
}

/** 文字列の長さを決まりに合わせて整える（前後の空白を除く）。範囲外なら null */
export function cleanText(v: unknown, max: number, { required = false } = {}): string | null | undefined {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) return required ? undefined : null
  if (s.length > max) return undefined
  return s
}
