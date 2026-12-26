'use client'

// 年末年始の収集日（2026-12-26 事業主指示「期間を指定してゴミのページに掲載」）。期間中だけ GomiPicker が出す。
// 町名を選んでいれば、その地区の「年内最後」「年始最初」。選んでいなければ、全地区の表だけをたたんで出す。
import { GOMI_AREAS, GOMI_SODAI_TEL, GOMI_YEAR_END_URL, areaOfTown, sodaiWeekday, type YMD } from '@/lib/gomi'
import {
  GOMI_YEAR_END_AREAS,
  GOMI_YEAR_END_AS_OF,
  GOMI_YEAR_END_EXTRA_TOWNS,
  GOMI_YEAR_END_PDF_URL,
  GOMI_YEAR_END_ROWS,
  GOMI_YEAR_END_SODAI,
  yearEndDateLabel,
  ymdKey,
  type YearEndDates,
} from '@/lib/gomi-year-end'

/** 日付のマス。過ぎた日はうすくして「終了」、当日は「きょう」を付ける */
function DateCell({ date, todayKey }: { date: string; todayKey: string }) {
  const past = date < todayKey
  return (
    <td className={`px-1 py-2 text-center tabular-nums ${past ? 'text-slate-500 dark:text-slate-400' : 'font-bold'}`}>
      <span className="whitespace-nowrap">{yearEndDateLabel(date)}</span>
      {past && <span className="block text-[11px]">終了</span>}
      {date === todayKey && <span className="block text-[11px] text-rose-700 dark:text-rose-300">きょう</span>}
    </td>
  )
}

function Row({ label, dates, todayKey }: { label: React.ReactNode; dates: YearEndDates; todayKey: string }) {
  return (
    <tr>
      <th scope="row" className="py-2 pr-1 text-left font-normal leading-snug">{label}</th>
      <DateCell date={dates.last} todayKey={todayKey} />
      <DateCell date={dates.first} todayKey={todayKey} />
    </tr>
  )
}

function Head({ first }: { first: string }) {
  return (
    <thead className="text-xs text-slate-600 dark:text-slate-300">
      <tr>
        <th scope="col" className="py-1 text-left font-semibold">{first}</th>
        <th scope="col" className="w-[6.5rem] py-1 font-semibold">年内最後</th>
        <th scope="col" className="w-[6.5rem] py-1 font-semibold">年始最初</th>
      </tr>
    </thead>
  )
}

export function GomiYearEnd({ town, today }: { town: string; today: YMD }) {
  const todayKey = ymdKey(today)
  const area = town ? areaOfTown(town) : null
  const wd = town ? sodaiWeekday(town) : null
  const sodai = wd === null ? null : (GOMI_YEAR_END_SODAI[wd] ?? null)

  return (
    <section className="rounded-2xl bg-white p-4 text-sm text-slate-800 ring-1 ring-sky-300 dark:bg-slate-900 dark:text-slate-100 dark:ring-sky-800">
      <h2 className="font-semibold">年末年始の収集日{area && `（${town}）`}</h2>
      <p className="mt-1 font-bold text-rose-700 dark:text-rose-300">12月31日（木）〜1月3日（日）は、収集がお休みです。</p>

      {area ? (
        <table className="mt-2 w-full">
          <Head first="種類" />
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {GOMI_YEAR_END_ROWS.map((r) => (
              <Row key={r.key} label={r.label} dates={GOMI_YEAR_END_AREAS[area.id][r.key]} todayKey={todayKey} />
            ))}
            {sodai && <Row label="粗大ごみ（申し込み制）" dates={sodai} todayKey={todayKey} />}
          </tbody>
        </table>
      ) : (
        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">町名を選ぶと、その地区の年内最後と年始最初の収集日が出ます。</p>
      )}

      <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        粗大ごみは、前日までに電話で申し込みます（
        <a href={`tel:${GOMI_SODAI_TEL}`} className="whitespace-nowrap underline">{GOMI_SODAI_TEL}</a>
        ）。電話の受付は、年内は12/30（水）まで、年明けは1/4（月）からです。
      </p>

      {!area && (
        <details className="group mt-1">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between text-sm font-semibold">
            全地区の表を見る
            <span aria-hidden className="text-lg transition group-open:rotate-45">＋</span>
          </summary>
          <div className="space-y-4">
            {GOMI_AREAS.map((a) => (
              <div key={a.id}>
                <p className="rounded-lg bg-slate-100 px-2 py-1.5 text-xs leading-relaxed dark:bg-slate-800">
                  {[...a.towns, ...(GOMI_YEAR_END_EXTRA_TOWNS[a.id] ?? [])].join('・')}
                </p>
                <table className="w-full">
                  <Head first="種類" />
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {GOMI_YEAR_END_ROWS.map((r) => (
                      <Row key={r.key} label={r.label} dates={GOMI_YEAR_END_AREAS[a.id][r.key]} todayKey={todayKey} />
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
            <p className="text-xs text-slate-600 dark:text-slate-300">粗大ごみの日付は、町名を選ぶと出ます。</p>
          </div>
        </details>
      )}

      <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        出典：印西市
        <a href={GOMI_YEAR_END_URL} target="_blank" rel="noopener noreferrer" className="mx-0.5 underline">
          「年末年始のごみ収集のお知らせ」
        </a>
        （{GOMI_YEAR_END_AS_OF}更新）の
        <a href={GOMI_YEAR_END_PDF_URL} target="_blank" rel="noopener noreferrer" className="mx-0.5 underline">
          予定表（PDF）
        </a>
      </p>
    </section>
  )
}
