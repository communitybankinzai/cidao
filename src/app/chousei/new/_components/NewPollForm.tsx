'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CHOUSEI_LIMITS, formatOptionLabel, parseOptionLines } from '@/lib/chousei'
import { createPoll } from '../../actions'

const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50'
const label = 'block text-base font-semibold text-slate-800 dark:text-slate-100'

/** 日付と時刻を選んで候補の欄に1行足す部品。作る画面と、あとから候補を足す画面の両方で使う */
export function OptionPicker({ onAdd }: { onAdd: (line: string) => void }) {
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800">
      <label className="text-sm text-slate-600 dark:text-slate-300">
        日付
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${field} mt-0.5 w-auto`} />
      </label>
      <label className="text-sm text-slate-600 dark:text-slate-300">
        時刻（任意）
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${field} mt-0.5 w-auto`} />
      </label>
      <button
        type="button"
        data-instant="true"
        disabled={!date}
        onClick={() => {
          const l = formatOptionLabel(date, time || undefined)
          if (l) onAdd(l)
        }}
        className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-base font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
      >
        候補に足す
      </button>
    </div>
  )
}

export function NewPollForm() {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  // 候補は「候補1・候補2…」と同じ形の欄（日付＋時刻）を並べて入れる。文字でまとめて書く欄は畳んで残す
  const [rows, setRows] = useState<{ date: string; time: string }[]>([{ date: '', time: '' }])
  const [extraText, setExtraText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const rowLines = rows
    .map((r) => formatOptionLabel(r.date, r.time || undefined))
    .filter((l): l is string => !!l)
  const optionsText = [...rowLines, extraText].join('\n')
  const count = parseOptionLines(optionsText).length
  const setRow = (i: number, patch: Partial<{ date: string; time: string }>) =>
    setRows((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        if (count === 0) {
          setError('候補の日時を1つ以上入れてください')
          return
        }
        start(async () => {
          try {
            const { id } = await createPoll({ title, description, optionsText })
            router.push(`/chousei/${id}?created=1`)
          } catch (err) {
            setError(err instanceof Error ? err.message : '保存に失敗しました')
          }
        })
      }}
    >
      <div className="space-y-1">
        <label htmlFor="cs-title" className={label}>題（必須）</label>
        <input id="cs-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={CHOUSEI_LIMITS.title} required placeholder="例：1月の定例会" className={field} />
      </div>

      <div className="space-y-1">
        <label htmlFor="cs-desc" className={label}>説明（任意）</label>
        <textarea id="cs-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={CHOUSEI_LIMITS.description} rows={3} placeholder="例：場所は市民活動支援センターです。2時間ほどの予定です。" className={field} />
      </div>

      <fieldset className="space-y-2">
        <legend className={label}>候補の日時（必須）</legend>
        <ol className="space-y-2">
          {rows.map((r, i) => (
            <li key={i} className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800">
              <span className="w-full text-base font-semibold text-slate-700 dark:text-slate-200">候補{i + 1}</span>
              <label className="text-sm text-slate-600 dark:text-slate-300">
                日付
                <input
                  type="date"
                  value={r.date}
                  onChange={(e) => setRow(i, { date: e.target.value })}
                  aria-label={`候補${i + 1}の日付`}
                  className={`${field} mt-0.5 w-auto`}
                />
              </label>
              <label className="text-sm text-slate-600 dark:text-slate-300">
                時刻（任意）
                <input
                  type="time"
                  value={r.time}
                  onChange={(e) => setRow(i, { time: e.target.value })}
                  aria-label={`候補${i + 1}の時刻`}
                  className={`${field} mt-0.5 w-auto`}
                />
              </label>
              {rows.length > 1 && (
                <button
                  type="button"
                  data-instant="true"
                  onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))}
                  aria-label={`候補${i + 1}を消す`}
                  className="min-h-11 rounded-lg px-3 text-base text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  消す
                </button>
              )}
            </li>
          ))}
        </ol>
        <button
          type="button"
          data-instant="true"
          disabled={rows.length >= CHOUSEI_LIMITS.options}
          onClick={() => setRows((xs) => [...xs, { date: '', time: '' }])}
          className="flex min-h-11 w-full items-center justify-center rounded-lg border border-dashed border-slate-400 bg-white px-3 text-base font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-500 dark:bg-slate-900 dark:text-slate-100"
        >
          ＋ もう1つ足す
        </button>
        <details className="rounded-lg border border-slate-200 p-2 dark:border-slate-700">
          <summary className="cursor-pointer text-base text-slate-700 dark:text-slate-200">まとめて文字で書く（1行に1つ）</summary>
          <textarea
            id="cs-options"
            value={extraText}
            onChange={(e) => setExtraText(e.target.value)}
            rows={5}
            aria-label="候補の日時を文字で書く（1行に1つ）"
            placeholder={'例：\n1/10(土) 10:00〜\n1/11(日) 14:00〜\n1/17(土) 10:00〜'}
            className={`${field} mt-2 font-mono`}
          />
        </details>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          いま {count} 個（{CHOUSEI_LIMITS.options} 個まで）。
        </p>
      </fieldset>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-base text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}

      <button
        type="submit"
        disabled={pending}
        className="flex min-h-12 w-full items-center justify-center rounded-xl bg-[#17324F] px-4 text-base font-semibold text-white hover:opacity-90 disabled:opacity-60"
      >
        {pending ? '作っています…' : '作ってリンクを出す'}
      </button>
    </form>
  )
}
