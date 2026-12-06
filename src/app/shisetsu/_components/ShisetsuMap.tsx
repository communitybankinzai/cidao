'use client'

// しせつマップ（2026-12-06）。種類を丸いアイコンで1つ選び、地図に色の点で出す。一覧は畳んでおく（画面をすっきりさせるため）。
// 地図は病院マップと同じ Leaflet（CDN）＋国土地理院の標準地図。サーバーの処理は使わない（データは src/lib/shisetsu*.ts）。
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Backpack,
  Banknote,
  Bike,
  Blocks,
  Baby,
  Fuel,
  HeartHandshake,
  Landmark,
  Library,
  School,
  ScrollText,
  ShoppingCart,
  Store,
  Toilet,
  Trees,
  type LucideIcon,
} from 'lucide-react'
import { SHISETSU_CATS, countByCat, shisetsuOf, type Shisetsu, type ShisetsuCatKey } from '@/lib/shisetsu'

const ICONS: Record<ShisetsuCatKey, LucideIcon> = {
  madoguchi: Landmark,
  kosodate: Baby,
  hoikuen: Blocks,
  gakudo: Backpack,
  gakko: School,
  bunka: Library,
  fukushi: HeartHandshake,
  bunkazai: ScrollText,
  churin: Bike,
  park: Trees,
  conveni: Store,
  super: ShoppingCart,
  atm: Banknote,
  fuel: Fuel,
  toilet: Toilet,
}

const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'
const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'
const TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png'
const CENTER: [number, number] = [35.8, 140.15]

type SMarker = { addTo(m: SMap): SMarker; bindPopup(html: string, o?: object): SMarker; openPopup(): unknown; remove(): void }
type SMap = { setView(c: [number, number], z: number): unknown; invalidateSize(): unknown; remove(): void; fitBounds(b: [number, number][], o?: object): unknown }
type SLeaflet = {
  map(el: HTMLElement, o?: object): SMap
  tileLayer(url: string, o?: object): { addTo(m: SMap): unknown }
  circleMarker(c: [number, number], o?: object): SMarker
}

