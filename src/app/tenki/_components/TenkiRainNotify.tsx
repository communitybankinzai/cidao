'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { Bell } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { saveRainNotify } from '@/app/me/actions'
import { isGomiTown } from '@/lib/gomi'

type RainAccount = { loggedIn: false } | { loggedIn: true; town: string; rain: boolean }

/**
 * 天気のページの「☔ 雨の前のお知らせ」欄（2026-12-21 事業主指示「通知は天気の機能欄内でON,OFFかわかるようにしてほしい」・決定A「その場で切替」）。
 * - いまオンかオフかを大きく出し、スイッチでその場で切り替える
 * - 保存先はマイページと同じ member_residence.rain_notify（saveRainNotify）。どちらで変えても、もう一方に出る
 * - ログインしていない人・町名を選んでいない人には、受け取れるようになる入口だけ出す
 * - 送る仕組みは src/app/api/cron/rain-notify（町に30分以内に雨が来る見込みのとき・3時間は重ねない・夜22時〜朝6時は送らない）
 */
export function TenkiRainNotify() {
  const [account, setAccount] = useState<RainAccount | null>(null)
  const [pending, startTransition] = useTransition()
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null)

  useEffect(() => {
    // ごみの日のページと同じく、Cookie のセッションで Supabase を直接読む（本人の行だけ読める）
    let disposed = false
    void (async () => {
      const sb = createClient()
      const { data: { session } } = await sb.auth.getSession()
      if (disposed) return
      if (!session) return setAccount({ loggedIn: false })
      const { data } = await sb.from('member_residence').select('town, rain_notify').eq('member_id', session.user.id).maybeSingle()
      if (disposed) return
      setAccount({ loggedIn: true, town: isGomiTown(data?.town) ? data.town : '', rain: data?.rain_notify === true })
    })()
    return () => {
      disposed = true
    }
  }, [])

  if (account === null) return null

  const box = 'space-y-2 rounded-3xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700'
  const title = (
    <p className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-50">
      <Bell aria-hidden className="size-4" />
      ☔ 雨の前のお知らせ
    </p>
  )

  if (!account.loggedIn) {
    return (
      <section aria-label="雨の前のお知らせ" className={box}>
        {title}
        <Link href="/login?next=/tenki" className="block text-sm text-sky-700 underline dark:text-sky-300">
          ログインすると、住んでいる町に雨が降りだす前のお知らせを受け取れます
        </Link>
      </section>
    )
  }

  if (account.town === '') {
    return (
      <section aria-label="雨の前のお知らせ" className={box}>
        <div className="flex items-center justify-between gap-2">
          {title}
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-400">オフ</span>
        </div>
        <Link href="/me#gomi-notify" className="block text-sm text-sky-700 underline dark:text-sky-300">
          マイページで住んでいる町名を選ぶと受け取れます
        </Link>
      </section>
    )
  }

  const on = account.rain
  const town = account.town

  function toggle() {
    const next = !on
    startTransition(async () => {
      const r = await saveRainNotify(next)
      setStatus(r)
      if (r.ok) setAccount({ loggedIn: true, town, rain: r.rain === true })
    })
  }

  return (
    <section aria-label="雨の前のお知らせ" className={box}>
      <div className="flex items-center justify-between gap-3">
        {title}
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`雨の前のお知らせ（いまは${on ? 'オン' : 'オフ'}）`}
          disabled={pending}
          aria-busy={pending}
          onClick={toggle}
          className="flex min-h-11 shrink-0 items-center gap-2 disabled:opacity-50"
        >
          <span className={`text-sm font-bold ${on ? 'text-[#17324F] dark:text-sky-300' : 'text-slate-500 dark:text-slate-400'}`}>{on ? 'オン' : 'オフ'}</span>
          <span aria-hidden className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${on ? 'bg-[#17324F]' : 'bg-slate-300 dark:bg-slate-600'}`}>
            <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
          </span>
        </button>
      </div>
      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        {on
          ? `${town}に、30分以内に雨が降りだしそうなときにお知らせします。`
          : `オンにすると、${town}に30分以内に雨が降りだしそうなときにお知らせします。`}
      </p>
      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        気象庁の雨雲の予報（降水ナウキャスト）による目安です。すでに降っているときは届きません。同じ雨では1回だけ（3時間は重ねません）。夜22時〜朝6時は送りません。
        町名は
        <Link href="/me#gomi-notify" className="underline">
          マイページ
        </Link>
        で変えられます。
      </p>
      {on && (
        <p className="text-xs">
          <Link href="/me#push" className="text-sky-700 underline dark:text-sky-300">
            スマホでも鳴らす設定へ
          </Link>
        </p>
      )}
      <p aria-live="polite" className={`min-h-4 text-[11px] ${status?.ok === false ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-300'}`}>
        {pending ? '保存しています…' : status?.message ?? ''}
      </p>
    </section>
  )
}
