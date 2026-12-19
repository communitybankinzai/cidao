'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { GOMI_TOWNS_KANA_ORDER, kanaRowLabel, searchTowns } from '@/lib/town-kana'
import { FLOOD_NEAR_RADIUS_KM } from '@/lib/flood-near'
import { BOUHAN_NEAR_RADIUS_KM } from '@/lib/bouhan-notify'
import { saveGomiPrefs } from '../actions'
import { useSaveSection } from './SaveGroup'

/**
 * ごみの日の町名と、前日18時のお知らせ（マイページの通知欄・2026-12-07 事業主決定A）。
 * - お知らせは初期OFF
 * - 2026-12-12 事業主決定A：押した時点の保存をやめ、画面の下の「保存する」（SaveGroup）でまとめて保存する
 * - 町名は本人と管理者だけが見られる。投票の地域別の集計（収集区域ごと・5人未満はまとめる）にも使い、個人は出さない
 * - 通知はベル🔔と、プッシュ許可済みの端末へのプッシュ（許可は上の「プッシュ通知設定」で行う）
 * - 2026-12-07 事業主決定A：枠を「住んでいる町のお知らせ」に広げ、町名は1回だけ入れて、ごみの日と近くの冠水道路を別々に選ぶ
 * - 2026-12-08 事業主決定A：近くの不審者情報（県警「くらしの安全マップ」に加わったら、リンクだけを知らせる）を足した
 * - 2026-12-19 事業主決定B：雨の前のお知らせ（気象庁の降水ナウキャストで、町に30分以内に雨が来る見込みのとき）を足した
 * - 2026-12-10 新井さんの声「町が多くて探しにくい」→事業主「はい」：一覧を50音順（行ごとの見出し付き）にし、
 *   漢字か読み（ひらがな・カタカナ）で探す欄を足した。読みは src/lib/town-kana.ts
 */

