'use client'

// 年末年始に診療している所（2026-12-25・期間限定）。日付と診療科で選ぶ。1/11 を過ぎると、入口・注意書きも含めて自動で消える。
// 「今日」は端末で決める（開いたまま日付が変わっても、開き直せば新しい日になる）。サーバーで描くときは serverToday を使う。
import { useState, useSyncExternalStore } from 'react'
import { HOSPITALS_CITY_URL, HOSPITAL_FILTERS, matchesHospitalFilter } from '@/lib/hospitals'
import {
  YEAR_END_AS_OF,
  YEAR_END_LINKS,
  YEAR_END_SLOT_LABEL,
  jstDayKey,
  onlyPediatrics,
  showsYearEnd,
  yearEndClinicsOn,
  yearEndDaysFrom,
  yearEndOnlineOn,
} from '@/lib/year-end-clinics'

const FIRST_ROWS = 8
const subscribeNever = () => () => {}
const todayNow = () => jstDayKey(new Date())

function useToday(serverToday: string): string {
  return useSyncExternalStore(subscribeNever, todayNow, () => serverToday)
}

const telHref = (tel: string) => `tel:${tel.replace(/[^0-9]/g, '')}`

/** 画面の一番上の入口 */
export function YearEndJump({ serverToday }: { serverToday: string }) {
  if (!showsYearEnd(useToday(serverToday))) return null
  return (
    <a
      href="#hospitals-year-end"
      className="flex min-h-12 items-center justify-between gap-2 rounded-lg border-2 border-sky-600 bg-sky-50 px-4 py-2 text-base font-bold text-sky-900 hover:bg-sky-100 dark:border-sky-500 dark:bg-sky-950 dark:text-sky-100"
    >
      <span>年末年始に診療している所（1/11まで）</span>
      <span aria-hidden>↓</span>
    </a>
  )
}

/** 地図の所の注意。ふだんの曜日の印や時間を見て行くと、休みのことがあるため */
export function YearEndCaution({ serverToday }: { serverToday: string }) {
  if (!showsYearEnd(useToday(serverToday))) return null
  return (
    <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold leading-relaxed text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
      年末年始は、ふだんと診療日が違います。下の地図と一覧の「日曜」「祝日」の印と診療時間は、ふだんのものです。1/11までは、上の
      <a href="#hospitals-year-end" className="mx-1 underline">
        「年末年始に診療している所」
      </a>
      を見てください。
    </p>
  )
}

