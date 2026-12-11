'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import {
  DEPARTMENT_MAX,
  FOLLOWUP_STAGES,
  NOTE_MAX,
  stagesFor,
} from '@/lib/proposal-followups'
import { addFollowup, deleteFollowup } from '../followup-actions'

const FIELD =
  'rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm'

/** 運営だけに表示される、「その後」の記録フォーム */
export function FollowupForm({
  proposalId,
  bindingType,
  today,
}: {
  proposalId: string
  bindingType: string
  today: string
}) {
  const router = useRouter()
  const stages = stagesFor(bindingType)
  const isExternal = bindingType === 'external'
  const [stage, setStage] = useState<string>(stages[0])
  const [date, setDate] = useState(today)
  const [department, setDepartment] = useState('')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const submit = () => {
    setMessage(null)
    startTransition(async () => {
      const res = await addFollowup({ proposalId, stage, happenedOn: date, department, note })
      if (res.ok) {
        setMessage({ ok: true, text: '記録しました' })
        setNote('')
        setDepartment('')
        router.refresh()
      } else {
        setMessage({ ok: false, text: res.error })
      }
    })
  }

  return (
    <div className="mt-4 pt-4 border-t border-dashed border-slate-300 dark:border-slate-700 space-y-3">
      <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
        運営メニュー：「その後」を記録する
      </h3>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-slate-500">
          段階
          <select
            value={stage}
            onChange={(e) => setStage(e.target.value)}
            className={`${FIELD} ml-1`}
          >
            {stages.map((s) => (
              <option key={s} value={s}>
                {FOLLOWUP_STAGES[s].label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          日付
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) => setDate(e.target.value)}
            className={`${FIELD} ml-1`}
          />
        </label>
      </div>
      {isExternal && (
        <label className="block text-xs text-slate-500">
          届けた先の課（任意）
          <input
            type="text"
            value={department}
            maxLength={DEPARTMENT_MAX}
            onChange={(e) => setDepartment(e.target.value)}
            placeholder="例：街活性室"
            className={`${FIELD} mt-1 block w-full`}
          />
        </label>
      )}
      <label className="block text-xs text-slate-500">
        メモ（{NOTE_MAX}字まで）
        <textarea
          value={note}
          maxLength={NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          className={`${FIELD} mt-1 block w-full`}
        />
      </label>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={submit} disabled={pending || !date}>
          {pending ? '記録中…' : '記録する'}
        </Button>
        {message && (
          <p
            className={`text-xs ${
              message.ok
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {message.text}
          </p>
        )}
      </div>
    </div>
  )
}

/** 運営だけに表示される、記録を消すボタン（確認つき） */
export function FollowupDeleteButton({ followupId }: { followupId: string }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const remove = () => {
    if (!window.confirm('この記録を消します。元に戻せません。よろしいですか？')) return
    setError(null)
    startTransition(async () => {
      const res = await deleteFollowup(followupId)
      if (res.ok) router.refresh()
      else setError(res.error)
    })
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={remove}
        disabled={pending}
        className="text-xs text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
      >
        {pending ? '削除中…' : '削除'}
      </button>
      {error && <span className="text-xs text-red-600 dark:text-red-400">{error}</span>}
    </span>
  )
}
