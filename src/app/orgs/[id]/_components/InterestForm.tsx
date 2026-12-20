'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { expressInterest } from '../../actions'
import { interestPrompt } from '@/lib/org-interest'

export function InterestForm({
  orgId,
  orgName,
  lastAppliedAt,
  isLoggedIn,
  hasOrgEmail,
  recruitmentStatus,
  representativeId,
}: {
  orgId: string
  orgName: string
  lastAppliedAt: string | null
  isLoggedIn: boolean
  hasOrgEmail: boolean
  recruitmentStatus: string | null
  representativeId: string | null
}) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [contactOk, setContactOk] = useState(true)
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<{ ok: boolean; emailSent: boolean; emailError: string | null; hasOrgEmail: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // 出すか・見出しは src/lib/org-interest.ts で決める（2026-12-20 事業主決定A「届け先で分ける」）：
  // 「募集していない」「紹介・招待のみ」と、代表者が本登録していない団体（届け先がない）では出さない。
  // 「募集しています」は「募集中」を選んだ団体だけ。未設定なら「この団体の活動に関心がある方へ」
  const prompt = interestPrompt(recruitmentStatus, representativeId)
  if (!prompt) return null

  if (!isLoggedIn) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 text-sm space-y-2">
        <p className="text-slate-700 dark:text-slate-300">
          <span className="font-semibold">{prompt.title}</span>
        </p>
        <p className="text-xs text-slate-500">
          {prompt.loggedOutNote}
        </p>
        <a
          href={`/login?next=/orgs/${orgId}`}
          className="inline-block text-sm bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded font-medium"
        >
          ログインして登録メンバーになる
        </a>
      </div>
    )
  }

  // 直近の送信結果（このセッションでの送信）
  if (result) {
    return (
      <div className="bg-emerald-50 dark:bg-emerald-950 border-l-4 border-emerald-500 p-4 rounded text-sm space-y-2">
        <p className="font-semibold text-emerald-900 dark:text-emerald-100">
          ✓ 「活動に参加したい」を送信しました
        </p>
        {result.emailSent && (
          <p className="text-xs text-emerald-700 dark:text-emerald-300">
            {orgName} の連絡先メールに通知が送信されました。返事は団体から直接届きます。
          </p>
        )}
        {!result.emailSent && hasOrgEmail && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            記録は保存されました。ただし通知メールは送信できませんでした（{result.emailError ?? 'unknown'}）。
          </p>
        )}
        {!result.hasOrgEmail && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            記録は保存されましたが、この団体には連絡先メールが登録されていないため、直接の通知は届いていません。
          </p>
        )}
        <button
          type="button"
          onClick={() => { setResult(null); setMessage(''); setOpen(true) }}
          className="text-xs text-emerald-700 dark:text-emerald-300 underline hover:no-underline"
        >
          もう一度送信する
        </button>
      </div>
    )
  }

  // 過去に応募したことがある（別セッション・前回送信）
  if (lastAppliedAt && !open) {
    const dateStr = new Date(lastAppliedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })
    return (
      <div className="bg-emerald-50 dark:bg-emerald-950 border-l-4 border-emerald-500 p-4 rounded text-sm space-y-2">
        <p className="font-semibold text-emerald-900 dark:text-emerald-100">
          ✓ {orgName} には {dateStr} に応募済み
        </p>
        <p className="text-xs text-emerald-700 dark:text-emerald-300">
          団体からの返事が届いていない場合や、追加で伝えたいことがある場合は再度メッセージを送れます。
        </p>
        <Button onClick={() => setOpen(true)} size="sm" variant="outline">
          もう一度送信する
        </Button>
      </div>
    )
  }

  if (!open) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 rounded-lg p-4 text-sm space-y-2">
        <p className="font-semibold text-slate-900 dark:text-slate-100">
          🤝 {prompt.title}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {hasOrgEmail
            ? '応募ボタンを押すと、団体の連絡先にあなたのメッセージが届きます。'
            : 'この団体には連絡先メールが登録されていません。意思表示は記録されますが、団体への直接通知は届きません。'}
        </p>
        <Button onClick={() => setOpen(true)} size="sm" className="bg-emerald-600 hover:bg-emerald-700">
          この団体で活動したい
        </Button>
      </div>
    )
  }

  return (
    <div className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 rounded-lg p-4 space-y-3">
      <p className="font-semibold text-slate-900 dark:text-slate-100">
        🤝 {orgName} に「活動に参加したい」と伝える
      </p>
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        rows={4}
        maxLength={400}
        placeholder={`例: ${orgName} の活動に興味があります。動画編集やイベント運営の経験があるので、運営側でも参加側でも関わりたいです。まずは見学からでも可能でしょうか。`}
        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
      />
      <p className="text-[10px] text-slate-400 text-right">
        {message.trim().length} / 400 字
      </p>
      <label className="flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          checked={contactOk}
          onChange={(e) => setContactOk(e.target.checked)}
          className="mt-0.5"
        />
        <span className="text-slate-600 dark:text-slate-400">
          私のメールアドレスを団体に開示することを承諾します（チェックを外すと記録のみ・団体への通知は行われません）。
        </span>
      </label>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => { setOpen(false); setError(null) }} disabled={pending}>
          キャンセル
        </Button>
        <Button
          size="sm"
          className="bg-emerald-600 hover:bg-emerald-700"
          disabled={pending || message.trim().length < 1}
          onClick={() => {
            setError(null)
            startTransition(async () => {
              try {
                const r = await expressInterest(orgId, message, contactOk)
                setResult(r)
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e))
              }
            })
          }}
        >
          {pending ? '送信中…' : '送信する'}
        </Button>
      </div>
    </div>
  )
}
