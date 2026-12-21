'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CHOUSEI_LIMITS, formatOptionLabel, parseOptionLines } from '@/lib/chousei'
import { createPoll } from '../../actions'

const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50'
const label = 'block text-sm font-semibold text-slate-800 dark:text-slate-100'

/** 日付と時刻を選んで候補の欄に1行足す部品。作る画面と、あとから候補を足す画面の両方で使う */
export function OptionPicker({ onAdd }: { onAdd: (line: string) => void }) {
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800">
      <label className="text-xs text-slate-600 dark:text-slate-300">
        日付
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${field} mt-0.5 w-auto`} />
      </label>
      <label className="text-xs text-slate-600 dark:text-slate-300">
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
        className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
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
  const [optionsText, setOptionsText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const count = parseOptionLines(optionsText).length

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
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

      <div className="space-y-2">
        <label htmlFor="cs-options" className={label}>候補の日時（必須・1行に1つ）</label>
        <OptionPicker onAdd={(l) => setOptionsText((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n${l}` : l))} />
        <textarea
          id="cs-options"
          value={optionsText}
          onChange={(e) => setOptionsText(e.target.value)}
          rows={6}
          required
          placeholder={'例：\n1/10(土) 10:00〜\n1/11(日) 14:00〜\n1/17(土) 10:00〜'}
          className={`${field} font-mono`}
        />
        <p className="text-xs text-slate-500 dark:text-slate-400">
          いま {count} 個（{CHOUSEI_LIMITS.options} 個まで）。文字で直接書いてもかまいません。
        </p>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}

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
