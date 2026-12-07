'use client'

import { useState, useTransition } from 'react'
import { Share, SquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { issueLoginHandoff } from '@/app/login/handoff-actions'
import { formatHandoffCode } from '@/lib/login-handoff-format'

/**
 * iPhone の Safari で見ている人に、ホーム画面の CiDAO へ LINE のパスワードなしで移る手順と、引き継ぎの番号を出す
 * （2026-12-07 事業主：「LINEのパスワードをど忘れしている人が多くて、ホーム画面に移行する手続きがなかなか進まない」）。
 * 番号は 30分・1回限り。ホーム画面の CiDAO のログイン画面「番号でログイン」に入れる。
 * showSteps=false：手順を別に書いてある場所（/install）では、番号の欄だけ出す
 */
export function LoginHandoffPanel({ showSteps = true }: { showSteps?: boolean } = {}) {
  const [issued, setIssued] = useState<{ code: string; until: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function issue() {
    setError(null)
    startTransition(async () => {
      const r = await issueLoginHandoff()
      if (!r.ok) {
        setError(r.message)
        return
      }
      const t = new Date(r.expiresAt)
      setIssued({ code: r.code, until: `${t.getHours()}時${String(t.getMinutes()).padStart(2, '0')}分` })
    })
  }

  return (
    <div className="space-y-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-slate-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-slate-100">
      {showSteps && (
        <>
          <p className="text-xs font-semibold">iPhoneは、ホーム画面のCiDAOから通知を受け取ります（LINEのパスワードは要りません）</p>
          <ol className="space-y-1.5 text-xs leading-relaxed">
            <li>
              1. 画面の下（または上）の共有ボタン
              <Share aria-label="共有ボタン" className="mx-1 inline size-4 align-text-bottom text-sky-700 dark:text-sky-300" />
              を押し、「ホーム画面に追加」
              <SquarePlus aria-label="ホーム画面に追加" className="mx-1 inline size-4 align-text-bottom text-sky-700 dark:text-sky-300" />
              を押します。見つからないときは、出てきた一覧を下へずらします
            </li>
            <li>2. ホーム画面に増えた CiDAO のアイコンを開きます</li>
            <li>3. ログインの画面の「番号でログイン」に、下の番号を入れます</li>
            <li>4. マイページの「通知を受け取る」を押して、「許可」を選びます</li>
          </ol>
        </>
      )}

      {issued ? (
        <div className="space-y-1 rounded-md bg-white p-3 text-center dark:bg-slate-900">
          <p className="text-[11px] text-slate-500">引き継ぎの番号</p>
          <p className="font-mono text-3xl font-bold tracking-widest tabular-nums" aria-live="polite">
            {formatHandoffCode(issued.code)}
          </p>
          <p className="text-[11px] text-slate-500">{issued.until}まで・1回だけ使えます。人に教えないでください</p>
          <button type="button" onClick={issue} disabled={pending} className="text-[11px] text-sky-700 underline disabled:opacity-50 dark:text-sky-300">
            {pending ? '出しています…' : '新しい番号を出す'}
          </button>
        </div>
      ) : (
        <Button type="button" size="sm" onClick={issue} disabled={pending} className="w-full">
          {pending ? '出しています…' : '引き継ぎの番号を出す'}
        </Button>
      )}
      {error && <p className="text-[11px] text-rose-600">{error}</p>}
    </div>
  )
}
