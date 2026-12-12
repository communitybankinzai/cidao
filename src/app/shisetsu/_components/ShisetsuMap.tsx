'use client'

// しせつマップ（2026-12-06）。種類を丸いアイコンで1つ選び、地図に色の点で出す。一覧は畳んでおく（画面をすっきりさせるため）。
// 地図は病院マップと同じ Leaflet（CDN）＋国土地理院の標準地図。サーバーの処理は使わない（データは src/lib/shisetsu*.ts）。
// 見た目（2026-12-06 事業主指示・CBI基調）：「市の施設／まちの便利」の切り替え＋横に流せるアイコンの帯で種類を選び、地図を主役にする。
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Backpack,
  Banknote,
  Bike,
  Blocks,
  Baby,
  Car,
  Dumbbell,
  Fuel,
  GraduationCap,
  HandHeart,
  HeartHandshake,
  Hospital,
  Landmark,
  Library,
  ParkingSquare,
  Pill,
  School,
  Scissors,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smile,
  Sprout,
  Store,
  Toilet,
  TreePine,
  Trees,
  Utensils,
  type LucideIcon,
} from 'lucide-react'
import { SHISETSU_CATS, countByCat, moreLabel, shisetsuOf, type Shisetsu, type ShisetsuCatKey, type ShisetsuGroup } from '@/lib/shisetsu'
import { CBI_NAVY } from '@/components/CbiBand'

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
  koban: ShieldCheck,
  iryo: Hospital,
  shika: Smile,
  yakkyoku: Pill,
  kaigo: HandHeart,
  park: Trees,
  gourmet: Utensils,
  conveni: Store,
  super: ShoppingCart,
  chokubai: Sprout,
  kaimono: ShoppingBag,
  biyo: Scissors,
  juku: GraduationCap,
  sports: Dumbbell,
  jisha: TreePine,
  atm: Banknote,
  fuel: Fuel,
  car: Car,
  parking: ParkingSquare,
  toilet: Toilet,
}

const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'
const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'
const TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png'
const CENTER: [number, number] = [35.8, 140.15]

type SMarker = { addTo(m: SMap): SMarker; bindPopup(html: string, o?: object): SMarker; openPopup(): unknown; remove(): void }
type SMap = {
  setView(c: [number, number], z: number): unknown
  invalidateSize(): unknown
  remove(): void
  fitBounds(b: [number, number][], o?: object): unknown
  getBounds(): { contains(c: [number, number]): boolean }
  on(ev: string, fn: () => void): unknown
}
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
      ? `<a href="tel:${digits}" style="display:inline-block;margin-top:4px;padding:6px 10px;border-radius:8px;background:#17324F;color:#fff;font-weight:700;text-decoration:none">📞 ${esc(s.tel)}</a>`
      : ''
  const go = `<a href="${mapsUrl(s)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin:4px 0 0 8px">道順</a>`
  const sub = s.sub ? `<div style="font-size:12px;color:#475569">${esc(s.sub)}</div>` : ''
  const addr = s.addr ? `<div style="font-size:12px;color:#475569">${esc(s.addr)}</div>` : ''
  // くわしく見る先：病院マップ（同じ CiDAO の中）・食レポマップ／お店のホームページ（新しいタブ）
  const more = s.url
    ? `<div style="margin-top:4px"><a href="${esc(s.url)}"${s.url.startsWith('/') ? '' : ' target="_blank" rel="noopener noreferrer"'}>${esc(moreLabel(s))}</a></div>`
    : ''
  const src = `<div style="font-size:10px;color:#94a3b8;margin-top:4px">${esc(s.credit)}</div>`
  return `<div style="min-width:180px;max-width:240px"><div style="font-weight:700;font-size:14px">${esc(s.name)}</div>${sub}${addr}<div>${tel}${go}</div>${more}${src}</div>`
}