export function YearEndClinics({ serverToday }: { serverToday: string }) {
  const today = useToday(serverToday)
  const [picked, setPicked] = useState<string | null>(null)
  const [filter, setFilter] = useState('all')
  const [allRows, setAllRows] = useState(false)

  if (!showsYearEnd(today)) return null
  const days = yearEndDaysFrom(today)
  const day = days.find((d) => d.key === picked) ?? days[0]
  const all = yearEndClinicsOn(day.key)
  const list = filter === 'all' ? all : all.filter((c) => matchesHospitalFilter(c.h, filter))
  const rows = allRows ? list : list.slice(0, FIRST_ROWS)
  const online = yearEndOnlineOn(day.key)
  const dayText = `${day.label}（${day.dow}）`

  const chip = (active: boolean) =>
    active
      ? 'border-sky-700 bg-sky-700 text-white'
      : 'border-slate-300 bg-white text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'

  return (
    <section
      id="hospitals-year-end"
      aria-labelledby="hospitals-year-end-title"
      className="scroll-mt-4 space-y-3 rounded-lg border-2 border-sky-300 bg-white p-4 dark:border-sky-800 dark:bg-slate-900"
    >
      <h2 id="hospitals-year-end-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
        年末年始に診療している所（医科）
      </h2>
      <p className="text-sm font-semibold leading-relaxed text-amber-800 dark:text-amber-200">
        診療日は急に変わることがあります。行く前に、必ず電話で確かめてください。
      </p>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">日にち</p>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-6" role="group" aria-label="日にちを選ぶ">
          {days.map((d) => {
            const active = d.key === day.key
            return (
              <button
                data-instant="true"
                key={d.key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setPicked(d.key)
                  setAllRows(false)
                }}
                className={`min-h-11 rounded-lg border px-1 text-sm font-semibold tabular-nums transition ${chip(active)}`}
              >
                <span className={d.red && !active ? 'text-rose-700 dark:text-rose-300' : ''}>
                  {d.label}（{d.dow}）
                </span>
                {d.key === today ? <span className="block text-xs leading-tight">きょう</span> : null}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">診療科</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="年末年始の診療科でしぼる">
          {[{ key: 'all', label: 'すべて' }, ...HOSPITAL_FILTERS.filter((f) => f.key !== 'shika')].map((f) => (
            <button
              data-instant="true"
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => {
                setFilter(f.key)
                setAllRows(false)
              }}
              className={`min-h-10 rounded-full border px-3 text-sm font-medium transition ${chip(filter === f.key)}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* 熱があるとき（2026-12-25 事業主決定A）。発熱外来の指定・公表は県が2024年3月末で終えていて、今の公式の一覧が無い。
          そこで一覧は作らず、内科・小児科を選んで電話で伝える手順だけを案内する */}
      <div className="space-y-2 rounded-lg border border-orange-300 bg-orange-50 p-3 text-sm leading-relaxed text-orange-950 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-100">
        <h3 className="text-base font-bold">熱があるとき</h3>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            日にちを選んで、どちらかを押す
            <span className="mt-1 flex flex-wrap gap-2">
              {[
                { key: 'naika', label: '大人：内科' },
                { key: 'shonika', label: '子ども：小児科' },
              ].map((f) => (
                <button
                  data-instant="true"
                  key={f.key}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => {
                    setFilter(f.key)
                    setAllRows(false)
                  }}
                  className={`min-h-11 rounded-full border px-4 text-sm font-semibold transition ${chip(filter === f.key)}`}
                >
                  {f.label}
                </button>
              ))}
            </span>
          </li>
          <li>
            行く前に電話で<b>「熱がある」</b>と伝え、診てもらえるか、何時にどこから入るかを聞く（熱のある人の時間や入口を分けている所があります）
          </li>
          <li>
            診てもらえる所が無いとき、迷うときは、電話で相談する
            <span className="flex flex-wrap gap-x-4">
              <a href="tel:%237119" className="inline-flex min-h-11 items-center font-bold underline">
                大人 #7119
              </a>
              <a href="tel:%238000" className="inline-flex min-h-11 items-center font-bold underline">
                子ども #8000
              </a>
              <a href="#hospitals-emergency" className="inline-flex min-h-11 items-center underline">
                受付時間とほかの電話
              </a>
            </span>
          </li>
        </ol>
      </div>

      <p className="text-base font-bold text-slate-900 dark:text-slate-100" aria-live="polite">
        {dayText}に診療：{list.length}件
      </p>
      {list.length > 0 && onlyPediatrics(all) ? (
        <p className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-semibold leading-relaxed text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100">
          この日に市の一覧に載っているのは、小児科だけです。大人の方は、
          <a href="#hospitals-emergency" className="mx-1 underline">
            電話の案内
          </a>
          で、診てもらえる所を聞いてください。
        </p>
      ) : null}
      {list.length === 0 ? (
        <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
          この日にこの診療科で診療している所は、市の一覧にはありません。急な病気のときは、
          <a href="#hospitals-emergency" className="mx-1 text-blue-600 underline dark:text-blue-400">
            電話の案内
          </a>
          を使ってください。
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {rows.map((c) => (
            <li key={c.h.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-base font-semibold text-slate-900 dark:text-slate-100">{c.h.name}</p>
                <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  <span className="mr-2 inline-block rounded bg-emerald-100 px-1.5 text-sm font-bold text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100">
                    {YEAR_END_SLOT_LABEL[c.slot]}
                  </span>
                  {c.h.dept.join('、')}
                </p>
                {c.note ? <p className="mt-0.5 text-sm font-semibold text-amber-800 dark:text-amber-200">{c.note}</p> : null}
                {YEAR_END_LINKS[c.h.id] ? (
                  <a href={YEAR_END_LINKS[c.h.id]} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm text-blue-600 underline dark:text-blue-400">
                    年末年始の診療時間（公式サイト）
                  </a>
                ) : null}
              </div>
              {c.tel ? (
                <a href={telHref(c.tel)} className="inline-flex min-h-11 items-center rounded-lg bg-sky-700 px-3 text-sm font-bold tabular-nums text-white hover:bg-sky-800">
                  📞 {c.tel}
                </a>
              ) : c.h.url ? (
                <a href={c.h.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm text-blue-600 underline dark:text-blue-400">
                  公式サイトで確認
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {list.length > rows.length ? (
        <button
          data-instant="true"
          type="button"
          onClick={() => setAllRows(true)}
          className="min-h-11 w-full rounded-lg border border-sky-600 bg-white text-sm font-bold text-sky-800 hover:bg-sky-50 dark:bg-slate-900 dark:text-sky-200"
        >
          残り{list.length - rows.length}件も見る
        </button>
      ) : null}
      {online && (filter === 'all' || matchesHospitalFilter(online, filter)) ? (
        <p className="rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-700 dark:bg-slate-800 dark:text-slate-200">
          オンライン診療：{online.name}（{online.dept.join('、')}）は、12/29〜1/2にオンライン診療をしています。受けられる時間は電話で確かめてください。
          <a href={telHref(online.tel)} className="ml-1 inline-flex min-h-11 items-center font-bold text-blue-600 underline dark:text-blue-400">
            📞 {online.tel}
          </a>
        </p>
      ) : null}

      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        出典：印西市
        <a href={HOSPITALS_CITY_URL} target="_blank" rel="noopener noreferrer" className="mx-1 text-blue-600 underline dark:text-blue-400">
          「印西市内の医療機関」の年末年始の診療予定
        </a>
        （{YEAR_END_AS_OF}現在）。市のホームページでの公開に了解した医療機関の、一般外来の予定です。午前・午後の受付時間は、市の一覧にはありません。歯科と、病院の救急外来は入っていません。
      </p>
    </section>
  )
}

