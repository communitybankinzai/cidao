'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Bell, Check } from 'lucide-react'
import { saveGomiPrefs } from '@/app/me/actions'

export type GomiAccount = { loggedIn: false } | { loggedIn: true; town: string; notify: boolean }

/**
 * ごみの日のページで、いま見ている町名を「わが家の町名」として登録し、前日18時のお知らせを入れる欄（2026-12-07 事業主指示
 * 「マイページだけでなくごみの日のページからでも入力し、連携できるように」）。
 * - 保存先はマイページと同じ member_residence（saveGomiPrefs）。どちらで変えても、もう一方に出る
 * - 町名を選んで見るだけでは登録しない（親せきの地区を調べたときに、自分の登録が書き換わらないように）。
 *   「わが家として登録」を押したときだけ保存する
 * - ログインしていない人には、ログインの入口だけ出す
 */
export function GomiHomeTown({
  town,
  account,
  onSaved,
}: {
  town: string
  account: GomiAccount | null
  onSaved: (next: { town: string; notify: boolean }) => void
}) {
  const [pending, startTransition] = useTransition()
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null)

  if (account === null) return null

  if (!account.loggedIn) {
    return (
      <Link
        href="/login?next=/gomi"
        className="flex min-h-12 items-center gap-2 rounded-2xl border border-dashed border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:border-slate-500 dark:border-slate-700 dark:text-slate-200"
      >
        <Bell aria-hidden className="size-4" />
        ログインすると、前の日の18時に「あしたのごみ」を受け取れます
      </Link>
    )
  }

  function save(nextTown: string, notify: boolean) {
    startTransition(async () => {
      const r = await saveGomiPrefs({ town: nextTown, notify })
      setStatus(r)
      if (r.ok) onSaved({ town: nextTown, notify: nextTown !== '' && notify })
    })
  }

  const isHome = account.town !== '' && account.town === town

  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
        <Bell aria-hidden className="size-4" />
        前の日の18時のお知らせ
      </p>

      {isHome ? (
        <>
          <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
            <Check aria-hidden className="size-3.5" />
            {town}を、わが家の町名として登録しています
          </p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={account.notify} disabled={pending} onChange={(e) => save(town, e.target.checked)} className="mt-1" />
            <span className="text-sm text-slate-900 dark:text-slate-100">
              前の日の18時に「あしたのごみ」を受け取る
              <span className="block text-[11px] text-slate-500">ベル🔔とスマホ（プッシュ許可時）にお知らせします。出せるごみが無い日は届きません</span>
            </span>
          </label>
          {/* 2026-12-07 事業主：スマホを鳴らす設定がマイページで見つけられなかった。iPhone は番号でホーム画面の CiDAO へ移れる */}
          {account.notify && (
            <p className="pl-6 text-xs">
              <Link href="/me#push" className="text-sky-700 underline dark:text-sky-300">
                スマホでも鳴らす設定へ（iPhoneはLINEのパスワードなしで移れます）
              </Link>
            </p>
          )}
        </>
      ) : (
        <>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            いま登録している町名：<span className="font-semibold text-slate-700 dark:text-slate-200">{account.town || 'なし'}</span>
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() => save(town, account.town === '' ? true : account.notify)}
            className="min-h-11 w-full rounded-xl px-3 text-sm font-semibold text-white disabled:opacity-50"
            style={{ background: '#17324F' }}
          >
            {account.town === '' ? `${town}をわが家として登録し、お知らせを受け取る` : `わが家の町名を${town}に変える`}
          </button>
        </>
      )}

      <p className="text-[11px] leading-relaxed text-slate-500">
        町名は、あなたと運営の管理者だけが見られます。投票の地域別の集計（市の収集区域ごと・5人未満の区域はまとめて表示）にも使いますが、だれがどう投票したかは出しません。
        <Link href="/me#gomi-notify" className="underline">
          マイページ
        </Link>
        でも変えられます。
      </p>

      {status && <p className={`text-[11px] ${status.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'}`}>{status.message}</p>}
    </section>
  )
}