export function ShisetsuMap() {
  const [cat, setCat] = useState<ShisetsuCatKey>('park')
  const [mapError, setMapError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const mapEl = useRef<HTMLDivElement>(null)
  const ref = useRef<{ L: SLeaflet; map: SMap; markers: Map<string, SMarker> } | null>(null)
  // 種類を切り替えても、見ている地図の位置はそのまま（全体に合わせるのは最初の1回だけ）
  const placed = useRef(false)
  const pointsRef = useRef<[number, number][]>([])
  // 今の範囲に、選んだ種類の点が1つも入っていない
  const [noneInView, setNoneInView] = useState(false)
  const counts = useMemo(() => countByCat(), [])
  const list = useMemo(() => shisetsuOf(cat), [cat])
  const meta = SHISETSU_CATS.find((c) => c.key === cat)!
  const group = meta.group
  // グループを切り替えたら、そのグループで最後に選んでいた種類に戻す
  const [lastByGroup, setLastByGroup] = useState<Record<ShisetsuGroup, ShisetsuCatKey>>({ city: 'madoguchi', health: 'iryo', town: 'park' })
  function pick(k: ShisetsuCatKey) {
    const g = SHISETSU_CATS.find((c) => c.key === k)!.group
    setLastByGroup((m) => ({ ...m, [g]: k }))
    setCat(k)
  }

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
        map.on('moveend', () => {
          const view = map.getBounds()
          setNoneInView(pointsRef.current.length > 0 && !pointsRef.current.some((p) => view.contains(p)))
        })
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
    pointsRef.current = pts
    // 最初の1回だけ全体に合わせる。あとは種類を切り替えても同じ位置のまま、点だけ入れ替える
    if (!placed.current) {
      placed.current = true
      fitAll()
      return
    }
    const view = r.map.getBounds()
    setNoneInView(pts.length > 0 && !pts.some((p) => view.contains(p)))
  }, [list, ready, meta.color])

  // 選んでいる種類の点がすべて入るように合わせる
  function fitAll() {
    const r = ref.current
    const pts = pointsRef.current
    if (!r) return
    if (pts.length > 1) r.map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 })
    else if (pts.length === 1) r.map.setView(pts[0], 15)
  }

  function showOnMap(s: Shisetsu) {
    const r = ref.current
    if (!r) return
    r.map.setView([s.lat, s.lon], 16)
    r.markers.get(s.id)?.openPopup()
    mapEl.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const groups = [
    { key: 'city', title: '市の施設' },
    { key: 'health', title: '医療・介護' },
    { key: 'town', title: 'まちのお店' },
  ] as const

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div role="tablist" aria-label="さがす範囲" className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-200/70 p-1 dark:bg-slate-800">
          {groups.map((g) => {
            const on = g.key === group
            const n = SHISETSU_CATS.filter((c) => c.group === g.key).reduce((t, c) => t + counts[c.key], 0)
            return (
              <button
                key={g.key}
                type="button"
                role="tab"
                aria-selected={on}
                data-instant="true"
                onClick={() => setCat(lastByGroup[g.key])}
                className={`min-h-11 rounded-xl text-sm font-bold transition ${on ? 'text-white shadow-sm dark:ring-2 dark:ring-sky-400/70' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'}`}
                style={on ? { background: CBI_NAVY } : undefined}
              >
                {g.title}
                <span className={`ml-1 text-xs font-normal ${on ? 'text-white/75' : 'text-slate-500 dark:text-slate-400'}`}>{n}件</span>
              </button>
            )
          })}
        </div>

        <div className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          <ul className="flex w-max gap-2" role="group" aria-label={`${groups.find((g) => g.key === group)!.title}の種類を選ぶ`}>
            {SHISETSU_CATS.filter((c) => c.group === group).map((c) => {
              const Icon = ICONS[c.key]
              const on = c.key === cat
              return (
                <li key={c.key}>
                  <button
                    type="button"
                    data-instant="true"
                    aria-pressed={on}
                    aria-label={`${c.label}（${counts[c.key]}件）`}
                    onClick={() => pick(c.key)}
                    className={`flex min-h-11 items-center gap-1.5 rounded-full border py-1.5 pr-3.5 pl-1.5 text-sm font-semibold whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                      on ? 'border-transparent text-white shadow-sm dark:ring-2 dark:ring-sky-400/70' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                    style={on ? { background: CBI_NAVY } : undefined}
                  >
                    <span aria-hidden className="flex size-8 items-center justify-center rounded-full" style={{ background: c.color, color: '#fff' }}>
                      <Icon className="size-4" strokeWidth={2} />
                    </span>
                    {c.short}
                    <span className={`text-xs font-normal tabular-nums ${on ? 'text-white/75' : 'text-slate-400'}`}>{counts[c.key]}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>

      <div>
        <p className="mb-1.5 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
          <span aria-hidden className="size-3 rounded-full ring-2 ring-white dark:ring-slate-950" style={{ background: meta.color }} />
          {meta.label}
          <span className="text-xs font-normal text-slate-500 dark:text-slate-400">{list.length}件・点を押すとくわしく出ます</span>
        </p>
        {mapError ? (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{mapError}</p>
        ) : (
          // isolate：Leaflet の点（z-index 400 台）が画面下の固定メニューの上に出ないよう、重なり順を地図の中に閉じ込める
          <div className="relative">
            <div ref={mapEl} className="isolate h-[60vh] min-h-80 w-full overflow-hidden rounded-3xl border-4 shadow-sm" style={{ borderColor: CBI_NAVY }} />
            {noneInView && (
              <div className="pointer-events-none absolute inset-x-0 bottom-8 z-10 flex justify-center px-6">
                <button
                  type="button"
                  data-instant="true"
                  onClick={fitAll}
                  className="pointer-events-auto min-h-11 rounded-full px-4 py-2 text-sm font-bold text-white shadow-lg"
                  style={{ background: CBI_NAVY }}
                >
                  この範囲に{meta.label}はありません・全体を見る
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <details className="rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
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
