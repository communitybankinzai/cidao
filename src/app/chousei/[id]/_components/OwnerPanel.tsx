'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CHOUSEI_LIMITS } from '@/lib/chousei'
import { OptionPicker } from '../../new/_components/NewPollForm'
import { addOptions, deletePoll, deleteResponse, removeOption, setClosed, setDecided, updatePollText } from '../../actions'

const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50'
const btn = 'min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-base font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100'
const h3 = 'text-base font-semibold text-slate-800 dark:text-slate-100'

/** 作った人だけに出す操作（決める・締め切る・候補を足す／消す・題を直す・回答を消す・調整を消す） */
export function OwnerPanel({
  pollId,
  title,
  description,
  options,
  responses,
  closed,
  decidedOptionId,
  bestOptionIds,
}: {
  pollId: string
  title: string
  description: string
  options: { id: string; label: string }[]
  responses: { id: string; name: string }[]
  closed: boolean
  decidedOptionId: string | null
  bestOptionIds: string[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [decide, setDecide] = useState(decidedOptionId ?? bestOptionIds[0] ?? '')
  const [newOptions, setNewOptions] = useState('')
  const [t, setT] = useState(title)
  const [d, setD] = useState(description)

  const run = (fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    setError(null)
    setMsg(null)
    start(async () => {
      try {
        await fn()
        setMsg(ok)
        after?.()
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'うまくいきませんでした')
      }
    })
  }

  return (
    <details className="group rounded-2xl border border-slate-300 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900" open={false}>
      <summary className="flex min-h-11 cursor-pointer items-center text-base font-bold text-slate-900 dark:text-slate-50">作った人の操作（あなただけに見えています）</summary>

      <div className="mt-3 space-y-6">
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-base text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
        {msg && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-base text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{msg}</p>}

        <div className="space-y-2">
          <h3 className={h3}>日にちを決める</h3>
          <div className="flex flex-wrap gap-2">
            <select value={decide} onChange={(e) => setDecide(e.target.value)} className={`${field} w-auto min-w-48`} aria-label="決める候補">
              <option value="">（選ぶ）</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>{o.label}{bestOptionIds.includes(o.id) ? '（集まりやすい）' : ''}</option>
              ))}
            </select>
            <button type="button" className={btn} disabled={pending || !decide} onClick={() => run(() => setDecided({ pollId, optionId: decide }), 'この日に決めました。ページの上に「決まりました」と出ます。')}>
              この日に決める
            </button>
            {decidedOptionId && (
              <button type="button" className={btn} disabled={pending} onClick={() => run(() => setDecided({ pollId, optionId: null }), '決めた日を取り消しました。', () => setDecide(''))}>
                決めた日を取り消す
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h3 className={h3}>受付</h3>
          <button type="button" className={btn} disabled={pending} onClick={() => run(() => setClosed({ pollId, closed: !closed }), closed ? '受付を再開しました。' : '締め切りました。もう答えられません。')}>
            {closed ? '受付を再開する' : '締め切る'}
          </button>
        </div>

        <div className="space-y-2">
          <h3 className={h3}>候補を足す</h3>
          <OptionPicker onAdd={(l) => setNewOptions((x) => (x.trim() ? `${x.replace(/\s+$/, '')}\n${l}` : l))} />
          <textarea value={newOptions} onChange={(e) => setNewOptions(e.target.value)} rows={3} placeholder="1行に1つ" className={`${field} font-mono`} aria-label="足す候補" />
          <button type="button" className={btn} disabled={pending || !newOptions.trim()} onClick={() => run(() => addOptions({ pollId, optionsText: newOptions }), '候補を足しました。', () => setNewOptions(''))}>
            候補を足す
          </button>
        </div>

        <div className="space-y-2">
          <h3 className={h3}>候補を消す</h3>
          <ul className="space-y-1">
            {options.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 text-base">
                <span className="text-slate-800 dark:text-slate-100">{o.label}</span>
                <button
                  type="button"
                  className="min-h-10 px-2 text-base text-red-700 underline disabled:opacity-50 dark:text-red-300"
                  disabled={pending || options.length <= 1}
                  onClick={() => window.confirm(`「${o.label}」を消します。この候補への答えも見えなくなります。よろしいですか？`) && run(() => removeOption({ pollId, optionId: o.id }), '候補を消しました。')}
                >
                  消す
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2">
          <h3 className={h3}>題と説明を直す</h3>
          <input value={t} onChange={(e) => setT(e.target.value)} maxLength={CHOUSEI_LIMITS.title} className={field} aria-label="題" />
          <textarea value={d} onChange={(e) => setD(e.target.value)} maxLength={CHOUSEI_LIMITS.description} rows={3} className={field} aria-label="説明" />
          <button type="button" className={btn} disabled={pending} onClick={() => run(() => updatePollText({ pollId, title: t, description: d }), '直しました。')}>
            この内容に直す
          </button>
        </div>

        {responses.length > 0 && (
          <div className="space-y-2">
            <h3 className={h3}>回答を消す（いたずら・重複の片付け）</h3>
            <ul className="space-y-1">
              {responses.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 text-base">
                  <span className="text-slate-800 dark:text-slate-100">{r.name}</span>
                  <button
                    type="button"
                    className="min-h-10 px-2 text-base text-red-700 underline disabled:opacity-50 dark:text-red-300"
                    disabled={pending}
                    onClick={() => window.confirm(`${r.name}さんの答えを消します。よろしいですか？`) && run(() => deleteResponse({ pollId, responseId: r.id }), '答えを消しました。')}
                  >
                    消す
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2 border-t border-slate-300 pt-4 dark:border-slate-700">
          <h3 className={h3}>この日程調整を消す</h3>
          <p className="text-sm text-slate-600 dark:text-slate-400">候補もみんなの答えも消え、元に戻せません。</p>
          <button
            type="button"
            disabled={pending}
            className="min-h-11 rounded-lg bg-red-700 px-4 text-base font-semibold text-white hover:bg-red-800 disabled:opacity-50"
            onClick={() => {
              if (!window.confirm('この日程調整を消します。元に戻せません。よろしいですか？')) return
              setError(null)
              start(async () => {
                try {
                  await deletePoll({ pollId })
                  router.push('/chousei')
                } catch (err) {
                  setError(err instanceof Error ? err.message : '消せませんでした')
                }
              })
            }}
          >
            消す
          </button>
        </div>
      </div>
    </details>
  )
}
