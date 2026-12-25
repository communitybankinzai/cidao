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
import { inYearEndTable, jstDayKey } from '@/lib/year-end-clinics'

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
function popupHtml(list: Hospital[]): string {
  const rows = list.map((h) => {
    const tel = h.tel
      ? `<a href="${telHref(h.tel)}" style="display:inline-block;margin-top:4px;padding:6px 10px;border-radius:8px;background:#0369a1;color:#fff;font-weight:700;text-decoration:none">📞 ${esc(h.tel)}</a>`
      : ''
    const site = h.url ? `<a href="${esc(h.url)}" target="_blank" rel="noopener noreferrer" style="margin-left:8px">公式サイト</a>` : ''
    const ol = openLabels(h)
    const open = ol.length ? `<div style="font-size:11px;color:#0f766e;margin-top:2px">${esc(ol.map((x) => x.text).join('・'))}（行く前に電話で確認）</div>` : ''
    return `<div style="padding:6px 0;border-top:1px solid #e2e8f0"><div style="font-weight:700;font-size:14px">${esc(h.name)}</div><div style="font-size:12px;color:#475569">${esc(h.dept.join('、'))}</div>${open}<div>${tel}${site}</div></div>`
  })
  const head = list[0]
  const approx = list.some((h) => h.approx) ? '<div style="font-size:11px;color:#b45309">※ピンの位置はおおよそです</div>' : ''
  return `<div style="min-width:200px;max-width:260px;max-height:260px;overflow:auto"><div style="font-size:12px;color:#475569">${esc(head.addr)}${head.bld ? `（${esc(head.bld.replace(/ ?[0-9]F$/, ''))}）` : ''}</div>${approx}${rows.join('')}</div>`
}

// 「きょう選んでおく曜日」は開いたときに1回決めるだけなので、変化の知らせは要らない
const subscribeNever = () => () => {}
// 年末年始の表がある間は自動で選ばない（1/1 は祝日だが、ふだん祝日に開いている所も休みのことが多いため・2026-12-25）
const autoDayNow = (): HospitalDayKey | 'all' => {
  const now = new Date()
  return inYearEndTable(jstDayKey(now)) ? 'all' : autoHospitalDay(now)
}
const autoDayOnServer = (): HospitalDayKey | 'all' => 'all'
const AUTO_DAY_WORD: Record<HospitalDayKey, string> = { sun: '日曜', hol: '祝日', satPm: '土曜の午後' }

