'use client'

// 印西バスマップ（2026-11-27 試作）。
// バスの印の位置は、時刻表（各バス停の時刻）とバス停の位置（あれば路線の形）から計算した「予測」。実際の位置ではない。
// データは public/bus/network.json（scripts/bus/build_bus_data.py が GTFS から作る）。サーバーの処理は使わない。
// 地図は病院マップ（HospitalMap）と同じ Leaflet（CDN）＋国土地理院の標準地図。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Bus3D, type Bus3DBus, type Bus3DLine } from './Bus3D'
import { ACCESS_MAX_M, MAX_TRANSFERS, WALK_MAX_M, buildAccess, buildNeighbors, searchJourneyOptions, type Journey } from './journey'

const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'
const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'
const TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png'
const CENTER: [number, number] = [35.79, 140.2]
const PALETTE = ['#e11d48', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#4d7c0f', '#b45309', '#4338ca', '#0f766e', '#a21caf']
const FAV_KEY = 'cidao.bus.favStops'

type LatLon = [number, number]
type LLayer = { addTo(m: LMap): LLayer; remove(): void; on(ev: string, fn: () => void): LLayer; setLatLng(c: LatLon): LLayer; bindPopup(html: string, o?: object): LLayer; setPopupContent(html: string): LLayer; setStyle(o: object): LLayer; bringToFront(): LLayer }
type LMap = { setView(c: LatLon, z: number, o?: object): unknown; invalidateSize(): unknown; remove(): void; fitBounds(b: LatLon[], o?: object): unknown; panTo(c: LatLon): unknown; on(ev: string, fn: (e: LClick) => void): unknown; off(ev: string, fn: (e: LClick) => void): unknown; latLngToContainerPoint(c: LatLon): { x: number; y: number } }
type LClick = { containerPoint: { x: number; y: number } }
const TAP_PX = 24 // 白い丸（直径10px）は指で当てにくいので、この距離までの近くを押しても選べるようにする
type LLeaflet = {
  map(el: HTMLElement, o?: object): LMap
  tileLayer(url: string, o?: object): LLayer
  polyline(pts: LatLon[], o?: object): LLayer
  circleMarker(c: LatLon, o?: object): LLayer
  rectangle(b: [LatLon, LatLon], o?: object): LLayer
  marker(c: LatLon, o?: object): LLayer
  divIcon(o: object): object
}

const AGENCY_PREFIX = 'agency:'
type Route = { id: string; name: string; color: string; agency: string; agencyUrl: string; agencyTel: string; feed: string; noTimes?: boolean } // noTimes＝線とバス停だけ（時刻表を入れていない路線）
type Stop = { id: string; name: string; lat: number; lon: number; approx?: string } // approx＝位置が目安（町名の代表点など）のときの説明
type StopTime = [string, number, number, number?] // バス停ID, 着く秒, 出る秒, 起点からの距離m
type Trip = { id: string; route: string; service: string; headsign: string; shape: string; st: StopTime[] }
type Service = { days: number[]; start: string; end: string; add: string[]; remove: string[] }
type Source = { key: string; publisher: string; start: string; end: string; version: string; noTimes?: boolean }
const KEISEI_TIMETABLE_URL = 'https://www.keiseibus.co.jp/route-bus/' // 京成バスの時刻表検索の入口（公式）
type Network = { builtAt: string; sources: Source[]; routes: Route[]; stops: Stop[]; shapes: Record<string, number[][]>; trips: Trip[]; services: Record<string, Service> }

let leafletPromise: Promise<LLeaflet> | null = null
function loadLeaflet(): Promise<LLeaflet> {
  const w = window as unknown as { L?: LLeaflet }
  if (w.L) return Promise.resolve(w.L)
  if (leafletPromise) return leafletPromise
  leafletPromise = new Promise<LLeaflet>((resolve, reject) => {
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

// いまの日本の日付と時刻。?t=HH:MM と ?d=YYYYMMDD を付けると、その日時で表示する（確認用）
type Clock = { ymd: string; dow: number; sec: number; fixed: boolean }
function readClock(): Clock {
  const q = new URLSearchParams(window.location.search)
  const jst = new Date(Date.now() + 9 * 3600 * 1000)
  let ymd = `${jst.getUTCFullYear()}${String(jst.getUTCMonth() + 1).padStart(2, '0')}${String(jst.getUTCDate()).padStart(2, '0')}`
  let sec = jst.getUTCHours() * 3600 + jst.getUTCMinutes() * 60 + jst.getUTCSeconds()
  let fixed = false
  const d = q.get('d')
  if (d && /^\d{8}$/.test(d)) {
    ymd = d
    fixed = true
  }
  const t = q.get('t')
  if (t && /^\d{1,2}:\d{2}$/.test(t)) {
    const [h, m] = t.split(':').map(Number)
    sec = h * 3600 + m * 60 + (jst.getUTCSeconds() % 60)
    fixed = true
  }
  const dt = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))))
  const dow = (dt.getUTCDay() + 6) % 7 // 月曜=0
  return { ymd, dow, sec, fixed }
}

function serviceRuns(sv: Service | undefined, ymd: string, dow: number): boolean {
  if (!sv) return false
  if (sv.add.includes(ymd)) return true
  if (sv.remove.includes(ymd)) return false
  if (sv.start && ymd < sv.start) return false
  if (sv.end && ymd > sv.end) return false
  return sv.days[dow] === 1
}

// 市などの公式の発表のうち、バスの運行にかかわるもの（防災MAPと同じ情報源：/api/disaster/timeline）
type Notice = { id: string; at: string; label: string; title: string; body: string; url: string }
type NoticeState = { status: 'loading' | 'ok' | 'error'; items: Notice[]; checkedAt: string | null }
const NOTICE_HOURS = 48 // これより古い発表は出さない
const NOTICE_WORDS = /運休|運転見合わせ|運行見合わせ|運転を見合わせ|迂回|うかい|遅延|遅れ|運行中止|折り返し|通行止め/

function pickNotices(data: unknown, nowMs: number): { items: Notice[]; checkedAt: string | null } {
  const d = data as { items?: Record<string, unknown>[]; sources?: Record<string, unknown>[] }
  const out: Notice[] = []
  for (const it of d.items ?? []) {
    const label = String(it.sourceLabel ?? '')
    const title = String(it.title ?? '')
    const body = String(it.body ?? '')
    const at = String(it.occurredAt ?? '')
    if (String(it.changeType ?? '') === 'cancel') continue
    if (!at || nowMs - Date.parse(at) > NOTICE_HOURS * 3600 * 1000) continue
    const transit = String(it.sourceKind ?? '') === 'city-page-watch' && label.includes('公共交通')
    // ほかの公式の発表は、バスに触れていて、運休・迂回などの語があるものだけ
    const busWord = String(it.trust ?? '') === 'official' && /バス/.test(title + body) && NOTICE_WORDS.test(title + body)
    if (transit || busWord) out.push({ id: String(it.id ?? at + title), at, label, title, body, url: String(it.url ?? '') })
  }
  const src = (d.sources ?? []).find((x) => String(x.label ?? '').includes('公共交通'))
  const okSrc = src && String(src.lastStatus ?? '') === 'success' ? String(src.lastFetchedAt ?? '') : null
  return { items: out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3), checkedAt: okSrc || null }
}