let leafletPromise: Promise<SLeaflet> | null = null
function loadLeaflet(): Promise<SLeaflet> {
  const w = window as unknown as { L?: SLeaflet }
  if (w.L) return Promise.resolve(w.L)
  if (leafletPromise) return leafletPromise
  leafletPromise = new Promise<SLeaflet>((resolve, reject) => {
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

function telDigits(tel: string): string {
  return tel.replace(/[^0-9]/g, '')
}

function mapsUrl(s: Shisetsu): string {
  return `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}`
}

function popupHtml(s: Shisetsu): string {
  const digits = telDigits(s.tel)
  const tel =
    digits.length >= 10
      ? `<a href="tel:${digits}" style="display:inline-block;margin-top:4px;padding:6px 10px;border-radius:8px;background:#0369a1;color:#fff;font-weight:700;text-decoration:none">📞 ${esc(s.tel)}</a>`
      : ''
  const go = `<a href="${mapsUrl(s)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin:4px 0 0 8px">道順</a>`
  const sub = s.sub ? `<div style="font-size:12px;color:#475569">${esc(s.sub)}</div>` : ''
  const addr = s.addr ? `<div style="font-size:12px;color:#475569">${esc(s.addr)}</div>` : ''
  const src = `<div style="font-size:10px;color:#94a3b8;margin-top:4px">${s.src === 'city' ? '印西市オープンデータ' : '© OpenStreetMap contributors'}</div>`
  return `<div style="min-width:180px;max-width:240px"><div style="font-weight:700;font-size:14px">${esc(s.name)}</div>${sub}${addr}<div>${tel}${go}</div>${src}</div>`
}

export function ShisetsuMap() {
  const [cat, setCat] = useState<ShisetsuCatKey>('park')
  const [mapError, setMapError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const mapEl = useRef<HTMLDivElement>(null)
  const ref = useRef<{ L: SLeaflet; map: SMap; markers: Map<string, SMarker> } | null>(null)
  const counts = useMemo(() => countByCat(), [])
  const list = useMemo(() => shisetsuOf(cat), [cat])
  const meta = SHISETSU_CATS.find((c) => c.key === cat)!

  useEffect(() => {
    let cancelled = false
    let ro: ResizeObserver | null = null
    loadLeaflet()
      .then((L) => {
        if (cancelled || !mapEl.current) return
        const map = L.map(mapEl.current, { scrollWheelZoom: false })
        map.setView(CENTER, 12)
        L.tileLayer(TILE_URL, {
          maxZoom: 18,
          attribution:
            '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">地理院タイル</a>｜<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>',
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

  // 種類を選び直したら点を置き直す
  useEffect(() => {
    const r = ref.current
    if (!ready || !r) return
    r.markers.forEach((m) => m.remove())
    r.markers.clear()
    const pts: [number, number][] = []
    for (const s of list) {
      const c: [number, number] = [s.lat, s.lon]
      pts.push(c)
      const marker = r.L.circleMarker(c, { radius: 8, color: '#ffffff', weight: 2, fillColor: meta.color, fillOpacity: 0.95 })
      r.markers.set(s.id, marker.addTo(r.map).bindPopup(popupHtml(s), { maxWidth: 260 }))
    }
    if (pts.length > 1) r.map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 })
    else if (pts.length === 1) r.map.setView(pts[0], 15)
  }, [list, ready, meta.color])

  function showOnMap(s: Shisetsu) {
    const r = ref.current
    if (!r) return
    r.map.setView([s.lat, s.lon], 16)
    r.markers.get(s.id)?.openPopup()
    mapEl.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const groups = [
    { key: 'city', title: '市の施設' },
    { key: 'town', title: 'まちの便利' },
  ] as const

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.key} className="space-y-1.5">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{g.title}</p>
          <div className="grid grid-cols-5 gap-1" role="group" aria-label={`${g.title}の種類を選ぶ`}>
            {SHISETSU_CATS.filter((c) => c.group === g.key).map((c) => {
              const Icon = ICONS[c.key]
              const on = c.key === cat
              return (
                <button
                  key={c.key}
                  type="button"
                  data-instant="true"
                  aria-pressed={on}
                  aria-label={`${c.label}（${counts[c.key]}件）`}
                  onClick={() => setCat(c.key)}
                  className="flex flex-col items-center gap-1 rounded-xl py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
                >
                  <span
                    className="flex size-11 items-center justify-center rounded-full border-[1.5px] transition"
                    style={on ? { background: c.color, borderColor: c.color, color: '#fff' } : { borderColor: c.color, color: c.color }}
                  >
                    <Icon aria-hidden className="size-5" strokeWidth={1.75} />
                  </span>
                  <span className={`text-[11px] leading-tight ${on ? 'font-bold text-slate-900 dark:text-slate-50' : 'text-slate-600 dark:text-slate-300'}`}>{c.short}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}

      <div>
        <p className="mb-1.5 text-sm font-bold text-slate-900 dark:text-slate-50">
          {meta.label}
          <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">{list.length}件・点を押すとくわしく出ます</span>
        </p>
        {mapError ? (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{mapError}</p>
        ) : (
          // isolate：Leaflet の点（z-index 400 台）が画面下の固定メニューの上に出ないよう、重なり順を地図の中に閉じ込める
          <div ref={mapEl} className="isolate h-[55vh] min-h-72 w-full overflow-hidden rounded-xl border border-slate-300 dark:border-slate-700" />
        )}
      </div>

      <details className="rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold text-slate-800 dark:text-slate-100">一覧で見る（{list.length}件）</summary>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {list.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <button type="button" data-instant="true" onClick={() => showOnMap(s)} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{s.name}</span>
                <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{[s.sub, s.addr].filter(Boolean).join('・')}</span>
              </button>
              {telDigits(s.tel).length >= 10 ? (
                <a href={`tel:${telDigits(s.tel)}`} className="shrink-0 rounded-lg border border-slate-300 px-2 py-1 text-xs text-sky-700 dark:border-slate-700 dark:text-sky-300">
                  📞 電話
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}
