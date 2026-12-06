// しせつマップ（/shisetsu・2026-12-06）の種類と、2つの出典をそろえた1件の形。
// データは scripts/build-shisetsu.py が作る shisetsu-city.ts（印西市オープンデータ）と shisetsu-osm.ts（OpenStreetMap）。
import { SHISETSU_CITY, SHISETSU_CITY_AS_OF } from './shisetsu-city'
import { SHISETSU_OSM } from './shisetsu-osm'

export type ShisetsuSource = 'city' | 'osm'

export type Shisetsu = {
  id: string
  cat: ShisetsuCatKey
  name: string
  addr: string
  tel: string
  lat: number
  lon: number
  sub: string
  src: ShisetsuSource
}

// 並びは画面のアイコンの並び。group で「市の施設」と「まちの便利」に分ける。color は地図の点と丸の線の色
export const SHISETSU_CATS = [
  { key: 'madoguchi', label: '市役所・窓口', short: '窓口', group: 'city', color: '#1d4ed8' },
  { key: 'kosodate', label: '児童館・子育て', short: '子育て', group: 'city', color: '#db2777' },
  { key: 'hoikuen', label: '保育園・こども園', short: '保育園', group: 'city', color: '#ea580c' },
  { key: 'gakudo', label: '学童クラブ', short: '学童', group: 'city', color: '#ca8a04' },
  { key: 'gakko', label: '小・中学校・幼稚園', short: '学校', group: 'city', color: '#0d9488' },
  { key: 'bunka', label: '図書館・公民館・体育館', short: '図書館等', group: 'city', color: '#7c3aed' },
  { key: 'fukushi', label: '保健・福祉', short: '福祉', group: 'city', color: '#be123c' },
  { key: 'bunkazai', label: '文化財', short: '文化財', group: 'city', color: '#92400e' },
  { key: 'churin', label: '駅の駐輪場', short: '駐輪場', group: 'city', color: '#475569' },
  { key: 'park', label: '公園', short: '公園', group: 'town', color: '#15803d' },
  { key: 'conveni', label: 'コンビニ', short: 'コンビニ', group: 'town', color: '#0369a1' },
  { key: 'super', label: 'スーパー', short: 'スーパー', group: 'town', color: '#c2410c' },
  { key: 'atm', label: '郵便局・ATM', short: '郵便・ATM', group: 'town', color: '#b91c1c' },
  { key: 'fuel', label: 'ガソリンスタンド', short: 'ガソリン', group: 'town', color: '#4d7c0f' },
  { key: 'toilet', label: 'トイレ', short: 'トイレ', group: 'town', color: '#0e7490' },
] as const

export type ShisetsuCatKey = (typeof SHISETSU_CATS)[number]['key']

const KEYS = new Set<string>(SHISETSU_CATS.map((c) => c.key))
const isKey = (k: string): k is ShisetsuCatKey => KEYS.has(k)

export const SHISETSU: Shisetsu[] = [
  ...SHISETSU_CITY.flatMap(([cat, name, addr, tel, lat, lon, sub], i): Shisetsu[] =>
    isKey(cat) ? [{ id: `c${i}`, cat, name, addr, tel, lat, lon, sub, src: 'city' }] : [],
  ),
  ...SHISETSU_OSM.flatMap(([cat, name, lat, lon, sub], i): Shisetsu[] =>
    isKey(cat) ? [{ id: `o${i}`, cat, name, addr: '', tel: '', lat, lon, sub, src: 'osm' }] : [],
  ),
]

export const SHISETSU_AS_OF = SHISETSU_CITY_AS_OF

export function shisetsuOf(cat: ShisetsuCatKey): Shisetsu[] {
  return SHISETSU.filter((s) => s.cat === cat).sort((a, b) => a.name.localeCompare(b.name, 'ja'))
}

export function countByCat(): Record<ShisetsuCatKey, number> {
  const out = Object.fromEntries(SHISETSU_CATS.map((c) => [c.key, 0])) as Record<ShisetsuCatKey, number>
  for (const s of SHISETSU) out[s.cat]++
  return out
}
