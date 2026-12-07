'use client'

// 防犯マップの地図（2026-12-07）。「盗難（町ごとの件数）」と「人身事故（起きた地点）」を切り替えて出す。
// 地図は施設マップ・病院マップと同じ Leaflet（CDN）＋国土地理院の標準地図。サーバーの処理は使わない（データは src/lib/bouhan-data.ts）。
// 不審者情報は載せない（県警の公式の地図へ案内する）。点が無い場所を「安全」と読まれないよう、地図の上に注意を出す。
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bike, Car, Footprints, KeyRound, TriangleAlert } from 'lucide-react'
import { CBI_NAVY } from '@/components/CbiBand'
import {
  ACCIDENT_YEARS,
  THEFT_KINDS,
  THEFT_YEARS,
  WHO_COLOR,
  WHO_LABEL,
  accidentsOf,
  spanLabel,
  theftByTown,
  type Span,
  type TheftKind,
  type Who,
} from '@/lib/bouhan'

const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'
const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'
const TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png'
const CENTER: [number, number] = [35.8, 140.15]
const THEFT_COLOR = '#7c3aed'

type BMarker = { addTo(m: BMap): BMarker; bindPopup(html: string, o?: object): BMarker; remove(): void }
type BMap = { setView(c: [number, number], z: number): unknown; invalidateSize(): unknown; remove(): void; fitBounds(b: [number, number][], o?: object): unknown }
type BLeaflet = {
  map(el: HTMLElement, o?: object): BMap
  tileLayer(url: string, o?: object): { addTo(m: BMap): unknown }
  circleMarker(c: [number, number], o?: object): BMarker
}

