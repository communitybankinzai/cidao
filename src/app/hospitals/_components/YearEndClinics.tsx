'use client'

// 年末年始（2027/1/11 まで）だけ、病院マップの地図の下に出す案内。日にちを選ぶ所は地図の絞り込みの中にある（HospitalMap）。
// 2026-12-25：はじめは別の欄（日にち・診療科・一覧）にしていたが、地図が5画面分も下になり
// 「マップになかなかたどり着かない」と事業主の指摘があったので、地図の絞り込みにまとめた。
import { HOSPITALS_CITY_URL, matchesHospitalFilter } from '@/lib/hospitals'
import { onlyPediatrics, yearEndClinicsOn, yearEndOnlineOn } from '@/lib/year-end-clinics'
import { EMERGENCY_DETAILS_ID } from './emergency-id'

const telHref = (tel: string) => `tel:${tel.replace(/[^0-9]/g, '')}`

/** たたんである電話の案内を開いて、そこへ動かす */
function EmergencyLink({ children, className = 'mx-1 underline' }: { children: React.ReactNode; className?: string }) {
  return (
    <a
      href={`#${EMERGENCY_DETAILS_ID}`}
      className={className}
      onClick={() => {
        const el = document.getElementById(EMERGENCY_DETAILS_ID)
        if (el instanceof HTMLDetailsElement) el.open = true
      }}
    >
      {children}
    </a>
  )
}

/** 選んだ日の注意（小児科だけの日・当てはまる所が無い日・オンライン診療） */
export function YearEndDayNotes({ dateKey, filter, empty }: { dateKey: string; filter: string; empty: boolean }) {
  const all = yearEndClinicsOn(dateKey)
  const online = yearEndOnlineOn(dateKey)
  return (
    <div className="space-y-2">
      {empty ? (
        <p className="rounded-lg border border-slate-200 bg-white p-3 text-sm leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
          {filter === 'shika'
            ? '市の年末年始の表に、歯科は入っていません。かかりつけの歯科に電話で聞いてください。'
            : 'この日にこの診療科で診療している所は、市の一覧にはありません。'}
          急な病気のときは、
          <EmergencyLink>電話の案内</EmergencyLink>
          を使ってください。
        </p>
      ) : onlyPediatrics(all) ? (
        <p className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-semibold leading-relaxed text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100">
          この日に市の一覧に載っているのは、小児科だけです。大人の方は、
          <EmergencyLink>電話の案内</EmergencyLink>
          で、診てもらえる所を聞いてください。
        </p>
      ) : null}
      {online && (filter === 'all' || matchesHospitalFilter(online, filter)) ? (
        <p className="rounded-lg bg-slate-100 p-3 text-sm leading-relaxed text-slate-700 dark:bg-slate-800 dark:text-slate-200">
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
        。市のホームページでの公開に了解した医療機関が載っています。午前・午後の受付時間は、市の一覧にはありません。
      </p>
    </div>
  )
}

/**
 * 熱があるとき（2026-12-25 事業主決定A）。発熱外来の指定・公表は県が2024年3月末で終えていて、今の公式の一覧が無い。
 * そこで一覧は作らず、内科・小児科を選んで電話で伝える手順だけを案内する。地図を遠ざけないよう、たたんで地図の下に置く
 */
export function FeverGuide({ filter, onPick, hasDate }: { filter: string; onPick: (key: string) => void; hasDate: boolean }) {
  const btn = (active: boolean) =>
    `min-h-11 rounded-full border px-4 text-sm font-semibold transition ${
      active
        ? 'border-sky-700 bg-sky-700 text-white'
        : 'border-slate-300 bg-white text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
    }`
  return (
    <details className="group rounded-lg border border-orange-300 bg-orange-50 px-3 text-sm leading-relaxed text-orange-950 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-100">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between text-base font-bold">
        熱があるとき
        <span aria-hidden className="text-lg transition group-open:rotate-45">＋</span>
      </summary>
      <ol className="list-decimal space-y-2 pb-3 pl-5">
        <li>
          {hasDate ? 'どちらかを押す' : '地図の上で日にちを選んで、どちらかを押す'}
          <span className="mt-1 flex flex-wrap gap-2">
            {[
              { key: 'naika', label: '大人：内科' },
              { key: 'shonika', label: '子ども：小児科' },
            ].map((f) => (
              <button data-instant="true" key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => onPick(f.key)} className={btn(filter === f.key)}>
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
            <EmergencyLink className="inline-flex min-h-11 items-center underline">受付時間とほかの電話</EmergencyLink>
          </span>
        </li>
      </ol>
    </details>
  )
}
