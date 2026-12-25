'use client'

// 病院マップ（2026-11-23）。印西市の医療機関（医科・歯科）を地図と一覧で出す。
// 地図は食レポの候補画面（NewShopPanel）と同じ Leaflet（CDN）＋国土地理院の標準地図。サーバーの処理は使わない（データは src/lib/hospitals.ts）。
// 同じ建物に入っている医療機関は、1つのピンにまとめて出す（重なって押せなくなるため）。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  HOSPITALS,
  HOSPITALS_AS_OF,
  HOSPITAL_DAY_FILTERS,
  HOSPITAL_FILTERS,
  HOSPITAL_OPEN_MARKS,
  autoHospitalDay,
  hospitalHoursFor,
  matchesHospitalDay,
  matchesHospitalDept,
  matchesHospitalFilter,
  sortHospitalsForDay,
  type Hospital,
  type HospitalDayKey,
} from '@/lib/hospitals'
import { HOSPITAL_HOURS_AS_OF, HOSPITAL_HOURS_DAYS } from '@/lib/hospital-hours'
import {
  YEAR_END_AS_OF,
  YEAR_END_LINKS,
  YEAR_END_SLOT_LABEL,
  inYearEndTable,
  jstDayKey,
  showsYearEnd,
  yearEndClinicsOn,
  yearEndDaysFrom,
  type YearEndClinic,
} from '@/lib/year-end-clinics'
import { FeverGuide, YearEndDayNotes } from './YearEndClinics'

// 土曜午後・日曜・祝日の印を言葉にする（市の一覧の ●＝診療、▲＝要確認）
function openLabels(h: Hospital): { text: string; sure: boolean }[] {
  const m = HOSPITAL_OPEN_MARKS[h.id]
  if (!m) return []
  const out: { text: string; sure: boolean }[] = []
  for (const [k, label] of [['satPm', '土曜午後'], ['sun', '日曜'], ['hol', '祝日']] as const) {
    const v = m[k]
    if (v) out.push({ text: v === 'o' ? `${label}も診療` : `${label}は要確認`, sure: v === 'o' })
  }
  return out
}

const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'
const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'
const LEAFLET_IMAGES = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/images/'
const TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png'
const CENTER: [number, number] = [35.8, 140.15]

type HMarker = { addTo(m: HMap): HMarker; bindPopup(html: string, o?: object): HMarker; openPopup(): unknown; remove(): void }
type HMap = { setView(c: [number, number], z: number): unknown; invalidateSize(): unknown; remove(): void; fitBounds(b: [number, number][], o?: object): unknown }
type HLeaflet = {
  map(el: HTMLElement, o?: object): HMap
  tileLayer(url: string, o?: object): { addTo(m: HMap): unknown }
  marker(c: [number, number], o?: object): HMarker
  Icon: { Default: { mergeOptions(o: object): void } }
}

let leafletPromise: Promise<HLeaflet> | null = null
function loadLeaflet(): Promise<HLeaflet> {
  const w = window as unknown as { L?: HLeaflet }
  if (w.L) return Promise.resolve(w.L)
  if (leafletPromise) return leafletPromise
  leafletPromise = new Promise<HLeaflet>((resolve, reject) => {
    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const l = document.createElement('link')
      l.rel = 'stylesheet'
      l.href = LEAFLET_CSS
      document.head.appendChild(l)
    }
    const s = document.createElement('script')
    s.src = LEAFLET_JS
    s.onload = () => (w.L ? resolve(w.L) : reject(new Error('地図を読めません')))
    s.onerror = () => reject(new Error('地図を読めません'))
    document.head.appendChild(s)
  })
  leafletPromise.catch(() => {
    leafletPromise = null
  })
  return leafletPromise
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
}

function telHref(tel: string): string {
  return `tel:${tel.replace(/[^0-9]/g, '')}`
}

function placeKey(h: Hospital): string {
  return `${h.lat.toFixed(5)},${h.lon.toFixed(5)}`
}