let leafletPromise: Promise<BLeaflet> | null = null
function loadLeaflet(): Promise<BLeaflet> {
  const w = window as unknown as { L?: BLeaflet }
  if (w.L) return Promise.resolve(w.L)
  if (leafletPromise) return leafletPromise
  leafletPromise = new Promise<BLeaflet>((resolve, reject) => {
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

type Mode = 'theft' | 'accident'

function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      data-instant="true"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={`flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
        on ? 'border-transparent text-white shadow-sm dark:ring-2 dark:ring-sky-400/70' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
      }`}
      style={on ? { background: CBI_NAVY } : undefined}
    >
      {children}
    </button>
  )
}

export function BouhanMap() {
  const [mode, setMode] = useState<Mode>('accident')
  const [span, setSpan] = useState<Span>('latest')
  const [kind, setKind] = useState<TheftKind | 'all'>('all')
  const [who, setWho] = useState<Who | 'all'>('all')
  const [mapError, setMapError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const mapEl = useRef<HTMLDivElement>(null)
  const ref = useRef<{ L: BLeaflet; map: BMap; markers: BMarker[] } | null>(null)

  const towns = useMemo(() => theftByTown(span, kind), [span, kind])
  const accidents = useMemo(() => accidentsOf(span, who), [span, who])
  const theftSum = towns.reduce((t, x) => t + x.total, 0)
  const years = mode === 'theft' ? THEFT_YEARS : ACCIDENT_YEARS

  useEffect(() => {
    let cancelled = false
    let ro: ResizeObserver | null = null
    loadLeaflet()
      .then((L) => {
        if (cancelled || !mapEl.current) return
        // preferCanvas：事故の点が多い（7年で約1,500）ので、点を絵として描いて軽くする
        const map = L.map(mapEl.current, { scrollWheelZoom: false, preferCanvas: true })
        map.setView(CENTER, 12)
        L.tileLayer(TILE_URL, {
          maxZoom: 18,
          attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">地理院タイル</a>',
        }).addTo(map)
        ref.current = { L, map, markers: [] }
        ro = new ResizeObserver(() => map.invalidateSize())
        ro.observe(mapEl.current)
        setReady(true)
      })
      .catch(() => {
        if (!cancelled) setMapError('地図を読み込めませんでした。少し待ってから開き直してください。')
      })
    return () => {
      cancelled = true
      ro?.disconnect()
      ref.current?.map.remove()
      ref.current = null
    }
  }, [])

  // 選び直したら点を置き直す
  useEffect(() => {
    const r = ref.current
    if (!ready || !r) return
    r.markers.forEach((m) => m.remove())
    r.markers = []
    const pts: [number, number][] = []
    if (mode === 'theft') {
      const max = Math.max(1, ...towns.map((t) => t.total))
      for (const t of towns) {
        const c: [number, number] = [t.lat, t.lon]
        pts.push(c)
        const radius = 6 + 20 * Math.sqrt(t.total / max)
        const rows = t.byKind.map((x) => `<tr><td style="padding-right:8px">${esc(x.kind)}</td><td style="text-align:right">${x.n}件</td></tr>`).join('')
        const html = `<div style="min-width:170px"><div style="font-weight:700;font-size:14px">${esc(t.town)}</div><div style="font-size:12px;color:#475569">${esc(spanLabel(THEFT_YEARS, span))}・あわせて ${t.byKind.reduce((s, x) => s + x.n, 0)}件</div><table style="font-size:12px;margin-top:4px">${rows}</table><div style="font-size:10px;color:#94a3b8;margin-top:4px">千葉県警 犯罪オープンデータ（町ごとに数えたもの）</div></div>`
        r.markers.push(
          r.L.circleMarker(c, { radius, color: '#ffffff', weight: 1.5, fillColor: THEFT_COLOR, fillOpacity: 0.55 }).addTo(r.map).bindPopup(html, { maxWidth: 240 }),
        )
      }
    } else {
      for (const a of accidents) {
        const c: [number, number] = [a.lat, a.lon]
        pts.push(c)
        const html = `<div style="min-width:150px"><div style="font-weight:700;font-size:14px">${a.year}年${a.month}月・${a.hour}時台</div><div style="font-size:12px;color:#475569">${esc(WHO_LABEL[a.who])}がかかわる事故・${a.dead ? '亡くなった方がいる事故' : 'けが人が出た事故'}</div><div style="font-size:10px;color:#94a3b8;margin-top:4px">警察庁 交通事故統計オープンデータ</div></div>`
        r.markers.push(
          r.L.circleMarker(c, { radius: a.dead ? 7 : 5, color: a.dead ? '#0f172a' : '#ffffff', weight: a.dead ? 2.5 : 1, fillColor: WHO_COLOR[a.who], fillOpacity: 0.85 })
            .addTo(r.map)
            .bindPopup(html, { maxWidth: 220 }),
        )
      }
    }
    if (pts.length > 1) r.map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 })
  }, [ready, mode, towns, accidents, span])

  const whoIcons: Record<Who, typeof Footprints> = { 0: Footprints, 1: Bike, 2: Car }

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="地図に出すもの" className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-200/70 p-1 dark:bg-slate-800">
        {(
          [
            { key: 'accident', title: '人身事故の地点', Icon: TriangleAlert },
            { key: 'theft', title: '盗難（町ごと）', Icon: KeyRound },
          ] as const
        ).map(({ key, title, Icon }) => {
          const on = key === mode
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={on}
              data-instant="true"
              onClick={() => setMode(key)}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-bold transition ${on ? 'text-white shadow-sm dark:ring-2 dark:ring-sky-400/70' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'}`}
              style={on ? { background: CBI_NAVY } : undefined}
            >
              <Icon aria-hidden className="size-4" />
              {title}
            </button>
          )
        })}
      </div>

      <div className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        <div className="flex w-max gap-2" role="group" aria-label="期間と種類">
          <Chip on={span === 'latest'} onClick={() => setSpan('latest')}>
            {spanLabel(years, 'latest')}
          </Chip>
          <Chip on={span === 'all'} onClick={() => setSpan('all')}>
            {spanLabel(years, 'all')}
          </Chip>
          <span aria-hidden className="mx-1 w-px self-stretch bg-slate-300 dark:bg-slate-700" />
          {mode === 'theft' ? (
            <>
              <Chip on={kind === 'all'} onClick={() => setKind('all')}>
                ぜんぶ
              </Chip>
              {THEFT_KINDS.filter((k) => k !== 'ひったくり').map((k) => (
                <Chip key={k} on={kind === k} onClick={() => setKind(k)}>
                  {k}
                </Chip>
              ))}
            </>
          ) : (
            <>
              <Chip on={who === 'all'} onClick={() => setWho('all')}>
                ぜんぶ
              </Chip>
              {([0, 1, 2] as Who[]).map((w) => {
                const Icon = whoIcons[w]
                return (
                  <Chip key={w} on={who === w} onClick={() => setWho(w)} label={`${WHO_LABEL[w]}がかかわる事故`}>
                    <span aria-hidden className="size-3 rounded-full" style={{ background: WHO_COLOR[w] }} />
                    <Icon aria-hidden className="size-4" />
                    {WHO_LABEL[w]}
                  </Chip>
                )
              })}
            </>
          )}
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-sm font-bold text-slate-900 dark:text-slate-50">
          {mode === 'theft' ? (
            <>
              盗難 {theftSum}件
              <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">
                {spanLabel(THEFT_YEARS, span)}・{towns.length}町・丸が大きいほど多い
              </span>
            </>
          ) : (
            <>
              人身事故 {accidents.length}件
              <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">
                {spanLabel(ACCIDENT_YEARS, span)}・黒いふちは亡くなった方がいる事故
              </span>
            </>
          )}
        </p>
        <p className="mb-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          点や丸が無い場所が「安全」という意味ではありません。届け出のあったものだけを、警察の公開データから載せています。
        </p>
        {mapError ? (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{mapError}</p>
        ) : (
          // isolate：Leaflet の点（z-index 400 台）が画面下の固定メニューの上に出ないよう、重なり順を地図の中に閉じ込める
          <div ref={mapEl} className="isolate h-[60vh] min-h-80 w-full overflow-hidden rounded-3xl border-4 shadow-sm" style={{ borderColor: CBI_NAVY }} />
        )}
      </div>

      {mode === 'theft' ? (
        <details className="rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold text-slate-800 dark:text-slate-100">多い町の順に見る（{towns.length}町）</summary>
          <ol className="divide-y divide-slate-100 dark:divide-slate-800">
            {towns.slice(0, 30).map((t, i) => (
              <li key={t.town} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate text-slate-900 dark:text-slate-100">
                  <span className="mr-2 text-xs text-slate-400 tabular-nums">{i + 1}</span>
                  {t.town}
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-slate-700 dark:text-slate-200">{t.total}件</span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  )
}