function jstStamp(iso: string): string {
  const t = new Date(Date.parse(iso) + 9 * 3600 * 1000)
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, '0')}`
}

// 移動が不便なエリアの分析（public/bus/analysis.json・scripts/bus/build_bus_analysis.py が作る）
type AreaCat = 'ok' | 'other' | 'few' | 'far' | 'none'
type AreaCell = { lat: number; lon: number; pop: number; p65: number; p75: number; solo: number; d: number; stop: string; n: number; ds: number; sm?: number; do?: number; ostop?: string; oop?: string; cat: AreaCat }
type AreaSum = { cells: number; pop: number; p65: number; p75: number; solo: number }
type Analysis = {
  builtAt: string
  cell: { dlat: number; dlon: number }
  rule: { stopNearM: number; stopFarM: number; stationM: number; fewBuses: number }
  summary: Record<AreaCat, AreaSum>
  total: { cells: number; pop: number; p65: number; p75: number }
  cells: AreaCell[]
  shops: { name: string; lat: number; lon: number }[]
}
const AREA_STYLE: Record<AreaCat, { color: string; label: string; note: string }> = {
  none: { color: '#dc2626', label: 'バス停も駅も遠い', note: 'バス停まで600mより遠く、駅まで1kmより遠い' },
  far: { color: '#f97316', label: 'バス停がやや遠い', note: 'バス停まで300〜600m（駅は1kmより遠い）' },
  few: { color: '#eab308', label: '本数が少ない', note: '300m以内にバス停はあるが、平日の本数が1日20本より少ない' },
  other: { color: '#38bdf8', label: 'ほかの会社のバス停が近い', note: '京成バスなど、この地図に時刻表を入れていない会社のバス停が300m以内にある（本数は数えていません）' },
  ok: { color: '#16a34a', label: '便利', note: '駅まで1km以内、または300m以内のバス停に平日1日20本以上' },
}
const AREA_ORDER: AreaCat[] = ['none', 'far', 'few', 'other', 'ok']

// 移動販売（移動スーパーなど）の来る場所と日時（public/bus/mobile_shops.json・scripts/bus/build_mobile_shops.py）
type MobileShop = { op: string; tel: string; goods: string; day: string; time: string; place: string; src: string; srcUrl: string; lat?: number; lon?: number; approx?: string }
type MobileShops = { asOf: string; note: string; items: MobileShop[] }
const DAY_ORDER = ['月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日', '日曜日']
function dayRank(day: string): number {
  const i = DAY_ORDER.findIndex((d) => day.includes(d.slice(0, 1) + '曜'))
  return i < 0 ? 9 : i
}

// 行き先の書き方。「〜回り」「循環」はそのまま、ふつうの行き先には「行き」を付ける
function dest(h: string): string {
  return /回り$|循環$/.test(h) ? h : `${h} 行き`
}

function hm(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return `${h}:${String(m).padStart(2, '0')}`
}

function telShow(tel: string): string {
  // 元のデータで先頭の0が落ちている番号がある（例：434833320）
  const d = tel.replace(/[^0-9]/g, '')
  return d && d[0] !== '0' ? `0${d}` : d
}

// 路線の形の上で、起点から dist メートルの位置
function pointOnShape(shape: number[][], dist: number): LatLon {
  let lo = 0
  let hi = shape.length - 1
  if (dist <= shape[0][2]) return [shape[0][0], shape[0][1]]
  if (dist >= shape[hi][2]) return [shape[hi][0], shape[hi][1]]
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (shape[mid][2] <= dist) lo = mid
    else hi = mid
  }
  const a = shape[lo]
  const b = shape[hi]
  const f = b[2] > a[2] ? (dist - a[2]) / (b[2] - a[2]) : 0
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
}

type BusPos = { trip: Trip; pos: LatLon; nextStop: string; nextSec: number }

// 時刻表とバス停の位置から、この便のいまの位置を計算する（走っていない時間は null）
function tripPosition(trip: Trip, sec: number, stopById: Map<string, Stop>, shapes: Record<string, number[][]>): BusPos | null {
  const st = trip.st
  if (sec < st[0][2] || sec > st[st.length - 1][1]) return null
  for (let i = 0; i < st.length - 1; i++) {
    const a = st[i]
    const b = st[i + 1]
    if (sec > b[1]) continue
    const sa = stopById.get(a[0])
    const sb = stopById.get(b[0])
    if (!sa || !sb) return null
    const next = { trip, nextStop: sb.name, nextSec: b[1] }
    if (sec <= a[2]) return { ...next, pos: [sa.lat, sa.lon] } // バス停に止まっている
    const f = b[1] > a[2] ? (sec - a[2]) / (b[1] - a[2]) : 1
    const shape = trip.shape ? shapes[trip.shape] : undefined
    if (shape && a[3] != null && b[3] != null && b[3] >= a[3]) {
      return { ...next, pos: pointOnShape(shape, a[3] + (b[3] - a[3]) * f) }
    }
    return { ...next, pos: [sa.lat + (sb.lat - sa.lat) * f, sa.lon + (sb.lon - sa.lon) * f] }
  }
  return null
}

// よく使うバス停（この端末に覚える）
const favListeners = new Set<() => void>()
function favRead(): string {
  try {
    return window.localStorage.getItem(FAV_KEY) ?? '[]'
  } catch {
    return '[]'
  }
}
function favWrite(names: string[]) {
  try {
    window.localStorage.setItem(FAV_KEY, JSON.stringify(names.slice(0, 8)))
  } catch {
    // 保存できない端末では、覚えないだけにする
  }
  favListeners.forEach((fn) => fn())
}
function favSubscribe(fn: () => void) {
  favListeners.add(fn)
  return () => {
    favListeners.delete(fn)
  }
}

// さがした乗り方の履歴（この端末に覚える・新しい順・最大8件）。どこにも送らない
const HIST_KEY = 'cidao.bus.recentSearches'
type HistPair = { from: string; to: string }
function histRead(): string {
  try {
    return window.localStorage.getItem(HIST_KEY) ?? '[]'
  } catch {
    return '[]'
  }
}
function histWrite(pairs: HistPair[]) {
  try {
    window.localStorage.setItem(HIST_KEY, JSON.stringify(pairs.slice(0, 8)))
  } catch {
    // 保存できない端末では、覚えないだけにする
  }
  favListeners.forEach((fn) => fn())
}

// バス停の名前を比べやすくする（全角・半角、カタカナ・ひらがな、空白の違いを無くす）
function normName(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s/g, '')
    .toLowerCase()
}

// バス停を選ぶ欄。名前の一部を入れると一覧が絞られ、6件以下なら候補を大きなボタンで出す。地図からも選べる
const PICK_SHOW_MAX = 6
function StopPicker({ label, value, names, yomi, selectClass, onPick, onMap, testId, recent = [] }: { label: string; value: string; names: string[]; yomi: Record<string, string[]>; selectClass: string; onPick: (name: string) => void; onMap: () => void; testId: string; recent?: string[] }) {
  const [q, setQ] = useState('')
  const key = normName(q)
  // 名前か読みがな（public/bus/stop_yomi.json）のどちらかに入っていれば出す。最近使ったバス停を先に
  const hits = useMemo(() => {
    const found = key ? names.filter((n) => normName(n).includes(key) || (yomi[n] ?? []).some((y) => y.includes(key))) : names
    if (!key) return found
    return [...found.filter((n) => recent.includes(n)), ...found.filter((n) => !recent.includes(n))]
  }, [names, key, yomi, recent])
  const recentShown = key ? [] : recent.filter((n) => names.includes(n))
  const choose = (n: string) => {
    onPick(n)
    setQ('')
  }
  return (
    <div className="space-y-2" data-testid={testId}>
      <label className="block text-lg font-bold text-slate-800 dark:text-slate-100">
        {label}
        <select className={selectClass} value={value} onChange={(e) => choose(e.target.value)}>
          <option value="">{key ? `（えらぶ・${hits.length}件）` : '（えらぶ）'}</option>
          {value && !hits.includes(value) ? <option value={value}>{value}</option> : null}
          {recentShown.length ? (
            <>
              <optgroup label="最近使ったバス停">
                {recentShown.map((n) => (
                  <option key={'r-' + n} value={n}>
                    {n}
                  </option>
                ))}
              </optgroup>
              <optgroup label="すべてのバス停">
                {hits.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </optgroup>
            </>
          ) : (
            hits.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))
          )}
        </select>
      </label>
      <div className="flex gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="名前・よみで絞る"
          aria-label={`${label}を名前で絞る`}
          enterKeyHint="search"
          className="min-h-12 min-w-0 flex-1 rounded-lg border-2 border-slate-300 bg-white px-3 text-lg text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
        />
        <button type="button" onClick={onMap} className="min-h-12 shrink-0 rounded-lg border-2 border-slate-400 bg-white px-3 text-base font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
          🗺 地図で
        </button>
      </div>
      {key ? (
        hits.length === 0 ? (
          <p className="text-base text-slate-700 dark:text-slate-200">「{q}」が入っているバス停は見つかりませんでした。名前の一部を、漢字かひらがなで入れてください。</p>
        ) : hits.length <= PICK_SHOW_MAX ? (
          <div className="flex flex-wrap gap-2" aria-label="見つかったバス停">
            {hits.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => choose(n)}
                className="min-h-12 rounded-lg border-2 border-sky-600 bg-sky-50 px-3 text-lg font-bold text-sky-900 dark:border-sky-500 dark:bg-sky-950 dark:text-sky-100"
              >
                {n}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-base text-slate-700 dark:text-slate-200">{hits.length}か所あります。上の一覧からえらぶか、もう少し入れてください。</p>
        )
      ) : null}
    </div>
  )
}

export function BusMap() {
  const [net, setNet] = useState<Network | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [clock, setClock] = useState<Clock | null>(null)
  const [routeId, setRouteId] = useState<string>('all')
  const [stopName, setStopName] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [here, setHere] = useState<LatLon | null>(null) // 現在地（路線の範囲の中にいるときだけ入る）
  const [focusN, setFocusN] = useState(0)
  const [resetN, setResetN] = useState(0)
  const [showArea, setShowArea] = useState(false) // 移動が不便なエリアの色分け
  const [showShops, setShowShops] = useState(false) // スーパーの印
  const [showMobile, setShowMobile] = useState(false) // 移動販売の印と一覧
  const [mobile, setMobile] = useState<MobileShops | null>(null)
  const [mobileErr, setMobileErr] = useState(false)
  const mobileLayers = useRef<LLayer[]>([])
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [analysisErr, setAnalysisErr] = useState(false)
  const areaLayers = useRef<LLayer[]>([])
  const shopLayers = useRef<LLayer[]>([])
  const [notice, setNotice] = useState<NoticeState>({ status: 'loading', items: [], checkedAt: null })
  const [geoMsg, setGeoMsg] = useState('') // 現在地の取得の結果（取れなかったときの案内）
  const hereRef = useRef<LLayer | null>(null)
  const locatedOnce = useRef(false)
  const [view, setView] = useState<'flat' | 'solid'>('flat') // 平面（地図）／立体（自作の地形の模型・地図タイルを読まない）
  // 乗り方をさがす（乗るバス停・降りるバス停・出る時刻）
  const [fromName, setFromName] = useState('')
  const [toName, setToName] = useState('')
  const [planTime, setPlanTime] = useState('') // 空＝いま
  const [timeMode, setTimeMode] = useState<'now' | 'set'>('now')
  // ［さがす］を押したときの条件。押すまでは結果を出さない（入れ直したら消す）
  const [query, setQuery] = useState<{ from: string; to: string; depart: number; day: 'today' | 'tomorrow'; byNow: boolean } | null>(null)
  const resultEl = useRef<HTMLDivElement>(null)
  // 地図で見ている乗り方（さがした案の1つ）。さがし直したら（query が変わったら）使わない
  const [focus, setFocus] = useState<{ plan: Journey; q: NonNullable<typeof query> } | null>(null)
  const focusOn = focus && focus.q === query ? focus : null
  const focusEl = useRef<HTMLDivElement>(null)
  // 地図・そのほか（初めは閉じておく。お年寄りが迷わないよう、画面の初めは「さがす」と「時刻表」だけ）
  const [mapOpen, setMapOpen] = useState(false)
  const [stopYomi, setStopYomi] = useState<Record<string, string[]>>({})
  // 地図で選ぶ先（①乗る／②降りる／時刻表）。null＝ふだん（地図で押したバス停は時刻表に出す）
  const [pickFor, setPickFor] = useState<'from' | 'to' | 'stop' | null>(null)
  const pickRef = useRef<'from' | 'to' | 'stop' | null>(null)
  const searchEl = useRef<HTMLElement>(null)
  const pickBannerEl = useRef<HTMLDivElement>(null)
  const mapEl = useRef<HTMLDivElement>(null)
  const panelEl = useRef<HTMLDivElement>(null)
  // 路線全体が入る範囲。地図の大きさが決まる前に合わせると引きすぎるので、大きさが変わったら（利用者が触るまでは）合わせ直す
  const fitRef = useRef<{ bounds: LatLon[] | null; touched: boolean }>({ bounds: null, touched: false })
  const ref = useRef<{ L: LLeaflet; map: LMap; lines: LLayer[]; stops: Map<string, LLayer>; buses: Map<string, LLayer> } | null>(null)

  const histRaw = useSyncExternalStore(favSubscribe, histRead, () => '[]')
  const hist = useMemo<HistPair[]>(() => {
    try {
      const v = JSON.parse(histRaw)
      return Array.isArray(v) ? v.filter((x) => x && typeof x.from === 'string' && typeof x.to === 'string') : []
    } catch {
      return []
    }
  }, [histRaw])
  // 最近使ったバス停（履歴の乗る・降りるから、新しい順に6か所）
  const recentStops = useMemo(() => [...new Set(hist.flatMap((h) => [h.from, h.to]))].slice(0, 6), [hist])
  const favRaw = useSyncExternalStore(favSubscribe, favRead, () => '[]')
  const favs = useMemo<string[]>(() => {
    try {
      const v = JSON.parse(favRaw)
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
    } catch {
      return []
    }
  }, [favRaw])

  // データを読む
  useEffect(() => {
    let cancelled = false
    fetch('/bus/network.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Network) => {
        if (!cancelled) setNet(d)
      })
      .catch(() => {
        if (!cancelled) setError('バスのデータを読み込めませんでした。時間をおいて開き直してください。')
      })
    return () => {
      cancelled = true
    }
  }, [])

  // バス停の読みがな（ひらがなで絞りこむため。読めなくても名前では探せる）
  useEffect(() => {
    let cancelled = false
    fetch('/bus/stop_yomi.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { yomi?: Record<string, string[]> }) => {
        if (!cancelled && d.yomi) setStopYomi(d.yomi)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // 市の運行情報（開いたときと、15分ごと。画面が裏にあるときは読まない）
  useEffect(() => {
    let cancelled = false
    const load = () => {
      if (document.hidden) return
      // 確認用：?testnotice=1 で見本のお知らせを出す（本物の発表ではない）
      if (new URLSearchParams(window.location.search).get('testnotice') === '1') {
        setNotice({
          status: 'ok',
          checkedAt: new Date().toISOString(),
          items: [{ id: 'test', at: new Date().toISOString(), label: '印西市 公共交通の運行情報（市公式）', title: '【見本】ふれあいバス 東ルートは、道路の冠水のため一部区間を運休しています', body: 'これは表示の確認用の見本です。本物の発表ではありません。', url: 'https://www.city.inzai.lg.jp/0000022520.html' }],
        })
        return
      }
      fetch('/api/disaster/timeline?days=2')
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((data) => {
          if (!cancelled) setNotice({ status: 'ok', ...pickNotices(data, Date.now()) })
        })
        .catch(() => {
          if (!cancelled) setNotice((prev) => ({ ...prev, status: 'error' }))
        })
    }
    const first = window.setTimeout(load, 0)
    const id = window.setInterval(load, 15 * 60 * 1000)
    return () => {
      cancelled = true
      window.clearTimeout(first)
      window.clearInterval(id)
    }
  }, [])

  // 時計（1秒ごと）
  useEffect(() => {
    const tick = () => setClock(readClock())
    const first = window.setTimeout(tick, 0)
    const id = window.setInterval(tick, 1000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(id)
    }
  }, [])

  const colorOf = useMemo(() => {
    const m = new Map<string, string>()
    net?.routes.forEach((r, i) => m.set(r.id, r.color ? `#${r.color}` : PALETTE[i % PALETTE.length]))
    return m
  }, [net])
  const routeById = useMemo(() => new Map(net?.routes.map((r) => [r.id, r]) ?? []), [net])
  const stopById = useMemo(() => new Map(net?.stops.map((s) => [s.id, s]) ?? []), [net])
  const tripById = useMemo(() => new Map(net?.trips.map((t) => [t.id, t]) ?? []), [net])

  // 地図で見ている乗り方の、乗る区間の線・通るバス停・歩く所（乗る便そのものの線を、乗る所から降りる所まで切り出す）
  const focusSegs = useMemo(() => {
    if (!net || !focusOn) return null
    const legs: { route: string; trip: Trip; pts: LatLon[]; dashed: boolean; approach: LatLon[] }[] = [] // approach＝乗る便が、乗るバス停に来るまでの道
    const stopIds = new Set<string>()
    const keyStops = new Set<string>() // 乗る・降りる・乗り換えるバス停
    const walks: LatLon[][] = []
    const { plan } = focusOn
    plan.legs.forEach((l, li) => {
      const trip = tripById.get(l.tripId)
      if (!trip) return
      const b = trip.st.findIndex((s) => s[0] === l.fromStop && s[2] === l.depSec)
      const a = b < 0 ? -1 : trip.st.findIndex((s, i) => i > b && s[0] === l.toStop)
      if (b < 0 || a < 0) return
      const part = trip.st.slice(b, a + 1)
      part.forEach((s) => stopIds.add(s[0]))
      keyStops.add(l.fromStop)
      keyStops.add(l.toStop)
      const shape = trip.shape ? net.shapes[trip.shape] : undefined
      const d0 = part[0][3]
      const d1 = part[part.length - 1][3]
      let pts: LatLon[]
      let dashed = false
      if (shape && d0 != null && d1 != null && d1 > d0) {
        pts = [pointOnShape(shape, d0), ...shape.filter((p) => p[2] > d0 && p[2] < d1).map((p) => [p[0], p[1]] as LatLon), pointOnShape(shape, d1)]
      } else {
        pts = part.map((s) => stopById.get(s[0])).filter((s): s is Stop => !!s).map((s) => [s.lat, s.lon] as LatLon)
        dashed = true
      }
      // 始発から乗るバス停までの道（乗る前のバスは、ここを走ってくる）
      let approach: LatLon[] = []
      if (b > 0) {
        const s0 = trip.st[0][3]
        if (shape && s0 != null && d0 != null && d0 > s0) {
          approach = [pointOnShape(shape, s0), ...shape.filter((p) => p[2] > s0 && p[2] < d0).map((p) => [p[0], p[1]] as LatLon), pointOnShape(shape, d0)]
        } else {
          approach = trip.st.slice(0, b + 1).map((s) => stopById.get(s[0])).filter((s): s is Stop => !!s).map((s) => [s.lat, s.lon] as LatLon)
        }
      }
      if (pts.length >= 2) legs.push({ route: trip.route, trip, pts, dashed, approach: approach.length >= 2 ? approach : [] })
      const w = plan.walks[li]
      if (w) {
        const f = stopById.get(w.fromStop)
        const t = stopById.get(w.toStop)
        if (f && t) walks.push([[f.lat, f.lon], [t.lat, t.lon]])
        keyStops.add(w.toStop)
        stopIds.add(w.toStop)
      }
    })
    // 選んだバス停（時刻が無い）から、乗るバス停まで歩く所・降りてから歩く所
    for (const w of [plan.startWalk, plan.endWalk]) {
      if (!w) continue
      const f = stopById.get(w.fromStop)
      const t = stopById.get(w.toStop)
      if (f && t) walks.push([[f.lat, f.lon], [t.lat, t.lon]])
      for (const id of [w.fromStop, w.toStop]) {
        keyStops.add(id)
        stopIds.add(id)
      }
    }
    return { legs, stopIds, keyStops, walks }
  }, [net, focusOn, tripById, stopById])

  // 路線を会社ごとに並べる
  const groups = useMemo(() => {
    const g = new Map<string, Route[]>()
    for (const r of net?.routes ?? []) {
      const k = r.agency || 'その他'
      g.set(k, [...(g.get(k) ?? []), r])
    }
    return [...g.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'ja'))
      .map(([agency, routes]) => ({ agency, routes: routes.sort((a, b) => a.name.localeCompare(b.name, 'ja')) }))
  }, [net])

  // その路線が通るバス停
  const stopsOfRoute = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const t of net?.trips ?? []) {
      const set = m.get(t.route) ?? new Set<string>()
      t.st.forEach((s) => set.add(s[0]))
      m.set(t.route, set)
    }
    return m
  }, [net])

  // いま地図に出す路線（null＝すべて）。routeId は 'all'／路線のid／'agency:会社名' のどれか
  const selRoutes = useMemo<Set<string> | null>(() => {
    if (routeId === 'all') return null
    if (routeId.startsWith(AGENCY_PREFIX)) {
      const name = routeId.slice(AGENCY_PREFIX.length)
      return new Set((net?.routes ?? []).filter((r) => (r.agency || 'その他') === name).map((r) => r.id))
    }
    return new Set([routeId])
  }, [routeId, net])
  const visibleStops = useMemo<Set<string> | null>(() => {
    if (!selRoutes) return null
    const out = new Set<string>()
    for (const id of selRoutes) stopsOfRoute.get(id)?.forEach((x) => out.add(x))
    return out
  }, [selRoutes, stopsOfRoute])

  // きょう走る便
  const ymd = clock?.ymd ?? null
  const dow = clock?.dow ?? 0
  const todayTrips = useMemo(() => {
    if (!net || !ymd) return []
    return net.trips.filter((t) => serviceRuns(net.services[t.service], ymd, dow))
  }, [net, ymd, dow])

  // 地図を作る（一度だけ）
  useEffect(() => {
    let cancelled = false
    let ro: ResizeObserver | null = null
    loadLeaflet()
      .then((L) => {
        if (cancelled || !mapEl.current) return
        // PC はホイール、スマホは2本指（ピンチ）で拡大縮小できる
        const map = L.map(mapEl.current, { scrollWheelZoom: true, touchZoom: true, doubleClickZoom: true })
        map.setView(CENTER, 12)
        L.tileLayer(TILE_URL, {
          maxZoom: 18,
          attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">地理院タイル</a>',
        }).addTo(map)
        ref.current = { L, map, lines: [], stops: new Map(), buses: new Map() }
        const box = mapEl.current
        const touch = () => {
          fitRef.current.touched = true
        }
        box.addEventListener('pointerdown', touch)
        box.addEventListener('wheel', touch)
        ro = new ResizeObserver(() => {
          map.invalidateSize()
          const f = fitRef.current
          if (f.bounds && !f.touched && box.clientWidth > 0 && box.clientHeight > 0) map.fitBounds(f.bounds, { padding: [24, 24], animate: false })
        })
        ro.observe(box)
        setReady(true)
      })
      .catch(() => {
        if (!cancelled) setMapError('地図を読み込めませんでした。下のバス停の一覧は使えます。')
      })
    return () => {
      cancelled = true
      ro?.disconnect()
      ref.current?.map.remove()
      ref.current = null
    }
  }, [])

  // 路線の線とバス停を描く（路線を選び直したら描き直す）
  useEffect(() => {
    const m = ref.current
    if (!m || !ready || !net) return
    m.lines.forEach((l) => l.remove())
    m.lines = []
    m.stops.forEach((l) => l.remove())
    m.stops.clear()
    const bounds: LatLon[] = []
    const drawn = new Set<string>()
    if (focusSegs) {
      // さがした乗り方を見ているとき：実際に通る道だけ（ほかの路線は描かない）。乗る区間は太く、バス停は通る所だけ
      for (const w of focusSegs.walks) {
        // 点線は白いふちの上に描く（地図の上で見やすく）
        m.lines.push(m.L.polyline(w, { color: '#ffffff', weight: 11, opacity: 0.9, interactive: false }).addTo(m.map))
        m.lines.push(m.L.polyline(w, { color: '#b45309', weight: 7, opacity: 1, interactive: false, dashArray: '4 8' }).addTo(m.map))
        w.forEach((p) => bounds.push(p))
      }
      for (const l of focusSegs.legs) {
        if (!l.approach.length) continue
        m.lines.push(m.L.polyline(l.approach, { color: '#ffffff', weight: 11, opacity: 0.9, interactive: false }).addTo(m.map))
        m.lines.push(m.L.polyline(l.approach, { color: colorOf.get(l.route) ?? '#2563eb', weight: 7, opacity: 1, interactive: false, dashArray: '12 9' }).addTo(m.map))
        // 地図の範囲は、乗る区間を主に合わせる（来るまでの道は、バスが見える程度に入れる）
        l.approach.forEach((p) => bounds.push(p))
      }
      for (const l of focusSegs.legs) {
        m.lines.push(m.L.polyline(l.pts, { color: '#0f172a', weight: 12, opacity: 0.45, interactive: false }).addTo(m.map))
        m.lines.push(m.L.polyline(l.pts, { color: colorOf.get(l.route) ?? '#2563eb', weight: 8, opacity: 1, interactive: false, dashArray: l.dashed ? '8 6' : undefined }).addTo(m.map))
        l.pts.forEach((p) => bounds.push(p))
      }
      for (const s of net.stops) {
        if (!focusSegs.stopIds.has(s.id)) continue
        const big = focusSegs.keyStops.has(s.id)
        const mk = m.L.circleMarker([s.lat, s.lon], { radius: big ? 9 : 5, color: '#0f172a', weight: big ? 3 : 1.5, fillColor: big ? '#fde047' : '#ffffff', fillOpacity: 1 }).addTo(m.map)
        m.stops.set(s.id, mk)
      }
      if (bounds.length) {
        fitRef.current = { bounds, touched: false }
        if (mapEl.current && mapEl.current.clientWidth > 0) m.map.fitBounds(bounds, { padding: [32, 32], animate: false })
      }
      return
    }
    for (const t of net.trips) {
      if (selRoutes && !selRoutes.has(t.route)) continue
      const key = t.shape || `${t.route}|${t.st.map((s) => s[0]).join('>')}`
      if (drawn.has(key)) continue
      drawn.add(key)
      const pts: LatLon[] = t.shape
        ? net.shapes[t.shape].map((p) => [p[0], p[1]] as LatLon)
        : t.st.map((s) => stopById.get(s[0])).filter((s): s is Stop => !!s).map((s) => [s.lat, s.lon] as LatLon)
      if (pts.length < 2) continue
      m.lines.push(m.L.polyline(pts, { color: '#1e293b', weight: 7, opacity: 0.35, interactive: false }).addTo(m.map))
      m.lines.push(m.L.polyline(pts, { color: colorOf.get(t.route) ?? '#2563eb', weight: 4, opacity: 0.95, interactive: false, dashArray: t.shape ? undefined : '6 6' }).addTo(m.map))
      if (selRoutes || !routeById.get(t.route)?.noTimes) pts.forEach((p) => bounds.push(p))
    }
    const visible = visibleStops
    for (const s of net.stops) {
      if (visible && !visible.has(s.id)) continue
      // 押したときの処理は、下の「地図を押したら、いちばん近いバス停をえらぶ」でまとめて行う
      const mk = m.L.circleMarker([s.lat, s.lon], { radius: 5, color: '#0f172a', weight: 1.5, fillColor: '#ffffff', fillOpacity: 1 }).addTo(m.map)
      m.stops.set(s.id, mk)
    }
    if (bounds.length) {
      fitRef.current = { bounds, touched: false }
      // 地図を閉じている間は大きさが0なので合わせない（開いたときに ResizeObserver が合わせる）
      if (mapEl.current && mapEl.current.clientWidth > 0) m.map.fitBounds(bounds, { padding: [24, 24], animate: false })
    }
  }, [ready, net, selRoutes, visibleStops, colorOf, stopById, routeById, focusSegs])

  // 分析のデータは、色分けかスーパーを初めて出すときに読む
  useEffect(() => {
    if ((!showArea && !showShops) || analysis || analysisErr) return
    let cancelled = false
    fetch('/bus/analysis.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Analysis) => {
        if (!cancelled) setAnalysis(d)
      })
      .catch(() => {
        if (!cancelled) setAnalysisErr(true)
      })
    return () => {
      cancelled = true
    }
  }, [showArea, showShops, analysis, analysisErr])

  // 色分け（250m四方の区画）を描く。「便利」の区画は塗らない
  useEffect(() => {
    const m = ref.current
    areaLayers.current.forEach((l) => l.remove())
    areaLayers.current = []
    if (!m || !ready || !showArea || !analysis) return
    for (const c of analysis.cells) {
      if (c.cat === 'ok') continue
      const st = AREA_STYLE[c.cat]
      const html =
        `<div style="font-size:14px;line-height:1.6"><b style="color:${st.color}">■</b> <b>${esc(st.label)}</b><br>` +
        `この区画の人口 ${c.pop}人（65歳以上 ${c.p65}人・75歳以上 ${c.p75}人）<br>` +
        `最寄りのバス停：${esc(c.stop)} まで約${c.d}m<br>300m以内のバス停の本数：平日 ${c.n}本／日<br>` +
        (c.ostop ? `ほかの会社のバス停：${esc(c.ostop)}（${esc(c.oop ?? '')}）まで約${c.do}m<br>` : '') +
        `最寄りの駅まで：約${c.ds >= 1000 ? (c.ds / 1000).toFixed(1) + 'km' : c.ds + 'm'}<br>` +
        (c.sm != null ? `最寄りのスーパーまで：約${c.sm >= 1000 ? (c.sm / 1000).toFixed(1) + 'km' : c.sm + 'm'}<br>` : '') +
        `<span style="font-size:12px;color:#64748b">区画の中心から、まっすぐ測った距離です</span></div>`
      const rect = m.L.rectangle(
        [
          [c.lat, c.lon],
          [c.lat + analysis.cell.dlat, c.lon + analysis.cell.dlon],
        ],
        { color: st.color, weight: 0.5, fillColor: st.color, fillOpacity: 0.42 },
      )
        .addTo(m.map)
        .bindPopup(html)
      areaLayers.current.push(rect)
    }
    // 路線とバス停を、色分けの上へ出し直す
    m.lines.forEach((l) => l.bringToFront())
    m.stops.forEach((l) => l.bringToFront())
  }, [ready, showArea, analysis, routeId])

  // スーパーの印
  useEffect(() => {
    const m = ref.current
    shopLayers.current.forEach((l) => l.remove())
    shopLayers.current = []
    if (!m || !ready || !showShops || !analysis) return
    for (const sh of analysis.shops) {
      const icon = m.L.divIcon({
        className: '',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
        html: '<div style="width:22px;height:22px;border-radius:5px;background:#15803d;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;font-size:12px">🛒</div>',
      })
      shopLayers.current.push(
        m.L.marker([sh.lat, sh.lon], { icon })
          .addTo(m.map)
          .bindPopup(`<div style="font-size:14px"><b>🛒 ${esc(sh.name)}</b><br><span style="font-size:12px;color:#64748b">出典：© OpenStreetMap contributors（名前や場所が古いことがあります）</span></div>`),
      )
    }
  }, [ready, showShops, analysis])

  // 移動販売：初めて出すときに読み、印を置く
  useEffect(() => {
    if (!showMobile || mobile || mobileErr) return
    let cancelled = false
    fetch('/bus/mobile_shops.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: MobileShops) => {
        if (!cancelled) setMobile(d)
      })
      .catch(() => {
        if (!cancelled) setMobileErr(true)
      })
    return () => {
      cancelled = true
    }
  }, [showMobile, mobile, mobileErr])
  useEffect(() => {
    const m = ref.current
    mobileLayers.current.forEach((l) => l.remove())
    mobileLayers.current = []
    if (!m || !ready || !showMobile || !mobile) return
    // 同じ場所に来る販売は、1つの印にまとめる
    const byPos = new Map<string, MobileShop[]>()
    for (const it of mobile.items) {
      if (it.lat == null || it.lon == null) continue
      const k = `${it.lat},${it.lon}`
      byPos.set(k, [...(byPos.get(k) ?? []), it])
    }
    for (const list of byPos.values()) {
      const first = list[0]
      const rows = list
        .map(
          (it) =>
            `<div style="padding:5px 0;border-top:1px solid #e2e8f0"><b>${esc(it.day)} ${esc(it.time)}</b><br>${esc(it.place)}<br><span style="font-size:12px;color:#475569">${esc(it.op)}${it.goods ? '・' + esc(it.goods) : ''}</span><br>` +
            `<a href="tel:${esc(it.tel.replace(/[^0-9]/g, ''))}" style="font-weight:700">📞 ${esc(it.tel)}</a>` +
            (it.approx ? `<br><span style="font-size:11px;color:#b45309">📍 ${esc(it.approx)}</span>` : '') +
            `</div>`,
        )
        .join('')
      const icon = m.L.divIcon({
        className: '',
        iconSize: [26, 26],
        iconAnchor: [13, 13],
        html: '<div style="width:26px;height:26px;border-radius:50%;background:#ea580c;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;font-size:14px">🚚</div>',
      })
      mobileLayers.current.push(
        m.L.marker([first.lat as number, first.lon as number], { icon })
          .addTo(m.map)
          .bindPopup(`<div style="font-size:14px;line-height:1.5;min-width:210px;max-height:260px;overflow:auto"><b>🚚 移動販売</b>${rows}<div style="font-size:11px;color:#64748b;padding-top:4px">日時・場所は変わることがあります。行く前にお電話で確かめてください。</div></div>`),
      )
    }
  }, [ready, showMobile, mobile])

  // 地図を初めて開いたときに1回だけ、現在地へ寄せる（路線の線を描いたあと。閉じている間は位置の許可を聞かない）
  useEffect(() => {
    if (!ready || !net || !mapOpen || locatedOnce.current) return
    locatedOnce.current = true
    const id = window.setTimeout(() => locate(true), 300)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, net, mapOpen])

  // 地図で押したバス停を、選んでいる欄（①乗る／②降りる／時刻表）へ入れて、その欄へ戻る
  const chooseFromMap = useCallback((name: string) => {
    const f = pickRef.current
    pickRef.current = null
    setPickFor(null)
    if (f === 'from' || f === 'to') {
      if (f === 'from') setFromName(name)
      else setToName(name)
      setQuery(null)
      window.setTimeout(() => searchEl.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
      return
    }
    setStopName(name)
    setShowAll(false)
    // 時刻の欄を、画面の上のほうへ出す（下端だと、下のメニューの帯に隠れる）
    window.setTimeout(() => panelEl.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
  }, [])
  function startPick(f: 'from' | 'to' | 'stop') {
    pickRef.current = f
    setPickFor(f)
    setMapOpen(true)
    window.setTimeout(() => pickBannerEl.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120)
  }
  function cancelPick() {
    const f = pickRef.current
    pickRef.current = null
    setPickFor(null)
    const back = f === 'stop' ? panelEl.current : searchEl.current
    back?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // 地図を押したら、いちばん近いバス停をえらぶ（丸そのものに当たらなくても、近くなら選べる）
  useEffect(() => {
    const m = ref.current
    if (!m || !ready || !net) return
    const onClick = (e: LClick) => {
      let best: Stop | null = null
      let bestD = TAP_PX
      for (const s of net.stops) {
        if (visibleStops && !visibleStops.has(s.id)) continue
        const q = m.map.latLngToContainerPoint([s.lat, s.lon])
        const d = Math.hypot(q.x - e.containerPoint.x, q.y - e.containerPoint.y)
        if (d < bestD) {
          bestD = d
          best = s
        }
      }
      if (!best) return
      chooseFromMap(best.name)
    }
    m.map.on('click', onClick)
    return () => {
      m.map.off('click', onClick)
    }
  }, [ready, net, visibleStops, chooseFromMap])

  // 選んだバス停を目立たせる
  useEffect(() => {
    const m = ref.current
    if (!m || !net) return
    for (const s of net.stops) {
      const mk = m.stops.get(s.id)
      if (!mk) continue
      const on = s.name === stopName
      const key = !!focusSegs?.keyStops.has(s.id) // さがした乗り方の、乗る・降りる・乗り換えるバス停
      mk.setStyle({ radius: on ? 10 : key ? 9 : 5, fillColor: on ? '#facc15' : key ? '#fde047' : '#ffffff', weight: on || key ? 3 : 1.5 })
      if (on || key) mk.bringToFront()
    }
  }, [stopName, net, routeId, ready, focusSegs])

  // バスの印を動かす（毎秒）
  const buses = useMemo(() => {
    if (!net || !clock) return []
    const out: BusPos[] = []
    // さがした乗り方を見ているときは、その案で乗る便だけ（あすの案なら、いまは出さない）
    const only = focusOn ? new Set(focusOn.q.day === 'today' ? focusOn.plan.legs.map((l) => l.tripId) : []) : null
    for (const t of todayTrips) {
      if (only ? !only.has(t.id) : selRoutes && !selRoutes.has(t.route)) continue
      const p = tripPosition(t, clock.sec, stopById, net.shapes)
      if (p) out.push(p)
    }
    return out
  }, [net, clock, todayTrips, selRoutes, stopById, focusOn])

  useEffect(() => {
    const m = ref.current
    if (!m || !ready) return
    const seen = new Set<string>()
    for (const b of buses) {
      seen.add(b.trip.id)
      const r = routeById.get(b.trip.route)
      const html = `<div style="font-size:14px;line-height:1.5"><b>${esc(r?.name ?? '')}</b><br>${esc(dest(b.trip.headsign))}<br>次は <b>${esc(b.nextStop)}</b>（${hm(b.nextSec)} の予定）<br><span style="font-size:12px;color:#b45309">位置は時刻表からの予測です</span></div>`
      const cur = m.buses.get(b.trip.id)
      if (cur) {
        cur.setLatLng(b.pos).setPopupContent(html)
      } else {
        const icon = m.L.divIcon({
          className: '',
          iconSize: [34, 34],
          iconAnchor: [17, 17],
          html: `<div style="width:34px;height:34px;border-radius:50%;background:${colorOf.get(b.trip.route) ?? '#2563eb'};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;font-size:18px">🚌</div>`,
        })
        m.buses.set(b.trip.id, m.L.marker(b.pos, { icon, zIndexOffset: 1000 }).addTo(m.map).bindPopup(html))
      }
    }
    for (const [id, mk] of m.buses) {
      if (!seen.has(id)) {
        mk.remove()
        m.buses.delete(id)
      }
    }
  }, [buses, ready, colorOf, routeById])

  // 立体表示に渡すもの（路線の線・バス停・バス）
  const lines3d = useMemo<Bus3DLine[]>(() => {
    if (!net) return []
    if (focusSegs) return focusSegs.legs.map((l) => ({ route: l.route, color: colorOf.get(l.route) ?? '#2563eb', pts: l.pts }))
    const out: Bus3DLine[] = []
    const drawn = new Set<string>()
    for (const t of net.trips) {
      if (selRoutes && !selRoutes.has(t.route)) continue
      const key = t.shape || `${t.route}|${t.st.map((x) => x[0]).join('>')}`
      if (drawn.has(key)) continue
      drawn.add(key)
      const pts: [number, number][] = t.shape
        ? net.shapes[t.shape].map((q) => [q[0], q[1]] as [number, number])
        : t.st.map((x) => stopById.get(x[0])).filter((x): x is Stop => !!x).map((x) => [x.lat, x.lon] as [number, number])
      if (pts.length >= 2) out.push({ route: t.route, color: colorOf.get(t.route) ?? '#2563eb', pts })
    }
    return out
  }, [net, selRoutes, stopById, colorOf, focusSegs])
  const stops3d = useMemo(() => {
    if (!net) return []
    if (focusSegs) return net.stops.filter((x) => focusSegs.stopIds.has(x.id))
    return net.stops.filter((x) => !visibleStops || visibleStops.has(x.id))
  }, [net, visibleStops, focusSegs])
  const buses3d = useMemo<Bus3DBus[]>(
    () => buses.map((b) => ({ id: b.trip.id, color: colorOf.get(b.trip.route) ?? '#2563eb', lat: b.pos[0], lon: b.pos[1], label: dest(b.trip.headsign) })),
    [buses, colorOf],
  )

  // 選んだバス停の、きょうの時刻表（同じ名前の乗り場をまとめる。終点に着くだけの便は出さない）
  const departures = useMemo(() => {
    if (!net || !stopName) return []
    const ids = new Set(net.stops.filter((s) => s.name === stopName).map((s) => s.id))
    const out: { sec: number; route: Route | undefined; headsign: string; key: string }[] = []
    for (const t of todayTrips) {
      t.st.forEach((s, i) => {
        if (i < t.st.length - 1 && ids.has(s[0])) out.push({ sec: s[2], route: routeById.get(t.route), headsign: t.headsign, key: `${t.id}-${i}` })
      })
    }
    return out.sort((a, b) => a.sec - b.sec)
  }, [net, stopName, todayTrips, routeById])

  // 乗り方の案（会社をまたいだ乗り継ぎも含む。計算は端末の中だけ）
  const neighbors = useMemo(() => buildNeighbors(net?.stops ?? []), [net])
  const nowMinute = clock ? Math.floor(clock.sec / 60) * 60 : null
  // あすの便（最終便のあとに「あすの始発をさがす」で使う）
  const tomorrow = useMemo(() => {
    if (!ymd) return null
    const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + 1))
    const ymd2 = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`
    return { ymd: ymd2, dow: (dow + 1) % 7, label: `${d.getUTCMonth() + 1}月${d.getUTCDate()}日` }
  }, [ymd, dow])
  const tomorrowTrips = useMemo(() => {
    if (!net || !tomorrow) return []
    return net.trips.filter((t) => serviceRuns(net.services[t.service], tomorrow.ymd, tomorrow.dow))
  }, [net, tomorrow])
  // 時刻を入れている路線が通るバス停（京成バスなど、線とバス停だけの路線しか通らないバス停は、乗り方の案が出ない）
  const timedStopIds = useMemo(() => {
    const out = new Set<string>()
    for (const t of net?.trips ?? []) {
      if (routeById.get(t.route)?.noTimes) continue
      t.st.forEach((x) => out.add(x[0]))
    }
    return out
  }, [net, routeById])
  type PlanWhy = 'noTimes' | 'ended' | 'notToday' | 'none' | null
  const result = useMemo<{ plans: Journey[]; why: PlanWhy; names: string[] } | null>(() => {
    if (!net || !query) return null
    const ids = (name: string) => net.stops.filter((s) => s.name === name).map((s) => s.id)
    const from = ids(query.from)
    const to = ids(query.to)
    // 時刻を載せていないバス停（京成バスだけのバス停など）は、歩いて行ける時刻のあるバス停から乗る・降りる
    const names = [query.from, query.to].filter((n) => !net.stops.some((s) => s.name === n && timedStopIds.has(s.id)))
    const usable = (id: string) => timedStopIds.has(id)
    const fromAcc = names.includes(query.from) ? buildAccess(net.stops, from, usable) : undefined
    const toAcc = names.includes(query.to) ? buildAccess(net.stops, to, usable) : undefined
    const plans = searchJourneyOptions(query.day === 'tomorrow' ? tomorrowTrips : todayTrips, neighbors, from, to, query.depart, 3, fromAcc, toAcc)
    if (plans.length) return { plans, why: null, names }
    // 見つからなかった理由を1つだけ出す
    if ((fromAcc && !fromAcc.size) || (toAcc && !toAcc.size)) return { plans, why: 'noTimes', names }
    if (query.day === 'today') {
      if (searchJourneyOptions(todayTrips, neighbors, from, to, 0, 1, fromAcc, toAcc).length) return { plans, why: 'ended', names }
      if (searchJourneyOptions(tomorrowTrips, neighbors, from, to, 0, 1, fromAcc, toAcc).length) return { plans, why: 'notToday', names }
    }
    return { plans, why: 'none', names }
  }, [net, query, todayTrips, tomorrowTrips, neighbors, timedStopIds])
  function startSearch(day: 'today' | 'tomorrow', from = fromName, to = toName) {
    if (!from || !to || from === to) return
    const m = /^(\d{1,2}):(\d{2})$/.exec(planTime)
    const byNow = timeMode === 'now' || !m
    const depart = day === 'tomorrow' ? 0 : byNow ? (nowMinute ?? 0) : Number(m[1]) * 3600 + Number(m[2]) * 60
    setFromName(from)
    setToName(to)
    setQuery({ from, to, depart, day, byNow })
    histWrite([{ from, to }, ...hist.filter((h) => h.from !== from || h.to !== to)])
    window.setTimeout(() => resultEl.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
  }

  const stopNoTimeLines = useMemo(() => {
    if (!net || !stopName) return []
    const ids = new Set(net.stops.filter((x) => x.name === stopName).map((x) => x.id))
    const out = new Set<string>()
    for (const t of net.trips) {
      const r = routeById.get(t.route)
      if (r?.noTimes && t.st.some((x) => ids.has(x[0]))) out.add(r.name)
    }
    return [...out]
  }, [net, stopName, routeById])
  const stopNames = useMemo(() => [...new Set(net?.stops.map((s) => s.name) ?? [])].sort((a, b) => a.localeCompare(b, 'ja')), [net])
  const nowSec = clock?.sec ?? 0
  const upcoming = departures.filter((d) => d.sec >= nowSec)
  const isFav = stopName ? favs.includes(stopName) : false

  // 現在地へ地図を寄せる。位置は端末の中で地図を動かすためだけに使い、どこにも送らない。
  // auto＝開いたときの自動（路線の範囲の外にいるとき・許可が無いときは、何もせず全体のまま）
  function locate(auto: boolean) {
    const m = ref.current
    if (!m || !net) return
    if (!('geolocation' in navigator)) {
      if (!auto) setGeoMsg('この端末では現在地を使えません。')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const cur = ref.current
        if (!cur) return
        const p: LatLon = [pos.coords.latitude, pos.coords.longitude]
        const lats = net.stops.map((x) => x.lat)
        const lons = net.stops.map((x) => x.lon)
        const inside = p[0] > Math.min(...lats) - 0.02 && p[0] < Math.max(...lats) + 0.02 && p[1] > Math.min(...lons) - 0.025 && p[1] < Math.max(...lons) + 0.025
        if (!inside) {
          if (!auto) setGeoMsg('現在地が、バス路線の範囲の外です。地図は全体を表示しています。')
          return
        }
        if (hereRef.current) hereRef.current.setLatLng(p)
        else hereRef.current = cur.L.circleMarker(p, { radius: 9, color: '#ffffff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(cur.map)
        hereRef.current.bringToFront()
        fitRef.current.touched = true // 大きさが変わっても、全体へ合わせ直さない
        cur.map.setView(p, 15, { animate: false })
        setHere(p)
        setFocusN((n) => n + 1)
        setGeoMsg('')
      },
      () => {
        if (!auto) setGeoMsg('現在地を取れませんでした。端末やブラウザの設定で、位置情報を許可してください。')
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    )
  }
  // 路線を選んだら、さがした乗り方の表示はやめる
  function chooseRoute(id: string) {
    setFocus(null)
    setRouteId(id)
  }
  // さがした案の1つを地図で見る
  function showPlanOnMap(plan: Journey) {
    if (!query) return
    setFocus({ plan, q: query })
    setMapOpen(true)
    window.setTimeout(() => focusEl.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120)
  }
  // 乗る便が、いまどこにいるか（地図の上の説明に出す）
  function legState(l: Journey['legs'][number]): string {
    if (!focusOn || focusOn.q.day !== 'today') return 'あすの便です。いまは地図にバスの印は出ません。'
    const t = tripById.get(l.tripId)
    if (!t || !clock) return ''
    const start = t.st[0][2]
    const end = t.st[t.st.length - 1][1]
    const sec = clock.sec
    if (sec < start) return `まだ始発を出ていません（始発の ${stopById.get(t.st[0][0])?.name ?? ''} を ${hm(start)} に出る予定）。`
    if (sec > end) return 'この便は、もう終点に着きました。'
    const name = (id: string) => stopById.get(id)?.name ?? ''
    if (sec < l.depSec) {
      // 乗るバス停に来る前：あといくつ先か
      const b = t.st.findIndex((s) => s[0] === l.fromStop && s[2] === l.depSec)
      const passed = t.st.filter((s, i) => i < b && s[2] <= sec).length
      const left = Math.max(1, b - passed + 1)
      return `🚌 いま走っています（地図の印）。${name(l.fromStop)} まで、あと${left}停留所（${hm(l.depSec)} に来る予定）。`
    }
    if (sec <= l.arrSec) return `🚌 いま乗る区間を走っています（${name(l.toStop)} に ${hm(l.arrSec)} 着の予定）。`
    return `${name(l.toStop)} を過ぎました（この便はまだ走っています）。`
  }
  // 乗るバス停がその便の始発か（始発なら、来るまでの点線は無い）
  function startsHere(l: Journey['legs'][number]): boolean {
    const t = tripById.get(l.tripId)
    return !!t && t.st[0][0] === l.fromStop && t.st[0][2] === l.depSec
  }
  function showAllRoutes() {
    const m = ref.current
    const b = fitRef.current.bounds
    if (m && b) m.map.fitBounds(b, { padding: [24, 24], animate: false })
    setResetN((n) => n + 1)
  }

  function pickStop(name: string) {
    setStopName(name || null)
    setShowAll(false)
    const s = net?.stops.find((x) => x.name === name)
    if (s) ref.current?.map.panTo([s.lat, s.lon])
  }

  const bigSelect = 'mt-1 block min-h-14 w-full rounded-lg border-2 border-slate-400 bg-white px-3 text-lg font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100'
  const bigToggle = (on: boolean) =>
    `min-h-14 rounded-xl border-2 text-xl font-bold ${on ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-400 bg-white text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100'}`
  const hhmm = (sec: number) => `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`
  const chip = (on: boolean) =>
    `min-h-11 shrink-0 whitespace-nowrap rounded-full border px-4 py-2 text-base font-semibold ${on ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900' : 'border-slate-300 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'}`

  return (
    <div className="space-y-4">
      {error ? <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}

      {/* 市などの公式の運行情報。あるときだけ赤い帯で出す。無いときは小さく。取れなかったときは「無い」とは言わない */}
      {notice.items.length ? (
        <section aria-label="運行情報" className="space-y-2 rounded-lg border-2 border-rose-400 bg-rose-50 p-3 dark:border-rose-700 dark:bg-rose-950">
          <h3 className="text-base font-bold text-rose-900 dark:text-rose-100">⚠ 運行のお知らせが出ています（地図のバスの位置には反映されません）</h3>
          <ul className="space-y-2">
            {notice.items.map((n) => (
              <li key={n.id} className="text-sm leading-relaxed text-rose-950 dark:text-rose-50">
                <div className="font-semibold">{n.title}</div>
                {n.body ? <div className="text-rose-900 dark:text-rose-100">{n.body.length > 140 ? `${n.body.slice(0, 140)}…` : n.body}</div> : null}
                <div className="text-xs text-rose-800 dark:text-rose-200">
                  {jstStamp(n.at)} {n.label}
                  {n.url ? (
                    <a href={n.url} target="_blank" rel="noopener noreferrer" className="ml-2 font-semibold underline">
                      もとの発表を見る
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {notice.items.length ? null : notice.status === 'error' ? (
        <p className="text-xs text-amber-800 dark:text-amber-200">
          市の運行情報を確認できませんでした。運休などは、
          <a href="https://www.city.inzai.lg.jp/0000022520.html" target="_blank" rel="noopener noreferrer" className="mx-1 font-semibold underline">
            市のページ
          </a>
          でご確認ください。
        </p>
      ) : null}
      <section ref={searchEl} aria-label="乗り方をさがす" className="scroll-mt-20 space-y-4 rounded-lg border-2 border-sky-200 bg-white p-4 dark:border-sky-900 dark:bg-slate-900">
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">🧭 乗り方をさがす</h2>
        {hist.length ? (
          <div className="space-y-2" data-testid="bus-history">
            <p className="text-lg font-bold text-slate-800 dark:text-slate-100">🕘 最近さがした乗り方</p>
            <div className="flex flex-wrap gap-2">
              {hist.slice(0, 4).map((h) => (
                <button
                  key={h.from + '>' + h.to}
                  type="button"
                  data-instant="true"
                  onClick={() => startSearch('today', h.from, h.to)}
                  className="min-h-12 rounded-lg border-2 border-sky-600 bg-sky-50 px-3 text-left text-base font-bold text-sky-900 dark:border-sky-500 dark:bg-sky-950 dark:text-sky-100"
                >
                  {h.from} → {h.to}
                </button>
              ))}
            </div>
            <button type="button" data-instant="true" onClick={() => histWrite([])} className="text-sm text-slate-500 underline dark:text-slate-400">
              履歴を消す（この端末にだけ覚えています）
            </button>
          </div>
        ) : null}
        <StopPicker
          label="① 乗るバス停"
          testId="pick-from"
          recent={recentStops}
          value={fromName}
          names={stopNames}
          yomi={stopYomi}
          selectClass={bigSelect}
          onPick={(n) => {
            setFromName(n)
            setQuery(null)
          }}
          onMap={() => startPick('from')}
        />
        <StopPicker
          label="② 降りるバス停"
          testId="pick-to"
          recent={recentStops}
          value={toName}
          names={stopNames}
          yomi={stopYomi}
          selectClass={bigSelect}
          onPick={(n) => {
            setToName(n)
            setQuery(null)
          }}
          onMap={() => startPick('to')}
        />
        {fromName && toName ? (
          <button
            type="button"
            className="min-h-12 rounded-lg border-2 border-slate-300 px-4 text-base font-semibold dark:border-slate-700"
            onClick={() => {
              setFromName(toName)
              setToName(fromName)
              setQuery(null)
            }}
          >
            ⇅ 乗る・降りるを入れかえる
          </button>
        ) : null}
        <fieldset className="space-y-2">
          <legend className="text-lg font-bold text-slate-800 dark:text-slate-100">③ いつ乗りますか</legend>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={timeMode === 'now'}
              className={bigToggle(timeMode === 'now')}
              onClick={() => {
                setTimeMode('now')
                setQuery(null)
              }}
            >
              いま
            </button>
            <button
              type="button"
              aria-pressed={timeMode === 'set'}
              className={bigToggle(timeMode === 'set')}
              onClick={() => {
                setTimeMode('set')
                if (!planTime && nowMinute != null) setPlanTime(hhmm(nowMinute))
                setQuery(null)
              }}
            >
              時刻を決める
            </button>
          </div>
          {timeMode === 'set' ? (
            <label className="flex flex-wrap items-center gap-3 text-lg font-bold text-slate-800 dark:text-slate-100">
              出る時刻
              <input
                type="time"
                className="min-h-14 rounded-lg border-2 border-slate-400 bg-white px-3 text-2xl font-bold tabular-nums dark:border-slate-600 dark:bg-slate-950"
                value={planTime}
                onChange={(e) => {
                  setPlanTime(e.target.value)
                  setQuery(null)
                }}
              />
            </label>
          ) : null}
        </fieldset>
        <button
          type="button"
          data-testid="bus-search"
          disabled={!fromName || !toName || fromName === toName}
          onClick={() => startSearch('today')}
          className="min-h-14 w-full rounded-xl bg-sky-700 text-2xl font-bold text-white shadow active:bg-sky-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none dark:disabled:bg-slate-800 dark:disabled:text-slate-400"
        >
          🔍 さがす
        </button>
        {!fromName || !toName ? (
          <p className="text-base text-slate-600 dark:text-slate-300">①と②のバス停をえらぶと、［さがす］を押せます。</p>
        ) : fromName === toName ? (
          <p className="text-base font-semibold text-slate-700 dark:text-slate-200">乗るバス停と降りるバス停が同じです。</p>
        ) : null}
        <div ref={resultEl} className="scroll-mt-20 space-y-3" data-testid="bus-result">
          {result && query ? (
            <>
              <p className="text-lg font-bold text-slate-800 dark:text-slate-100">
                {query.day === 'tomorrow' ? `あす（${tomorrow?.label ?? ''}）の始発から` : query.byNow ? `いま（${hm(query.depart)}）から` : `${hm(query.depart)} から`}：{query.from} → {query.to}
              </p>
              <button
                type="button"
                data-instant="true"
                data-testid="bus-return"
                onClick={() => startSearch(query.day, query.to, query.from)}
                className="min-h-12 w-full rounded-lg border-2 border-slate-400 bg-white px-3 text-lg font-bold text-slate-800 active:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              >
                ↩ 帰りをさがす（{query.to} → {query.from}）
              </button>
              {result.why ? (
                <div className="space-y-3 rounded-lg border-2 border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950" data-testid="bus-why">
                  <p className="text-lg font-bold leading-relaxed text-amber-950 dark:text-amber-50">
                    {result.why === 'noTimes'
                      ? `「${result.names.join('」と「')}」は京成バスのバス停です。京成バスの時刻は、この地図には載せていません（会社のご協力が得られなかったため）。近く（${ACCESS_MAX_M}m以内）にも、時刻を載せているバス停がありません。`
                      : result.why === 'ended'
                        ? query.byNow
                          ? 'きょうのバスは、もう終わりました。'
                          : `きょうは、${hm(query.depart)}より後に乗れるバスがありません。`
                        : result.why === 'notToday'
                          ? 'きょうは、この2つのバス停を結ぶバスが走りません。'
                          : `この2つのバス停を結ぶ乗り方が見つかりませんでした（乗り換えは${MAX_TRANSFERS}回まで・歩く乗り換えは${WALK_MAX_M}mまでで調べています）。`}
                  </p>
                  {result.why === 'noTimes' ? (
                    <a href={KEISEI_TIMETABLE_URL} target="_blank" rel="noopener noreferrer" className="block rounded-lg border-2 border-amber-700 bg-white px-3 py-3 text-center text-lg font-bold text-amber-950 dark:bg-slate-900 dark:text-amber-50">
                      京成バスの時刻表を見る（別のサイト）
                    </a>
                  ) : null}
                  {result.why === 'ended' || result.why === 'notToday' ? (
                    <button type="button" className="min-h-14 w-full rounded-xl bg-sky-700 text-xl font-bold text-white shadow active:bg-sky-800" onClick={() => startSearch('tomorrow')}>
                      あすの始発からさがす
                    </button>
                  ) : null}
                </div>
              ) : (
                <>
                {result.names.length ? (
                  <div className="space-y-2 rounded-lg border-2 border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950" data-testid="bus-access-note">
                    <p className="text-base font-semibold leading-relaxed text-amber-950 dark:text-amber-50">
                      「{result.names.join('」と「')}」は京成バスのバス停で、時刻を載せていません（会社のご協力が得られなかったため）。近くの、時刻のあるバス停まで歩く乗り方を出しています。
                    </p>
                    <a href={KEISEI_TIMETABLE_URL} target="_blank" rel="noopener noreferrer" className="block text-base font-bold text-amber-950 underline dark:text-amber-50">
                      京成バスで行ける場合もあります（京成バスの時刻表・別のサイト）
                    </a>
                  </div>
                ) : null}
                <ol className="space-y-3" data-testid="bus-plans">
                  {result.plans.map((j, idx) => (
                    <li key={j.legs.map((l) => l.tripId + l.fromStop).join('|')} className="rounded-lg border-2 border-slate-200 p-3 dark:border-slate-700">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {idx === 0 ? '⭐ ' : ''}
                          {hm(j.leaveSec)} 発 → {hm(j.reachSec)} 着
                        </span>
                        <span className="text-sm font-semibold text-sky-700 dark:text-sky-300">
                          {Math.round((j.reachSec - j.leaveSec) / 60)}分・{j.transfers === 0 ? '乗り換えなし' : `乗り換え${j.transfers}回`}
                        </span>
                      </div>
                      {j.startWalk ? (
                        <div className="mt-2 rounded bg-amber-50 px-2 py-1 text-base font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                          🚶 <b className="tabular-nums">{hm(j.leaveSec)}</b> {stopById.get(j.startWalk.fromStop)?.name} から {stopById.get(j.startWalk.toStop)?.name} まで歩いて約{Math.max(1, j.startWalk.minutes)}分（約{j.startWalk.meters}m）
                        </div>
                      ) : null}
                      <ul className="mt-2 space-y-2">
                        {j.legs.map((l, i) => {
                          const r = routeById.get(l.route)
                          const next = j.legs[i + 1]
                          const w = next ? j.walks[i] : null
                          return (
                            <li key={l.tripId + i} className="text-base leading-relaxed text-slate-800 dark:text-slate-100">
                              <div>
                                <b className="tabular-nums">{hm(l.depSec)}</b> {stopById.get(l.fromStop)?.name} で乗る
                              </div>
                              <div className="ml-3 border-l-4 pl-3 text-sm text-slate-600 dark:text-slate-300" style={{ borderColor: colorOf.get(l.route) ?? '#64748b' }}>
                                {r?.name}（{r?.agency}）{dest(l.headsign)}{l.stopsBetween > 0 ? `・途中${l.stopsBetween}停留所` : ''}
                              </div>
                              <div>
                                <b className="tabular-nums">{hm(l.arrSec)}</b> {stopById.get(l.toStop)?.name} で降りる
                              </div>
                              {next ? (
                                <div className="my-1 rounded bg-amber-50 px-2 py-1 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                                  🔁 乗り換え：{w ? `${stopById.get(w.toStop)?.name} まで歩いて約${Math.max(1, w.minutes)}分（約${w.meters}m）・` : '同じバス停で・'}
                                  次のバスまで {Math.max(0, Math.round((next.depSec - l.arrSec) / 60))}分
                                </div>
                              ) : null}
                            </li>
                          )
                        })}
                      </ul>
                      {j.endWalk ? (
                        <div className="mt-2 rounded bg-amber-50 px-2 py-1 text-base font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                          🚶 {stopById.get(j.endWalk.fromStop)?.name} から {stopById.get(j.endWalk.toStop)?.name} まで歩いて約{Math.max(1, j.endWalk.minutes)}分（約{j.endWalk.meters}m）・<b className="tabular-nums">{hm(j.reachSec)}</b> 着
                        </div>
                      ) : null}
                      <button
                        type="button"
                        data-instant="true"
                        data-testid="plan-on-map"
                        onClick={() => showPlanOnMap(j)}
                        className="mt-3 min-h-12 w-full rounded-lg border-2 border-sky-700 bg-white px-3 text-lg font-bold text-sky-800 active:bg-sky-50 dark:border-sky-500 dark:bg-slate-900 dark:text-sky-200"
                      >
                        🗺 この乗り方を地図で見る
                      </button>
                    </li>
                  ))}
                </ol>
                </>
              )}
            </>
          ) : null}
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">時刻表どおりの時刻です。バスが遅れることがあります。</p>
      </section>

      <section ref={panelEl} aria-label="バス停の時刻表" className="scroll-mt-20 space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">🕒 バス停の時刻表</h2>
        {favs.length ? (
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">よく使うバス停</div>
            <div className="flex flex-wrap gap-2">
              {favs.map((n) => (
                <button key={n} type="button" className={chip(stopName === n)} onClick={() => pickStop(n)}>
                  ★ {n}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <StopPicker label="バス停をえらぶ" testId="pick-stop" value={stopName ?? ''} names={stopNames} yomi={stopYomi} selectClass={bigSelect} onPick={pickStop} onMap={() => startPick('stop')} />

        {stopName ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">{stopName}</h3>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700"
                onClick={() => favWrite(isFav ? favs.filter((n) => n !== stopName) : [stopName, ...favs])}
              >
                {isFav ? '★ よく使うバス停から外す' : '☆ よく使うバス停に入れる'}
              </button>
            </div>
            {net?.stops.some((x) => x.name === stopName && x.approx) ? (
              <p className="rounded bg-amber-50 px-2 py-1 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">📍 このバス停の地図上の位置は、おおよそです（新しいバス停で、正確な位置のデータがまだありません）。時刻は市の時刻表のとおりです。</p>
            ) : null}
            {stopNoTimeLines.length ? (
              <p className="rounded bg-amber-50 px-2 py-1 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                このバス停には、京成バス千葉セントラルの {stopNoTimeLines.join('・')} も通ります。この線の時刻は入れていません。
                <a href={KEISEI_TIMETABLE_URL} target="_blank" rel="noopener noreferrer" className="ml-1 font-semibold underline">
                  京成バスの時刻表検索
                </a>
                でご確認ください。
              </p>
            ) : null}
            {upcoming.length ? (
              <ul className="space-y-2">
                {(showAll ? upcoming : upcoming.slice(0, 3)).map((d) => {
                  const min = Math.max(0, Math.floor((d.sec - nowSec) / 60))
                  return (
                    <li key={d.key} className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                      <span className="w-16 shrink-0 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">{hm(d.sec)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-base font-semibold text-slate-900 dark:text-slate-100">{dest(d.headsign)}</span>
                        <span className="block text-sm text-slate-600 dark:text-slate-300">
                          <span aria-hidden className="mr-1 inline-block h-3 w-3 rounded-full align-middle" style={{ background: d.route ? colorOf.get(d.route.id) : '#64748b' }} />
                          {d.route?.name}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-base font-bold text-sky-700 dark:text-sky-300">{min === 0 ? 'まもなく' : `あと${min}分`}</span>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-base text-slate-700 dark:text-slate-200">{stopNoTimeLines.length ? '時刻表を入れている路線では、きょうは、このあとのバスはありません。' : 'きょうは、このあとのバスはありません。'}</p>
            )}
            {upcoming.length > 3 ? (
              <button type="button" className="min-h-11 w-full rounded-lg border border-slate-300 text-base font-semibold dark:border-slate-700" onClick={() => setShowAll((v) => !v)}>
                {showAll ? '次の3本だけにする' : `このあとのバスを全部見る（${upcoming.length}本）`}
              </button>
            ) : null}
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">時刻表どおりの時刻です。道路の混み具合で遅れることがあります。きょう運行する便だけを出しています。</p>
          </div>
        ) : null}
      </section>

      <details
        open={mapOpen}
        onToggle={(e) => {
          const open = e.currentTarget.open
          setMapOpen(open)
          if (!open && pickRef.current) {
            pickRef.current = null
            setPickFor(null)
          }
        }}
        className="rounded-lg border-2 border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
        data-testid="bus-more"
      >
        <summary className="min-h-14 cursor-pointer px-4 py-3 text-lg font-bold text-slate-900 dark:text-slate-100">
          🗺 地図で見る・そのほか
          <span className="block text-sm font-normal text-slate-600 dark:text-slate-300">バスの予測の位置・路線・不便なエリア・スーパー・移動販売</span>
        </summary>
        <div className="space-y-4 border-t border-slate-200 p-3 dark:border-slate-800">
          {mapError ? <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{mapError}</p> : null}
          <div className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="地図の見え方（横に送れます）">
            <button type="button" className={chip(view === 'flat')} onClick={() => setView('flat')}>
              🗺 平面
            </button>
            <button type="button" className={chip(view === 'solid')} onClick={() => setView('solid')}>
              🏔 立体
            </button>
            <button type="button" className={chip(false)} onClick={() => locate(false)}>
              📍 現在地
            </button>
            <button type="button" className={chip(false)} onClick={showAllRoutes}>
              🗾 全体
            </button>
            <button
              type="button"
              className={chip(showArea)}
              onClick={() => {
                setShowArea((v) => !v)
                setView('flat')
              }}
            >
              📊 不便なエリア
            </button>
            <button
              type="button"
              className={chip(showShops)}
              onClick={() => {
                setShowShops((v) => !v)
                setView('flat')
              }}
            >
              🛒 スーパー
            </button>
            <button
              type="button"
              className={chip(showMobile)}
              onClick={() => {
                setShowMobile((v) => !v)
                setView('flat')
              }}
            >
              🚚 移動販売
            </button>
          </div>
          {focusOn ? (
            <div ref={focusEl} className="scroll-mt-20 space-y-2 rounded-lg border-2 border-sky-600 bg-sky-50 p-3 dark:border-sky-500 dark:bg-sky-950" data-testid="focus-banner">
              <p className="text-lg font-bold text-sky-950 dark:text-sky-50">
                🧭 さがした乗り方：{hm(focusOn.plan.leaveSec)} 発 → {hm(focusOn.plan.reachSec)} 着（{focusOn.q.from} → {focusOn.q.to}）
              </p>
              <p className="text-base text-slate-700 dark:text-slate-200">太い線が乗る区間、点線が乗るバス停に来るまでの道、黄色い丸が乗る・降りる・乗り換えるバス停です。地図には、この乗り方で通る道と、乗る便のバスの印だけを出しています。</p>
              <ul className="space-y-1">
                {focusOn.plan.legs.map((l, i) => (
                  <li key={l.tripId + i} className="text-base text-slate-800 dark:text-slate-100">
                    <b>
                      {focusOn.plan.legs.length > 1 ? `${i + 1}本目 ` : ''}
                      {hm(l.depSec)} {stopById.get(l.fromStop)?.name} 発
                    </b>
                    ：{legState(l)}
                    {startsHere(l) ? (
                      <span className="block text-sm text-slate-600 dark:text-slate-300" data-testid="leg-first-stop">
                        （{stopById.get(l.fromStop)?.name} がこの便の始発なので、来るまでの点線はありません）
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                data-instant="true"
                onClick={() => setFocus(null)}
                className="min-h-12 w-full rounded-lg border-2 border-slate-400 bg-white px-3 text-base font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              >
                やめて、すべての路線を見る
              </button>
            </div>
          ) : null}
          {geoMsg ? <p className="rounded bg-amber-50 px-2 py-1 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">{geoMsg}</p> : null}
          {pickFor ? (
            <div ref={pickBannerEl} className="scroll-mt-20 flex flex-wrap items-center gap-2 rounded-lg border-2 border-sky-600 bg-sky-50 p-3 dark:border-sky-500 dark:bg-sky-950" data-testid="pick-banner">
              <p className="min-w-0 flex-1 text-lg font-bold text-sky-950 dark:text-sky-50">
                👆 {pickFor === 'from' ? '乗るバス停' : pickFor === 'to' ? '降りるバス停' : '時刻表を見るバス停'}を、地図の白い丸を押してえらんでください
              </p>
              <button type="button" onClick={cancelPick} className="min-h-12 shrink-0 rounded-lg border-2 border-slate-400 bg-white px-4 text-base font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
                やめる
              </button>
            </div>
          ) : null}
          <div className="relative">
            {/* 地図の上に常に出す注釈：バスの印は実際の位置ではない */}
            <p className="pointer-events-none absolute left-2 top-2 z-[1000] ml-10 rounded-md bg-amber-100/95 px-2 py-1 text-xs font-bold leading-snug text-amber-950 shadow">
              🚌 バスの位置は予測です（時刻表から計算・実際の位置ではありません）
            </p>
            <div ref={mapEl} className={`h-[55vh] min-h-[320px] w-full overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700${view === 'flat' ? '' : ' hidden'}`} />
            {view === 'solid' ? (
              <Bus3D
                stops={stops3d}
                lines={lines3d}
                buses={buses3d}
                selectedStop={stopName}
                here={here}
                focusN={focusN}
                resetN={resetN}
                onPickStop={chooseFromMap}
              />
            ) : null}
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {clock ? `いま走っている予定のバス：${buses.length}台（${hm(clock.sec)} 現在）。` : ''}{view === 'flat' ? '白い丸がバス停です。押すと、上の時刻表に出ます。拡大・縮小は、2本指でひろげる（スマホ）か、ホイール（パソコン）で。青い丸は現在地です（この端末の中だけで使い、どこにも送りません）。' : ''}
          </p>

          {(showArea || showShops) && analysisErr ? <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">分析のデータを読み込めませんでした。</p> : null}
          {showArea && analysis ? (
            <section aria-label="移動が不便なエリア" data-testid="bus-area" className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">📊 移動が不便なエリア（250m四方ごと・印西市内）</h3>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">色の付いた区画を押すと、人口と、バス停・駅・スーパーまでの距離が出ます。人が住んでいる区画だけを数えています。</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[340px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      <th className="py-1 pr-2 font-semibold">区分</th>
                      <th className="py-1 pr-2 text-right font-semibold">人口</th>
                      <th className="py-1 pr-2 text-right font-semibold">65歳以上</th>
                      <th className="py-1 text-right font-semibold">75歳以上</th>
                    </tr>
                  </thead>
                  <tbody>
                    {AREA_ORDER.map((k) => {
                      const v = analysis.summary[k]
                      return (
                        <tr key={k} className="border-b border-slate-100 align-top dark:border-slate-800">
                          <td className="py-1.5 pr-2">
                            <span aria-hidden className="mr-1 inline-block h-3 w-3 rounded-sm align-middle" style={{ background: AREA_STYLE[k].color, opacity: k === 'ok' ? 0.5 : 1 }} />
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{AREA_STYLE[k].label}</span>
                            <span className="block text-xs leading-snug text-slate-500 dark:text-slate-400">{AREA_STYLE[k].note}</span>
                          </td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">
                            {v.pop.toLocaleString()}人<span className="block text-xs text-slate-500">{((v.pop * 100) / Math.max(1, analysis.total.pop)).toFixed(1)}%</span>
                          </td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">{v.p65.toLocaleString()}人</td>
                          <td className="py-1.5 text-right tabular-nums">{v.p75.toLocaleString()}人</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                <li>運営（市民活動団体）の試算です。印西市の公式の判定ではありません。市の計画の「バス停300m・駅1km」の目安を参考にしていますが、市街化調整区域かどうかなどは入れていません。</li>
                <li>本数を数えているのは、ふれあいバス・宗像路線・六合路線だけです。京成バスなどは、バス停の位置（2022年）だけを使っています（水色の区分）。</li>
                <li>距離は、区画の中心からまっすぐ測ったものです。坂や、実際に歩く道のりは入っていません。</li>
                <li>人口：国勢調査（令和2年）の250m四方の集計（e-Stat）。人数の少ない区画は、数字が隠されていて0になることがあります。{analysis.builtAt} 計算。</li>
              </ul>
            </section>
          ) : null}
          {showShops && analysis ? (
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">🛒 スーパー {analysis.shops.length}か所（印西市と、市境から近い店）。出典：© OpenStreetMap contributors。載っていない店・閉店した店があるかもしれません。移動スーパーの来る場所は、まだ載せていません。</p>
          ) : null}

          {showMobile && mobileErr ? <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">移動販売のデータを読み込めませんでした。</p> : null}
          {showMobile && mobile ? (
            <section aria-label="移動販売" data-testid="bus-mobile" className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">🚚 移動販売が来る場所と日時</h3>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                市の資料（{mobile.asOf}）から、運営が写したものです。{mobile.note}
              </p>
              {DAY_ORDER.map((d, di) => {
                const list = mobile.items.filter((it) => dayRank(it.day) === di).sort((a, b) => a.time.padStart(12, '0').localeCompare(b.time.padStart(12, '0')))
                if (!list.length) return null
                return (
                  <details key={d} className="rounded-lg border border-slate-200 dark:border-slate-700">
                    <summary className="min-h-11 cursor-pointer px-3 py-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                      {d}（{list.length}か所）
                    </summary>
                    <ul className="divide-y divide-slate-100 px-3 pb-2 dark:divide-slate-800">
                      {list.map((it) => (
                        <li key={it.op + it.day + it.time + it.place} className="py-2 text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                          <div>
                            <b className="tabular-nums">{it.time}</b> {it.place}
                            {it.day !== d ? <span className="ml-1 text-xs text-slate-500">（{it.day}）</span> : null}
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300">
                            {it.op}
                            <a href={`tel:${it.tel.replace(/[^0-9]/g, '')}`} className="ml-2 font-semibold text-sky-700 underline dark:text-sky-300">
                              📞 {it.tel}
                            </a>
                            {it.lat != null ? (
                              <button
                                type="button"
                                className="ml-2 rounded border border-slate-300 px-2 py-0.5 text-xs font-semibold dark:border-slate-600"
                                onClick={() => {
                                  fitRef.current.touched = true
                                  ref.current?.map.setView([it.lat as number, it.lon as number], 16, { animate: false })
                                  mapEl.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                }}
                              >
                                地図で見る{it.approx ? '（おおよそ）' : ''}
                              </button>
                            ) : (
                              <span className="ml-2 text-amber-700 dark:text-amber-300">地図の位置は確認中</span>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </details>
                )
              })}
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                出典：
                <a href="https://www.city.inzai.lg.jp/0000016245.html" target="_blank" rel="noopener noreferrer" className="mx-1 underline">
                  印西市 社会資源マップ 第4版
                </a>
                ・
                <a href="https://www.city.inzai.lg.jp/0000021841.html" target="_blank" rel="noopener noreferrer" className="mx-1 underline">
                  市のお知らせ（平賀学園台の移動スーパー）
                </a>
                。お宅を1件ずつ回る販売は載せていません。地図の印は、近くのバス停や町の代表点に置いたものが多く、販売の場所そのものではありません。
              </p>
            </section>
          ) : null}

          <section aria-label="路線をえらぶ" className="space-y-1">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">路線をえらぶ（バス会社ごと。会社名を押すと、その会社の路線だけを出します）</div>
            <div className="pb-1">
              <button type="button" className={chip(routeId === 'all')} onClick={() => chooseRoute('all')}>
                すべての路線
              </button>
            </div>
            {groups.map((g) => {
              const key = AGENCY_PREFIX + g.agency
              const on = routeId === key
              return (
                <div key={g.agency} className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-700">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => chooseRoute(on ? 'all' : key)}
                    className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-semibold ${on ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-700 dark:text-slate-200'}`}
                  >
                    <span aria-hidden>🏢</span>
                    <span className="min-w-0 flex-1">{g.agency}</span>
                    <span className="shrink-0 text-xs font-normal opacity-80">{on ? 'この会社だけ表示中' : `${g.routes.length}路線`}</span>
                  </button>
                  {g.routes.every((r) => r.noTimes) ? (
                    <p className="px-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                      線とバス停だけです。時刻表は入れていません（バスの印・乗り継ぎの案にも出ません）。時刻は
                      <a href={KEISEI_TIMETABLE_URL} target="_blank" rel="noopener noreferrer" className="mx-1 font-semibold underline">
                        京成バスの時刻表検索
                      </a>
                      でご確認ください。線とバス停は2024年10月のデータです。
                    </p>
                  ) : null}
                  <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
                    {g.routes.map((r) => (
                      <button key={r.id} type="button" className={`${chip(routeId === r.id)} shrink-0 whitespace-nowrap`} onClick={() => chooseRoute(r.id)}>
                        <span aria-hidden className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: colorOf.get(r.id) }} />
                        {r.name.replace(/^ふれあいバス /, '')}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
            <p className="border-t border-slate-200 pt-2 text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:text-slate-300">
              京成バス千葉セントラル（旧ちばレインボーバス）は、線とバス停だけを出しています。時刻表は、会社からデータの提供と掲載のご協力が得られなかったため、載せていません（2026年12月）。北総循環線など、新しい線はまだ入っていません。
            </p>
          </section>

          <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-200">
            🚌 バスの印は、時刻表から計算した「予測の位置」です。実際の遅れは反映されません。
            {clock?.fixed ? `（確認用：${clock.ymd} ${hm(clock.sec)} の表示）` : ''}
          </p>

          {notice.items.length ? null : notice.status === 'ok' && notice.checkedAt ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">市の公共交通の運行情報：いま出ているお知らせはありません（最終確認 {jstStamp(notice.checkedAt)}）。遅れの情報は出ません。</p>
          ) : null}
          {net ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              データ：{net.sources.map((x) => (x.noTimes ? `${x.publisher}（${x.start.slice(0, 4)}年${Number(x.start.slice(4, 6))}月のデータ・CC BY 4.0）` : `${x.publisher}（${x.start.slice(0, 4)}年${Number(x.start.slice(4, 6))}月${Number(x.start.slice(6, 8))}日からの時刻）`)).join('、')}／バス停の位置：国土数値情報（バス停留所・国土交通省）ほか／道路：© OpenStreetMap contributors／{net.builtAt} 取りこみ
            </p>
          ) : null}
        </div>
      </details>

      {/* 電車の走行位置は事業者のページへのリンクだけ（転載が禁じられているため、位置は取り込まない。2026-12-23 事業主決定A） */}
      <section aria-label="電車の今の位置" className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
        <h3 className="font-semibold">電車の今の位置</h3>
        <a
          href="https://zaisen.tid-keisei.jp/html/zaisen.html"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block py-1 font-semibold text-sky-700 underline dark:text-sky-300"
        >
          🚃 京成線・北総線の列車走行位置を見る ↗
        </a>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          最初は京成本線が出ます。千葉ニュータウン中央・印西牧の原・印旛日本医大の駅は、「路線選択」で「成田スカイアクセス線・北総線」を選んでください。JR成田線は入っていません。
        </p>
      </section>

      {net ? (
        <section aria-label="バス会社の連絡先" className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
          <h3 className="font-semibold">バス会社に聞く</h3>
          <ul className="space-y-1">
            {groups.map((g) => {
              const r = g.routes[0]
              const tel = telShow(r.agencyTel)
              return (
                <li key={g.agency}>
                  {g.agency}
                  {tel ? (
                    <a href={`tel:${tel}`} className="ml-2 font-semibold text-sky-700 underline dark:text-sky-300">
                      📞 {tel}
                    </a>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
