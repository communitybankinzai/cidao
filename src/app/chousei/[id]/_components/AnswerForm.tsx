'use client'

import { useEffect, useState, useSyncExternalStore, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ANSWERS, ANSWER_LABEL, ANSWER_MARK, CHOUSEI_LIMITS, type Answer } from '@/lib/chousei'
import { deleteResponse, submitResponse } from '../../actions'

export type PublicResponse = { id: string; name: string; comment: string | null; answers: Record<string, unknown>; created_at: string }

type Saved = { responseId: string; editToken: string; name?: string }
const storageKey = (pollId: string) => `chousei:${pollId}`
const NAME_KEY = 'chousei:last-name'
// 入力欄を作り直した後（答えた・消した直後）にも、結果の一言を出すための一時メモ
let pendingDone: string | null = null

const ON: Record<Answer, string> = {
  yes: 'border-emerald-600 bg-emerald-600 text-white',
  maybe: 'border-amber-500 bg-amber-500 text-white',
  no: 'border-slate-500 bg-slate-500 text-white',
}

// この端末に残した「答えた人の鍵」を読む（サーバーでは null）。保存の変化は自分で知らせる
const listeners = new Set<() => void>()
function subscribe(cb: () => void) {
  listeners.add(cb)
  window.addEventListener('storage', cb)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', cb)
  }
}
function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null // 端末に保存できない設定のときは、新しい回答として扱う
  }
}
function writeStore(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch { /* 保存できなくても答えは届いている */ }
  listeners.forEach((l) => l())
}

/** ○△× を付けて答える欄。答えた人の鍵はこの端末にだけ残し、同じ端末からなら直せる */
export function AnswerForm(props: {
  pollId: string
  options: { id: string; label: string }[]
  responses: PublicResponse[]
  closed: boolean
}) {
  const raw = useSyncExternalStore(subscribe, () => readStore(storageKey(props.pollId)), () => null)
  const lastName = useSyncExternalStore(subscribe, () => readStore(NAME_KEY), () => null)
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false)
  let saved: Saved | null = null
  try {
    saved = raw ? (JSON.parse(raw) as Saved) : null
  } catch {
    saved = null
  }
  const savedId = saved?.responseId
  const mine = savedId ? props.responses.find((r) => r.id === savedId) : undefined
  if (!mine) saved = null // 作った人に消された・まだ答えていない

  if (props.closed) {
    return <p className="rounded-xl bg-slate-100 p-4 text-base text-slate-700 dark:bg-slate-800 dark:text-slate-200">この日程調整は締め切られました。</p>
  }
  if (!hydrated) return null
  // 鍵が変わったら（答えた・消した）入力欄を作り直して、最新の答えを入れる
  return <AnswerFormInner key={saved?.responseId ?? 'new'} {...props} saved={saved} mine={mine} lastName={lastName ?? ''} />
}

function AnswerFormInner({
  pollId,
  options,
  saved,
  mine,
  lastName,
}: {
  pollId: string
  options: { id: string; label: string }[]
  responses: PublicResponse[]
  closed: boolean
  saved: Saved | null
  mine: PublicResponse | undefined
  lastName: string
}) {
  const router = useRouter()
  const [name, setName] = useState(mine?.name ?? lastName)
  const [comment, setComment] = useState(mine?.comment ?? '')
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => {
    const a: Record<string, Answer> = {}
    for (const o of options) {
      const v = mine?.answers?.[o.id]
      if (v === 'yes' || v === 'maybe' || v === 'no') a[o.id] = v
    }
    return a
  })
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(() => pendingDone)
  useEffect(() => {
    pendingDone = null
  }, [])
  const [pending, start] = useTransition()

  const editing = !!saved

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" aria-labelledby="cs-answer">
      <h2 id="cs-answer" className="text-base font-bold text-slate-900 dark:text-slate-50">
        {editing ? '自分の答えを直す' : '答える（ログインは不要です）'}
      </h2>

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          setError(null)
          setDone(null)
          start(async () => {
            try {
              const r = await submitResponse({ pollId, name, comment, answers, responseId: saved?.responseId, editToken: saved?.editToken })
              writeStore(NAME_KEY, name.trim())
              if (!editing) pendingDone = '答えました。ありがとうございます。この端末からなら、あとで直せます。'
              else setDone('答えを直しました。')
              router.refresh()
              writeStore(storageKey(pollId), JSON.stringify({ responseId: r.responseId, editToken: r.editToken }))
            } catch (err) {
              setError(err instanceof Error ? err.message : '保存に失敗しました')
            }
          })
        }}
      >
        <div className="space-y-1">
          <label htmlFor="cs-name" className="block text-base font-semibold text-slate-800 dark:text-slate-100">お名前（必須）</label>
          <input id="cs-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={CHOUSEI_LIMITS.name} required placeholder="例：中村" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50" />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-base font-semibold text-slate-800 dark:text-slate-100">候補ごとに ○ △ × を選んでください</legend>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {options.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-base font-medium text-slate-900 dark:text-slate-50">{o.label}</span>
                <span role="radiogroup" aria-label={o.label} className="flex gap-1.5">
                  {ANSWERS.map((a) => {
                    const on = answers[o.id] === a
                    return (
                      <button
                        key={a}
                        type="button"
                        role="radio"
                        data-instant="true"
                        aria-checked={on}
                        aria-label={`${o.label}：${ANSWER_LABEL[a]}`}
                        onClick={() => setAnswers((x) => ({ ...x, [o.id]: a }))}
                        className={`size-11 rounded-lg border-2 text-lg font-bold ${on ? ON[a] : 'border-slate-300 bg-white text-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300'}`}
                      >
                        {ANSWER_MARK[a]}
                      </button>
                    )
                  })}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-slate-500 dark:text-slate-400">○ 参加できる　△ たぶん・未定　× 参加できない</p>
        </fieldset>

        <div className="space-y-1">
          <label htmlFor="cs-comment" className="block text-base font-semibold text-slate-800 dark:text-slate-100">ひとこと（任意）</label>
          <input id="cs-comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={CHOUSEI_LIMITS.comment} placeholder="例：午前なら大丈夫です" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50" />
        </div>

        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-base text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
        {done && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-base text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{done}</p>}

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className="min-h-12 flex-1 rounded-xl bg-[#17324F] px-4 text-base font-semibold text-white hover:opacity-90 disabled:opacity-60">
            {pending ? '送っています…' : editing ? 'この内容に直す' : 'この内容で答える'}
          </button>
          {editing && (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (!saved || !window.confirm('自分の答えを消します。よろしいですか？')) return
                start(async () => {
                  try {
                    await deleteResponse({ pollId, responseId: saved.responseId, editToken: saved.editToken })
                    pendingDone = '答えを消しました。'
                    writeStore(storageKey(pollId), null)
                    router.refresh()
                  } catch (err) {
                    setError(err instanceof Error ? err.message : '消せませんでした')
                  }
                })
              }}
              className="min-h-11 text-base text-red-700 underline dark:text-red-300"
            >
              自分の答えを消す
            </button>
          )}
        </div>
      </form>
    </section>
  )
}