// 診療時間（2026-12-07 事業主決定A）。国のデータの時点と「行く前に確かめて」を必ず添える。
// 診療科で時間割が違う所は、組ごとに出す（多い所は3組まで。探している診療科の組を先に）
function HoursBlock({ h, word }: { h: Hospital; word: string }) {
  const groups = hospitalHoursFor(h, word)
  if (groups.length === 0) {
    return <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">診療時間は国のデータにありません。電話か公式サイトで確かめてください。</p>
  }
  const shownGroups = groups.slice(0, 3)
  return (
    <details className="mt-1 rounded-md bg-slate-50 px-2 py-1 dark:bg-slate-800/60">
      <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-200">🕘 診療時間（{HOSPITAL_HOURS_AS_OF}時点）</summary>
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

export function HospitalMap() {
  const [filter, setFilter] = useState<string>('all')
  // 診療科を言葉で探す（2026-12-07 事業主決定A）。ボタンとは片方だけ使う（入力したらボタンは「すべて」、ボタンを押したら入力は空に）
  const [word, setWord] = useState('')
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

  const shown = useMemo(() => {
    const byDept = HOSPITALS.filter((h) => (filter === 'all' || matchesHospitalFilter(h, filter)) && matchesHospitalDept(h, word))
    if (day === 'all') return byDept
    return sortHospitalsForDay(byDept.filter((h) => matchesHospitalDay(h, day)), day)
  }, [filter, day, word])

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
      r.markers.set(k, r.L.marker(c, { title, alt: title }).addTo(r.map).bindPopup(popupHtml(list), { maxWidth: 280 }))
    })
    if (pts.length > 1) r.map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 })
    else if (pts.length === 1) r.map.setView(pts[0], 15)
  }, [shown, ready])

  function showOnMap(h: Hospital) {
    const r = ref.current
    if (!r) return
    r.map.setView([h.lat, h.lon], 16)
    r.markers.get(placeKey(h))?.openPopup()
    mapEl.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  // 絞り込みのボタンには data-instant="true" を付ける（ButtonFeedback が押したボタンを6秒間「処理中」にして、続けて選べなくなるのを防ぐ）
  const btn = (active: boolean) =>
    `min-h-10 rounded-full border px-3 text-sm font-medium transition ${
      active
        ? 'border-sky-600 bg-sky-600 text-white'
        : 'border-slate-300 bg-white text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
    }`

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">診療科</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="診療科でしぼる">
          <button
            data-instant="true"
            type="button"
            className={btn(filter === 'all' && !word)}
            aria-pressed={filter === 'all' && !word}
            onClick={() => {
              setFilter('all')
              setWord('')
            }}
          >
            すべて
          </button>
          {HOSPITAL_FILTERS.map((f) => (
            <button
              data-instant="true"
              key={f.key}
              type="button"
              className={btn(filter === f.key)}
              aria-pressed={filter === f.key}
              onClick={() => {
                setFilter(f.key)
                setWord('')
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        <label className="block">
          <span className="sr-only">診療科の名前で探す</span>
          <input
            type="search"
            value={word}
            onChange={(e) => {
              setWord(e.target.value)
              if (filter !== 'all') setFilter('all')
            }}
            placeholder="ボタンに無い科は名前で（例：形成外科・美容皮膚科・アレルギー科）"
            className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        </label>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">曜日（診療科と組み合わせて選べます）</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="曜日でしぼる">
          <button data-instant="true" type="button" className={btn(day === 'all')} aria-pressed={day === 'all'} onClick={() => setDay('all')}>
            すべて
          </button>
          {HOSPITAL_DAY_FILTERS.map((d) => (
            <button data-instant="true" key={d.key} type="button" className={btn(day === d.key)} aria-pressed={day === d.key} onClick={() => setDay(d.key)}>
              {d.label}
            </button>
          ))}
        </div>
        {day !== 'all' && pickedDay === null ? (
          <p className="text-xs font-semibold leading-relaxed text-sky-800 dark:text-sky-200">
            きょうは{AUTO_DAY_WORD[day]}なので、「{HOSPITAL_DAY_FILTERS.find((d) => d.key === day)?.label}」を選んであります。全部を見るときは「すべて」を押してください。
          </p>
        ) : null}
        {day !== 'all' ? (
          <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-200">
            市の一覧（{HOSPITALS_AS_OF}現在）で印のある所です。「診療」の所を上に、「要確認」の所を下に並べています。診療日は変わることがあるので、行く前に電話で確かめてください。
          </p>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
        <div ref={mapEl} className="h-[420px] w-full bg-slate-100 dark:bg-slate-900" aria-label="医療機関の地図" />
      </div>
      {mapError ? <p className="text-sm text-amber-700 dark:text-amber-300">{mapError}</p> : null}
      <p className="text-xs text-slate-500 dark:text-slate-400">
        ピンを押すと、名前・診療科・電話が出ます。同じ建物の医療機関は1つのピンにまとめています。地図は指2本（パソコンは＋−のボタン）で大きくできます。
      </p>

      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200" aria-live="polite">
        {shown.length}件
      </p>
      {shown.length === 0 ? (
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
            {openLabels(h).length ? (
              <p className="mt-1 flex flex-wrap gap-1">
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
            <HoursBlock h={h} word={word} />
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {h.addr}
              {h.bld ? `（${h.bld}）` : ''}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {h.tel ? (
                <a href={telHref(h.tel)} className="inline-flex min-h-10 items-center rounded-lg bg-sky-700 px-3 text-sm font-bold text-white hover:bg-sky-800">
                  📞 {h.tel}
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