/** 50音順の一覧を「あ行」などの見出しごとにまとめたもの */
const TOWN_GROUPS: { label: string; towns: string[] }[] = GOMI_TOWNS_KANA_ORDER.reduce<{ label: string; towns: string[] }[]>(
  (groups, t) => {
    const label = kanaRowLabel(t.kana)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.towns.push(t.town)
    else groups.push({ label, towns: [t.town] })
    return groups
  },
  [],
)
export default function GomiNotifySettings({
  town: initialTown,
  notify: initialNotify,
  flood: initialFlood,
  bouhan: initialBouhan,
  rain: initialRain,
}: {
  town: string
  notify: boolean
  flood: boolean
  bouhan: boolean
  rain: boolean
}) {
  const [town, setTown] = useState(initialTown)
  const [notify, setNotify] = useState(initialNotify)
  const [flood, setFlood] = useState(initialFlood)
  const [bouhan, setBouhan] = useState(initialBouhan)
  const [rain, setRain] = useState(initialRain)
  // 保存済みの値（これと違えば「未保存」）
  const [saved, setSaved] = useState({ town: initialTown, notify: initialNotify, flood: initialFlood, bouhan: initialBouhan, rain: initialRain })
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null)
  const [query, setQuery] = useState('')
  const hits = useMemo(() => searchTowns(query), [query])

  const dirty = town !== saved.town || notify !== saved.notify || flood !== saved.flood || bouhan !== saved.bouhan || rain !== saved.rain
  const { saving: pending } = useSaveSection('gomi', dirty, async () => {
    const r = await saveGomiPrefs({ town, notify, flood, bouhan, rain })
    setStatus(r)
    if (r.ok) setSaved({ town, notify, flood, bouhan, rain })
    return r
  })

  function save(nextTown: string, nextNotify: boolean, nextFlood: boolean = flood, nextBouhan: boolean = bouhan, nextRain: boolean = rain) {
    // 保存中に重ねて押しても無視する（欄を灰色にすると、レ点が入ったか見えなくなるため disabled にしない：2026-12-07 事業主指摘）
    // 2026-12-12 からここでは保存しない。画面の下の「保存する」で保存する
    if (pending) return
    const n = nextTown !== '' && nextNotify
    const f = nextTown !== '' && nextFlood
    const b = nextTown !== '' && nextBouhan
    const w = nextTown !== '' && nextRain
    setTown(nextTown)
    setNotify(n)
    setFlood(f)
    setBouhan(b)
    setRain(w)
    setStatus(null)
  }

  return (
    <section
      id="gomi-notify"
      className="scroll-mt-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2"
    >
      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">🏠 住んでいる町のお知らせ</p>
      <label htmlFor="gomi-town-search" className="block text-xs text-slate-500">
        町名をさがす（漢字でも、ひらがなの読みでも）
      </label>
      <input
        id="gomi-town-search"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="例：たかはな、牧の原、こばやし"
        className="w-full rounded border border-slate-300 px-2 py-1.5 text-base dark:border-slate-600 dark:bg-slate-950"
      />
      {query.trim() !== '' && (
        <div className="flex flex-wrap gap-1.5" aria-live="polite">
          {hits.length === 0 ? (
            <p className="text-xs text-slate-500">見つかりません。下の一覧（50音順）から選んでください。</p>
          ) : (
            hits.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  if (pending) return
                  setQuery('')
                  save(t, notify)
                }}
                className={`min-h-10 rounded-full border px-3 text-sm ${
                  t === town ? 'border-sky-600 bg-sky-50 dark:bg-sky-950' : 'border-slate-300 hover:border-slate-500 dark:border-slate-600'
                }`}
              >
                {t}
              </button>
            ))
          )}
        </div>
      )}
      <label htmlFor="gomi-town" className="block text-xs text-slate-500">
        住んでいる町名（50音順・
        <Link href="/gomi" className="underline">
          ごみの日のページ
        </Link>
        と同じ町名です）
      </label>
      <select
        id="gomi-town"
        value={town}
        disabled={pending}
        onChange={(e) => save(e.target.value, notify)}
        className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-950"
      >
        <option value="">登録しない</option>
        {TOWN_GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.towns.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </optgroup>
        ))}
      </select>

      <label className={`flex items-start gap-2 ${town === '' ? 'opacity-50' : ''}`}>
        <input
          type="checkbox"
          checked={notify}
          disabled={town === ''}
          aria-busy={pending}
          onChange={(e) => save(town, e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-sky-600"
        />
        <span>
          <span className="text-sm text-slate-900 dark:text-slate-100">🗑 前の日の18時に「あしたのごみ」を受け取る</span>
          <span className="block text-[11px] text-slate-500 mt-0.5">
            {town === '' ? '町名を選ぶと受け取れます' : 'ベル🔔とスマホ（プッシュ許可時）にお知らせします。出せるごみが無い日は届きません'}
          </span>
        </span>
      </label>

      <label className={`flex items-start gap-2 ${town === '' ? 'opacity-50' : ''}`}>
        <input
          type="checkbox"
          checked={flood}
          disabled={town === ''}
          aria-busy={pending}
          onChange={(e) => save(town, notify, e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-sky-600"
        />
        <span>
          <span className="text-sm text-slate-900 dark:text-slate-100">🚫 近くで通れない冠水道路が出たら受け取る</span>
          <span className="block text-[11px] text-slate-500 mt-0.5">
            {town === ''
              ? '町名を選ぶと受け取れます'
              : `${town}の中心から約${FLOOD_NEAR_RADIUS_KM}km以内に、市民の記録やSNSの情報で通れない冠水道路が追加されたときだけお知らせします。市全体の冠水を受け取るときは、上の「災害情報の通知」で選べます`}
          </span>
        </span>
      </label>

      <label className={`flex items-start gap-2 ${town === '' ? 'opacity-50' : ''}`}>
        <input
          type="checkbox"
          checked={bouhan}
          disabled={town === ''}
          aria-busy={pending}
          onChange={(e) => save(town, notify, flood, e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-sky-600"
        />
        <span>
          <span className="text-sm text-slate-900 dark:text-slate-100">🛡 近くの不審者の情報を受け取る</span>
          <span className="block text-[11px] text-slate-500 mt-0.5">
            {town === ''
              ? '町名を選ぶと受け取れます'
              : `千葉県警の「くらしの安全マップ」に、${town}の中心から約${BOUHAN_NEAR_RADIUS_KM}km以内の不審者の情報が加わったときにお知らせし、県警の地図へご案内します。地図に載るのは、発生からおよそ1か月後です`}
          </span>
        </span>
      </label>

      <label className={`flex items-start gap-2 ${town === '' ? 'opacity-50' : ''}`}>
        <input
          type="checkbox"
          checked={rain}
          disabled={town === ''}
          aria-busy={pending}
          onChange={(e) => save(town, notify, flood, bouhan, e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-sky-600"
        />
        <span>
          <span className="text-sm text-slate-900 dark:text-slate-100">☔ 雨が降りだす前に受け取る</span>
          <span className="block text-[11px] text-slate-500 mt-0.5">
            {town === ''
              ? '町名を選ぶと受け取れます'
              : `気象庁の雨雲の予報（降水ナウキャスト）で、${town}にいま雨が降っておらず、30分以内に雨が降りだす見込みのときにお知らせします。同じ雨では1回だけ（3時間は重ねません）。夜22時〜朝6時は送りません。予報による目安なので、外れることがあります`}
          </span>
        </span>
      </label>

      {/* チェック欄のすぐ下に、未保存・保存中・保存の結果を出す（離れた所に突然出ると分かりにくい） */}
      <p aria-live="polite" className="min-h-4 pl-7 text-xs">
        {pending ? (
          <span className="text-slate-500">保存中…</span>
        ) : status && !status.ok ? (
          <span className="text-red-600">{status.message}</span>
        ) : dirty ? (
          <span className="font-semibold text-amber-700 dark:text-amber-300">まだ保存していません。画面の下の「保存する」を押してください</span>
        ) : status ? (
          <span className={status.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'}>
            {status.ok ? '✓ ' : ''}
            {status.message}
          </span>
        ) : null}
      </p>

      {/* 2026-12-07 事業主：「マイページで見つけられなかった」。スマホを鳴らす設定（2つ上の欄）へ飛べるようにする */}
      {notify && (
        <p className="pl-7 text-xs">
          <a href="#push" className="text-sky-700 underline dark:text-sky-300">
            スマホでも鳴らす設定へ（iPhoneはLINEのパスワードなしで移れます）↑
          </a>
        </p>
      )}

      {/* 2026-12-10 事業主決定B：停電はCiDAOからは知らせない（東京電力パワーグリッドとの約束で、利用者が表示を選んだときしか取得できない）。東電の公式アプリへ案内する */}
      <div className="flex items-start gap-2">
        <span aria-hidden="true" className="mt-0.5 w-5 shrink-0 text-center">⚡</span>
        <span>
          <span className="text-sm text-slate-900 dark:text-slate-100">停電のお知らせは、東京電力の公式アプリで受け取れます</span>
          <span className="block text-[11px] text-slate-500 mt-0.5">
            CiDAOからは停電をお知らせしません。東京電力の公式アプリ「TEPCO速報」に{town === '' ? 'お住まいの地域' : town}を登録すると、停電をスマホに通知してくれます（地域は8か所まで）。
            <a href="https://www.tepco.co.jp/info/sp_app-j.html" target="_blank" rel="noreferrer" className="ml-1 text-sky-700 underline dark:text-sky-300">
              TEPCO速報（東京電力）↗
            </a>
          </span>
        </span>
      </div>

      <p className="text-[11px] leading-relaxed text-slate-500">
        町名は、あなたと運営の管理者だけが見られます。投票の地域別の集計（市の収集区域ごと・5人未満の区域はまとめて表示）にも使いますが、だれがどう投票したかは出しません。
      </p>
    </section>
  )
}
