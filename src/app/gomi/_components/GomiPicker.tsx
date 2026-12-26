'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, TriangleAlert } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { GomiHomeTown, type GomiAccount } from './GomiHomeTown'
import { GomiYearEnd } from './GomiYearEnd'
import { CBI_NAVY } from '@/components/CbiBand'
import {
  GOMI_APP_URL,
  GOMI_KINDS,
  GOMI_SODAI_TEL,
  GOMI_SODAI_URL,
  GOMI_SOURCE_AS_OF,
  GOMI_SOURCE_URL,
  GOMI_TOWNS,
  GOMI_YEAR_END_URL,
  WEEKDAY_JA,
  areaOfTown,
  gomiOn,
  isGomiTown,
  isYearEndBreak,
  isYearEndNoticeSeason,
  jstDate,
  ruleText,
  sodaiWeekday,
  weekdayOf,
  type YMD,
} from '@/lib/gomi'
import { isGomiYearEndPeriod } from '@/lib/gomi-year-end'

const STORE_KEY = 'cidao-gomi-town'

function asOfJa(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${y}年${m}月${d}日`
}

function dayLabel(day: YMD): string {
  return `${day.m}月${day.d}日（${WEEKDAY_JA[weekdayOf(day)]}）`
}

/**
 * 町名を選んで、きょう・あしたのごみと収集曜日を出す。
 * - 選んだ町名はこの端末（localStorage）に覚える
 * - 日付は日本時間。画面を開いたときに決める（サーバーで描くと日付がずれるので、描いた後に入れる）
 */
export function GomiPicker() {
  const [town, setTown] = useState<string>('')
  const [query, setQuery] = useState('')
  const [days, setDays] = useState<{ today: YMD; tomorrow: YMD } | null>(null)
  const [account, setAccount] = useState<GomiAccount | null>(null)

  useEffect(() => {
    const saved = window.localStorage.getItem(STORE_KEY)
    // 端末に覚えた町名と日付は、描いた後にしか分からない（サーバーとずれないように effect で入れる）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isGomiTown(saved)) setTown(saved)
    setDays({ today: jstDate(0), tomorrow: jstDate(1) })

    // ログインしていれば、マイページと同じ「わが家の町名」を読む（Cookie のセッションで Supabase を直接読む。Vercel は通らない）。
    // 登録した町名があれば、それを最初に出す（マイページとごみの日のページのどちらで変えても同じ値）
    let disposed = false
    void (async () => {
      const sb = createClient()
      const { data: { session } } = await sb.auth.getSession()
      if (disposed) return
      if (!session) return setAccount({ loggedIn: false })
      const { data } = await sb.from('member_residence').select('town, gomi_notify').eq('member_id', session.user.id).maybeSingle()
      if (disposed) return
      const home = isGomiTown(data?.town) ? data.town : ''
      setAccount({ loggedIn: true, town: home, notify: data?.gomi_notify === true })
      if (home) setTown(home)
    })()
    return () => {
      disposed = true
    }
  }, [])

  function choose(t: string) {
    setTown(t)
    setQuery('')
    if (t) window.localStorage.setItem(STORE_KEY, t)
    else window.localStorage.removeItem(STORE_KEY)
  }

  const hits = useMemo(() => {
    const q = query.trim()
    return q ? GOMI_TOWNS.filter((t) => t.town.includes(q)).slice(0, 12) : []
  }, [query])

  const area = town ? areaOfTown(town) : null
  const sodai = town ? sodaiWeekday(town) : null

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
        <label htmlFor="gomi-search" className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          町名をさがす
        </label>
        <input
          id="gomi-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="例：牧の原、小倉台、木下"
          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-base dark:border-slate-600 dark:bg-slate-950"
        />
        {query.trim() !== '' && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {hits.length === 0 ? (
              <p className="text-xs text-slate-500">見つかりません。下の一覧から選んでください。</p>
            ) : (
              hits.map((h) => (
                <button
                  key={h.town}
                  type="button"
                  onClick={() => choose(h.town)}
                  className="min-h-10 rounded-full border border-slate-300 px-3 text-sm hover:border-slate-500 dark:border-slate-600"
                >
                  {h.town}
                </button>
              ))
            )}
          </div>
        )}
        <label htmlFor="gomi-select" className="mt-3 block text-xs text-slate-500 dark:text-slate-400">
          一覧から選ぶ
        </label>
        <select
          id="gomi-select"
          value={town}
          onChange={(e) => choose(e.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-base dark:border-slate-600 dark:bg-slate-950"
        >
          <option value="">町名を選んでください</option>
          {GOMI_TOWNS.map((t) => (
            <option key={t.town} value={t.town}>
              {t.town}
            </option>
          ))}
        </select>
      </section>

      {days && !area && isGomiYearEndPeriod(days.today) && <GomiYearEnd town="" today={days.today} />}

      <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          地区によっては、住所の町名と違う曜日になっている集積所があります。ふだん出している曜日と違うときは、
          <a href={GOMI_SOURCE_URL} target="_blank" rel="noopener noreferrer" className="underline">
            市のページ
          </a>
          か、町内会・自治会の案内で確かめてください。
        </span>
      </p>

      {area && days && (
        <>
          {/* 日付の表（GomiYearEnd）を差し替えていない年だけ、市の予定表への案内を出す */}
          {isYearEndNoticeSeason(days.today) && !isGomiYearEndPeriod(days.today) && (
            <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs leading-relaxed text-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
              年末年始（12月31日〜1月3日）は収集がお休みです。年末の最後・年始の最初の収集日は、
              <a href={GOMI_YEAR_END_URL} target="_blank" rel="noopener noreferrer" className="underline">
                市の年末年始の予定表
              </a>
              で確かめてください。
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {([
              ['きょう', days.today],
              ['あした', days.tomorrow],
            ] as const).map(([name, day]) => {
              const kinds = gomiOn(area, day)
              return (
                <section key={name} className="rounded-2xl p-4 text-white shadow-sm" style={{ background: CBI_NAVY }}>
                  <p className="text-xs opacity-80">
                    {name}・{dayLabel(day)}
                  </p>
                  {kinds.length === 0 ? (
                    <p className="mt-2 text-lg font-bold">{isYearEndBreak(day) ? '年末年始のお休み' : '出せるごみはありません'}</p>
                  ) : (
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {kinds.map((k) => {
                        const g = GOMI_KINDS.find((x) => x.key === k)!
                        return (
                          <li key={k} className="rounded-full bg-white px-3 py-1 text-base font-bold" style={{ color: g.color }}>
                            {g.label}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {name === 'きょう' && kinds.length > 0 && <p className="mt-2 text-[11px] opacity-80">朝8時30分までに出します</p>}
                </section>
              )
            })}
          </div>

          {isGomiYearEndPeriod(days.today) && <GomiYearEnd town={town} today={days.today} />}

          <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{town}の収集曜日</h2>
            <dl className="mt-2 divide-y divide-slate-100 text-sm dark:divide-slate-800">
              {GOMI_KINDS.map((g) => (
                <div key={g.key} className="flex items-center justify-between gap-3 py-2">
                  <dt className="flex items-center gap-2">
                    <span aria-hidden className="size-2.5 rounded-full" style={{ background: g.color }} />
                    {g.label}
                  </dt>
                  <dd className="font-semibold tabular-nums">{ruleText(area, g.key)}</dd>
                </div>
              ))}
              <div className="flex items-start justify-between gap-3 py-2">
                <dt>粗大ごみ（申し込み制）</dt>
                <dd className="text-right">
                  <span className="font-semibold">{sodai === null ? '申し込みのときに案内されます' : `${WEEKDAY_JA[sodai]}曜`}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    前日までに{' '}
                    <a href={`tel:${GOMI_SODAI_TEL}`} className="underline">
                      {GOMI_SODAI_TEL}
                    </a>
                    （平日8:30〜17:00）
                  </span>
                </dd>
              </div>
            </dl>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">祝日もふだんどおり収集します。「第2・第4」は、その月の2回目・4回目のその曜日です。</p>
          </section>

          <GomiHomeTown
            town={town}
            account={account}
            onSaved={(next) => {
              setAccount({ loggedIn: true, town: next.town, notify: next.notify })
              if (next.town) window.localStorage.setItem(STORE_KEY, next.town)
            }}
          />
        </>
      )}

      <ul className="space-y-1 text-xs">
        {[
          { label: 'ごみの分け方・出し方（市のページ）', href: GOMI_SOURCE_URL },
          { label: '粗大ごみの出し方（市のページ）', href: GOMI_SODAI_URL },
          { label: '収集日を知らせる市のアプリ', href: GOMI_APP_URL },
        ].map((l) => (
          <li key={l.href}>
            <a href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-slate-600 underline dark:text-slate-300">
              {l.label}
              <ArrowUpRight aria-hidden className="size-3" />
            </a>
          </li>
        ))}
      </ul>
      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        印西市「資源物とごみの分け方・出し方」（{asOfJa(GOMI_SOURCE_AS_OF)}更新）の収集曜日を写しています。市の決まりが変わったときは、市のページが正しい内容です。
      </p>
    </div>
  )
}