// ピンを押したときの吹き出し（同じ場所の医療機関を全部並べる）
function popupHtml(list: Hospital[], yearEnd: Map<string, YearEndClinic> | null, usual: boolean): string {
  const rows = list.map((h) => {
    const ye = yearEnd?.get(h.id)
    const telNo = ye?.tel || h.tel
    const tel = telNo
      ? `<a href="${telHref(telNo)}" style="display:inline-block;margin-top:4px;padding:6px 10px;border-radius:8px;background:#0369a1;color:#fff;font-weight:700;text-decoration:none">📞 ${esc(telNo)}</a>`
      : ''
    const site = h.url ? `<a href="${esc(h.url)}" target="_blank" rel="noopener noreferrer" style="margin-left:8px">公式サイト</a>` : ''
    const ol = openLabels(h)
    // 年末年始の日にちを選んでいるときは、その日の午前・午後と備考だけを出す（ふだんの曜日の印と混ぜない）
    const open = ye
      ? `<div style="font-size:13px;font-weight:700;color:#065f46;margin-top:2px">${esc(YEAR_END_SLOT_LABEL[ye.slot])}に診療${ye.note ? `（${esc(ye.note)}）` : ''}</div>`
      : ol.length ? `<div style="font-size:11px;color:#0f766e;margin-top:2px">${usual ? 'ふだん：' : ''}${esc(ol.map((x) => x.text).join('・'))}（行く前に電話で確認）</div>` : ''
    return `<div style="padding:6px 0;border-top:1px solid #e2e8f0"><div style="font-weight:700;font-size:14px">${esc(h.name)}</div><div style="font-size:12px;color:#475569">${esc(h.dept.join('、'))}</div>${open}<div>${tel}${site}</div></div>`
  })
  const head = list[0]
  const approx = list.some((h) => h.approx) ? '<div style="font-size:11px;color:#b45309">※ピンの位置はおおよそです</div>' : ''
  return `<div style="min-width:200px;max-width:260px;max-height:260px;overflow:auto"><div style="font-size:12px;color:#475569">${esc(head.addr)}${head.bld ? `（${esc(head.bld.replace(/ ?[0-9]F$/, ''))}）` : ''}</div>${approx}${rows.join('')}</div>`
}

// 「きょう選んでおく曜日」は開いたときに1回決めるだけなので、変化の知らせは要らない
const subscribeNever = () => () => {}
const autoDayNow = (): HospitalDayKey | 'all' => autoHospitalDay(new Date())
const todayNow = () => jstDayKey(new Date())
const autoDayOnServer = (): HospitalDayKey | 'all' => 'all'
const AUTO_DAY_WORD: Record<HospitalDayKey, string> = { sun: '日曜', hol: '祝日', satPm: '土曜の午後' }

