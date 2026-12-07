'use client'

import { useState, useTransition } from 'react'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { redeemLoginHandoff } from '../handoff-actions'
import { normalizeHandoffCode } from '@/lib/login-handoff-format'

/**
 * 「番号でログイン」（ホーム画面の CiDAO 向け・2026-12-07）。
 * Safari のマイページで出した 6けたの番号を入れると、LINE のパスワードなしでログインし、通知の設定へ進む。
 * prominent：ホーム画面から開いたとき（standalone）は、LINE ログインより前に大きく出す
 */
export function HandoffCodeForm({ prominent }: { prominent: boolean }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [open, setOpen] = useState(prominent)
  const ready = normalizeHandoffCode(code) !== null

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const r = await redeemLoginHandoff(code)
      if (!r.ok) {
        setError(r.message)
        return
      }
      // Cookie にログインが入ったので、画面全体を読み込み直して通知の設定へ（ヘッダーなどのログイン表示も入れ替えるため）
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = '/me?handoff=1#push'
    })
  }

  if (!open) {
    return (
      <p className="text-center text-[11px] text-slate-500">
        <button type="button" onClick={() => setOpen(true)} className="text-blue-600 underline">
          ホーム画面のCiDAOに移るための番号をお持ちのかたは、こちら
        </button>
      </p>
    )
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-2 rounded-md border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/40"
    >
      <p className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
        <KeyRound aria-hidden className="size-4" />
        番号でログイン（LINEのパスワードは要りません）
      </p>
      <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
        Safari でCiDAOのマイページを開き、「スマホ・PCへのプッシュ通知」の「引き継ぎの番号を出す」を押すと、6けたの番号が出ます。その番号を入れてください。
      </p>
      <label htmlFor="handoff-code" className="sr-only">
        引き継ぎの番号（6けた）
      </label>
      <input
        id="handoff-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="6けたの番号"
        maxLength={9}
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-center font-mono text-2xl tracking-widest dark:border-slate-600 dark:bg-slate-950"
      />
      <Button type="submit" disabled={!ready || pending} className="h-11 w-full text-base font-bold">
        {pending ? '確かめています…' : 'この番号でログイン'}
      </Button>
      {error && <p className="text-[11px] text-rose-600">{error}</p>}
    </form>
  )
}
