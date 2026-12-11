'use client'

import { useMemo, useState } from 'react'
import { GOMI_TOWNS_KANA_ORDER, kanaRowLabel, searchTowns } from '@/lib/town-kana'
import { OUTSIDE_CHOICE } from '@/lib/residence-choice'

/**
 * 住んでいる町（登録・プロフィール編集・2026-12-11 新井さんの意見→事業主決定A）。
 * - 「市民か関係人口か」の2択をやめ、選び欄1つにした。先頭が「市外」、その下に町名（50音順・行ごとの見出し）
 * - 町名は漢字か読み（ひらがな・カタカナ）で探せる（マイページの欄と同じ部品）
 * - 町名を選ぶと「ごみの日の前日18時のお知らせ」のチェックが出る。初めて町名を選ぶ人は入った状態で始まる
 * - 保存はフォームの「保存する」で行う（me/edit/page.tsx の handleSubmit）
 */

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

export default function ResidencyTownField({
  initialChoice,
  initialNotify,
}: {
  /** 町名・OUTSIDE_CHOICE・空（未選択） */
  initialChoice: string
  initialNotify: boolean
}) {
  const [choice, setChoice] = useState(initialChoice)
  const [notify, setNotify] = useState(initialNotify)
  const [query, setQuery] = useState('')
  const hits = useMemo(() => searchTowns(query), [query])
  const isTown = choice !== '' && choice !== OUTSIDE_CHOICE

  return (
    <div className="space-y-2">
      <label htmlFor="residence-town-search" className="block text-xs text-slate-500">
        町名をさがす（漢字でも、ひらがなの読みでも）
      </label>
      <input
        id="residence-town-search"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        // Enter で上のフォームが送られないようにする（探す欄なので）
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault()
        }}
        placeholder="例：たかはな、牧の原、こばやし"
        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-base"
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
                  setQuery('')
                  setChoice(t)
                }}
                className={`min-h-10 rounded-full border px-3 text-sm ${
                  t === choice ? 'border-sky-600 bg-sky-50 dark:bg-sky-950' : 'border-slate-300 hover:border-slate-500 dark:border-slate-600'
                }`}
              >
                {t}
              </button>
            ))
          )}
        </div>
      )}

      <label htmlFor="residence-choice" className="block text-xs text-slate-500">
        住んでいる町（印西市の外にお住まいの方は、いちばん上の「市外」）
      </label>
      <select
        id="residence-choice"
        name="residence_choice"
        required
        value={choice}
        onChange={(e) => setChoice(e.target.value)}
        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
      >
        <option value="" disabled>
          選んでください
        </option>
        <option value={OUTSIDE_CHOICE}>市外（在勤・在学・出身など）</option>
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

      {isTown && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            name="gomi_notify"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-sky-600"
          />
          <span>
            <span className="text-sm text-slate-900 dark:text-slate-100">🗑 ごみの日の前日18時に、{choice}のお知らせを受け取る</span>
            <span className="block text-[11px] text-slate-500 mt-0.5">
              ベル🔔とスマホ（プッシュ許可時）にお知らせします。近くの冠水道路・不審者の情報も、マイページの「住んでいる町のお知らせ」で選べます
            </span>
          </span>
        </label>
      )}

      <p className="text-[11px] leading-relaxed text-slate-500">
        町名は、あなたと運営の管理者だけが見られます（ほかの参加者には出ません）。町名を選んだ方は「印西市民」、市外を選んだ方は「関係人口」として登録します。
      </p>
    </div>
  )
}