// 診療時間（2026-12-07 事業主決定A）。国のデータの時点と「行く前に確かめて」を必ず添える。
// 診療科で時間割が違う所は、組ごとに出す（多い所は3組まで。探している診療科の組を先に）
function HoursBlock({ h, word, usual }: { h: Hospital; word: string; usual: boolean }) {
  const groups = hospitalHoursFor(h, word)
  if (groups.length === 0) {
    return <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">診療時間は国のデータにありません。電話か公式サイトで確かめてください。</p>
  }
  const shownGroups = groups.slice(0, 3)
  return (
    <details className="mt-1 rounded-md bg-slate-50 px-2 py-1 dark:bg-slate-800/60">
      <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-200">🕘 {usual ? 'ふだんの' : ''}診療時間（{HOSPITAL_HOURS_AS_OF}時点）</summary>
      <div className="mt-1 space-y-2">
        {shownGroups.map((g) => (
          <div key={g.d.join('・')}>
            {groups.length > 1 ? <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">{g.d.join('・')}</p> : null}
            <table className="text-xs text-slate-700 dark:text-slate-200">
              <tbody>
                {HOSPITAL_HOURS_DAYS.map((d, i) => (
                  <tr key={d}>
                    <th scope="row" className="w-6 pr-2 text-left font-medium text-slate-500 dark:text-slate-400">
                      {d}
                    </th>
                    <td className="py-0.5">{g.t[i] || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {groups.length > shownGroups.length ? (
          <p className="text-xs text-slate-600 dark:text-slate-300">ほかの診療科（{groups.length - shownGroups.length}通りの時間割）は、公式サイトか電話で確かめてください。</p>
        ) : null}
        <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          国の「医療情報ネット」（{HOSPITAL_HOURS_AS_OF}時点）の時間です。「—」は休みか、データがない日です。時間や休みは変わることがあるので、行く前に必ず電話か公式サイトで確かめてください。
        </p>
      </div>
    </details>
  )
}

/** 一覧の中の、選んだ日の午前・午後と備考 */
function YearEndLine({ c }: { c?: YearEndClinic }) {
  if (!c) return null
  return (
    <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
      <span className="mr-2 inline-block rounded bg-emerald-100 px-1.5 font-bold text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100">{YEAR_END_SLOT_LABEL[c.slot]}</span>
      {c.note ? <span className="font-semibold text-amber-800 dark:text-amber-200">{c.note}</span> : null}
      {YEAR_END_LINKS[c.h.id] ? (
        <a href={YEAR_END_LINKS[c.h.id]} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-blue-600 underline dark:text-blue-400">
          年末年始の診療時間（公式サイト）
        </a>
      ) : null}
    </p>
  )
}

const chip = (active: boolean) =>
  `min-h-11 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-sm font-medium transition sm:min-h-10 ${
    active
      ? 'border-sky-700 bg-sky-700 text-white'
      : 'border-slate-300 bg-white text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
  }`

// 絞り込みの1行。スマホでは横に動かして選ぶ（折り返すと地図が下へ押し出されるため・2026-12-25 事業主の指摘「マップになかなかたどり着かない」）。
// 画面の端まで伸ばして、右のボタンが途中で切れて見えるようにし、続きがあると分かるようにする。広い画面では折り返す
function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
      {children}
    </div>
  )
}

export function HospitalMap({ serverToday }: { serverToday: string }) {
  const [filter, setFilter] = useState<string>('all')
  // 診療科を言葉で探す（2026-12-07 事業主決定A）。ボタンとは片方だけ使う（入力したらボタンは「すべて」、ボタンを押したら入力は空に）
  const [word, setWord] = useState('')
  const [wordOpen, setWordOpen] = useState(false)
  const [mapError, setMapError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const mapEl = useRef<HTMLDivElement>(null)
  const ref = useRef<{ L: HLeaflet; map: HMap; markers: Map<string, HMarker> } | null>(null)

  // 曜日の絞り込み（2026-11-23・A案）。診療科と掛け合わせる。曜日を選んだときは、診療（●）を上、要確認（▲）を下に並べる
  // 開いた日が日曜・祝日・土曜の正午以降なら、その曜日を選んだ状態で始める（autoHospitalDay）。
  // 利用者が選び直したら（pickedDay）、そちらを優先する。サーバーで描くときは「すべて」にし、今日が何曜日かは端末で決める（サーバーと端末で日付がずれたときに、表示が食い違わないように）
  const autoDay = useSyncExternalStore(subscribeNever, autoDayNow, autoDayOnServer)
  const [pickedDay, setDay] = useState<HospitalDayKey | 'all' | null>(null)
  const day = pickedDay ?? autoDay

  // 年末年始（2027/1/11 まで）は、曜日の代わりに日にちで選ぶ。表のある日に開いたら、その日を選んだ状態で始める
  const today = useSyncExternalStore(subscribeNever, todayNow, () => serverToday)
  const yearEnd = showsYearEnd(today)
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const wanted = pickedDate ?? (inYearEndTable(today) ? today : 'all')
  const dateKey = yearEnd && wanted !== 'all' && wanted >= today ? wanted : null
  const dates = yearEnd ? yearEndDaysFrom(today) : []
  const date = dates.find((d) => d.key === dateKey) ?? null
  const yearEndMap = useMemo(() => (dateKey ? new Map(yearEndClinicsOn(dateKey).map((c) => [c.h.id, c])) : null), [dateKey])

  const shown = useMemo(() => {
    const base = yearEndMap ? [...yearEndMap.values()].map((c) => c.h) : HOSPITALS
    const byDept = base.filter((h) => (filter === 'all' || matchesHospitalFilter(h, filter)) && matchesHospitalDept(h, word))
    if (yearEnd || day === 'all') return byDept
    return sortHospitalsForDay(byDept.filter((h) => matchesHospitalDay(h, day)), day)
  }, [filter, day, word, yearEnd, yearEndMap])

  // 地図を作る（一度だけ）
  useEffect(() => {
    let cancelled = false
    let ro: ResizeObserver | null = null
    loadLeaflet()
      .then((L) => {
        if (cancelled || !mapEl.current) return
        L.Icon.Default.mergeOptions({ imagePath: LEAFLET_IMAGES })
        const map = L.map(mapEl.current, { scrollWheelZoom: false })
        map.setView(CENTER, 12)
        L.tileLayer(TILE_URL, {
          maxZoom: 18,
          attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">地理院タイル</a>',
        }).addTo(map)
        ref.current = { L, map, markers: new Map() }
        ro = new ResizeObserver(() => map.invalidateSize())
        ro.observe(mapEl.current)
        setReady(true)
      })
      .catch(() => {
        if (!cancelled) setMapError('地図を読み込めませんでした。下の一覧は使えます。')
      })
    return () => {
      cancelled = true
      ro?.disconnect()
      ref.current?.map.remove()
      ref.current = null
    }
  }, [])

  // 絞り込みに合わせてピンを置き直す
  useEffect(() => {
    const r = ref.current
    if (!ready || !r) return
    r.markers.forEach((m) => m.remove())
    r.markers.clear()
    const groups = new Map<string, Hospital[]>()
    for (const h of shown) {
      const k = placeKey(h)
      groups.set(k, [...(groups.get(k) ?? []), h])
    }
    const pts: [number, number][] = []
    groups.forEach((list, k) => {
      const c: [number, number] = [list[0].lat, list[0].lon]
      pts.push(c)
      const title = list.length > 1 ? `${list[0].name} ほか${list.length - 1}件` : list[0].name
      r.markers.set(k, r.L.marker(c, { title, alt: title }).addTo(r.map).bindPopup(popupHtml(list, yearEndMap, yearEnd), { maxWidth: 280 }))
    })
    if (pts.length > 1) r.map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 })
    else if (pts.length === 1) r.map.setView(pts[0], 15)
  }, [shown, ready, yearEndMap, yearEnd])

  const telOf = (h: Hospital) => yearEndMap?.get(h.id)?.tel || h.tel

  function showOnMap(h: Hospital) {
    const r = ref.current
    if (!r) return
    r.map.setView([h.lat, h.lon], 16)
    r.markers.get(placeKey(h))?.openPopup()
    mapEl.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const pickFilter = (key: string) => {
    setFilter(key)
    setWord('')
    setWordOpen(false)
  }

  // 絞り込みのボタンには data-instant="true" を付ける（ButtonFeedback が押したボタンを6秒間「処理中」にして、続けて選べなくなるのを防ぐ）
  return (
    <div className="space-y-3">
      {yearEnd ? <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">年末年始は、日にちを選ぶと開いている所だけ出ます。</p> : null}
      {yearEnd ? (
        <ChipRow label="年末年始の日にちでしぼる">
          <button data-instant="true" type="button" className={chip(!date)} aria-pressed={!date} onClick={() => setPickedDate('all')}>
            全部の日
          </button>
          {dates.map((d) => {
            const active = d.key === dateKey
            return (
              <button data-instant="true" key={d.key} type="button" className={chip(active)} aria-pressed={active} onClick={() => setPickedDate(d.key)}>
                <span className={`tabular-nums ${d.red && !active ? 'text-rose-700 dark:text-rose-300' : ''}`}>
                  {d.key === today ? 'きょう ' : ''}
                  {d.label}（{d.dow}）
                </span>
              </button>
            )
          })}
        </ChipRow>
      ) : (
        <ChipRow label="曜日でしぼる">
          <button data-instant="true" type="button" className={chip(day === 'all')} aria-pressed={day === 'all'} onClick={() => setDay('all')}>
            全部の曜日
          </button>
          {HOSPITAL_DAY_FILTERS.map((d) => (
            <button data-instant="true" key={d.key} type="button" className={chip(day === d.key)} aria-pressed={day === d.key} onClick={() => setDay(d.key)}>
              {d.label}
            </button>
          ))}
        </ChipRow>
      )}

      <ChipRow label="診療科でしぼる">
        <button data-instant="true" type="button" className={chip(filter === 'all' && !word)} aria-pressed={filter === 'all' && !word} onClick={() => pickFilter('all')}>
          全部の科
        </button>
        {HOSPITAL_FILTERS.map((f) => (
          <button data-instant="true" key={f.key} type="button" className={chip(filter === f.key)} aria-pressed={filter === f.key} onClick={() => pickFilter(f.key)}>
            {f.label}
          </button>
        ))}
        <button data-instant="true" type="button" className={chip(Boolean(word))} aria-expanded={wordOpen} onClick={() => setWordOpen((v) => !v)}>
          ほかの科を名前で
        </button>
      </ChipRow>
      {wordOpen || word ? (
        <label className="block">
          <span className="sr-only">診療科の名前で探す</span>
          <input
            type="search"
            value={word}
            onChange={(e) => {
              setWord(e.target.value)
              setWordOpen(true)
              if (filter !== 'all') setFilter('all')
            }}
            placeholder="例：形成外科・美容皮膚科・アレルギー科"
            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base dark:border-slate-700 dark:bg-slate-900"
          />
        </label>
      ) : null}

      <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
        <div ref={mapEl} className="h-[340px] w-full sm:h-[420px] bg-slate-100 dark:bg-slate-900" aria-label="医療機関の地図" />
      </div>
      {mapError ? <p className="text-sm text-amber-700 dark:text-amber-300">{mapError}</p> : null}
      <div className="space-y-1">
        <p className="text-base font-bold text-slate-900 dark:text-slate-100" aria-live="polite">
          {date ? `${date.label}（${date.dow}）に診療：` : ''}
          {shown.length}件
        </p>
        <p className="text-sm font-semibold leading-relaxed text-amber-800 dark:text-amber-200">行く前に、必ず電話で確かめてください。</p>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {date
            ? `市の年末年始の診療予定（医科・${YEAR_END_AS_OF}現在）で、一般外来のある所です。歯科と、病院の救急外来は入っていません。`
            : yearEnd
              ? '「日曜」「祝日」の印と診療時間は、ふだんのものです。1/11までは、地図の上の日にちを選んで見てください。'
              : day !== 'all'
                ? `市の一覧（${HOSPITALS_AS_OF}現在）で印のある所です。「診療」の所を上に、「要確認」の所を下に並べています。`
                : ''}
          {!yearEnd && day !== 'all' && pickedDay === null ? `きょうは${AUTO_DAY_WORD[day]}なので、先に選んであります。` : ''}
        </p>
      </div>
      {date ? <YearEndDayNotes dateKey={date.key} filter={filter} empty={shown.length === 0} /> : null}
      {yearEnd ? <FeverGuide filter={filter} onPick={pickFilter} hasDate={Boolean(date)} /> : null}
      {shown.length === 0 && !date ? (
        <p className="rounded-lg border border-slate-200 bg-white p-3 text-sm leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          この組み合わせに当てはまる医療機関は、市の一覧にはありません。曜日か診療科を「すべて」に戻すか、診療科の名前を短くして（例：「形成」）探すか、上の電話の案内をお使いください。
        </p>
      ) : null}
      <ul className="space-y-2">
        {shown.map((h) => (
          <li key={h.id} className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {h.name}
              {h.kind === '病院' ? <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-xs font-medium text-rose-700 dark:bg-rose-900 dark:text-rose-200">病院</span> : null}
              {h.kind === '歯科' ? <span className="ml-2 rounded bg-teal-100 px-1.5 py-0.5 text-xs font-medium text-teal-700 dark:bg-teal-900 dark:text-teal-200">歯科</span> : null}
            </p>
            <p className="mt-0.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{h.dept.join('、')}</p>
            <YearEndLine c={yearEndMap?.get(h.id)} />
            {!yearEndMap && openLabels(h).length ? (
              <p className="mt-1 flex flex-wrap gap-1">
                {yearEnd ? <span className="text-xs leading-5 text-slate-600 dark:text-slate-300">ふだん：</span> : null}
                {openLabels(h).map((x) => (
                  <span
                    key={x.text}
                    className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                      x.sure ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100' : 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100'
                    }`}
                  >
                    {x.text}
                  </span>
                ))}
              </p>
            ) : null}
            <HoursBlock h={h} word={word} usual={yearEnd} />
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {h.addr}
              {h.bld ? `（${h.bld}）` : ''}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {telOf(h) ? (
                <a href={telHref(telOf(h))} className="inline-flex min-h-10 items-center rounded-lg bg-sky-700 px-3 text-sm font-bold text-white hover:bg-sky-800">
                  📞 {telOf(h)}
                </a>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">電話番号は公式サイトでご確認ください</span>
              )}
              <button
                type="button"
                onClick={() => showOnMap(h)}
                className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                地図で見る
              </button>
              {h.url ? (
                <a href={h.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center px-1 text-sm text-blue-600 hover:underline">
                  公式サイト
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
