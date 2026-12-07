// 施設マップ（/shisetsu・2026-12-06・2026-12-07 に種類と出典を広げた）の種類と、出典をそろえた1件の形。
// データは scripts/build-shisetsu.py が作る shisetsu-city.ts（印西市オープンデータ）・shisetsu-osm.ts（OpenStreetMap）・
// shisetsu-poi.ts（OpenPOI API）・shisetsu-food.ts（食レポマップのお店）と、病院マップの hospitals.ts。
import { GOURMET_MAP_URL } from './cbi-site-urls'
import { HOSPITALS } from './hospitals'
import { SHISETSU_CITY, SHISETSU_CITY_AS_OF } from './shisetsu-city'
import { SHISETSU_FOOD } from './shisetsu-food'
import { SHISETSU_OSM } from './shisetsu-osm'
import { SHISETSU_POI, SHISETSU_POI_ATTR } from './shisetsu-poi'

export type ShisetsuSource = 'city' | 'osm' | 'poi' | 'food' | 'hosp'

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
  /** くわしく見る先（病院マップ・食レポマップ・お店のホームページ）。無いときは空 */
  url: string
  /** 点を押したときに出す出典の一行 */
  credit: string
}

export type ShisetsuGroup = 'city' | 'health' | 'town'

// 並びは画面のアイコンの並び。group で「市の施設」「医療・介護」「まちのお店」に分ける。color は地図の点と丸の線の色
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
  { key: 'koban', label: '交番・消防', short: '交番・消防', group: 'city', color: '#1e3a8a' },
  { key: 'iryo', label: '病院・診療所', short: '病院', group: 'health', color: '#dc2626' },
  { key: 'shika', label: '歯科', short: '歯科', group: 'health', color: '#0891b2' },
  { key: 'yakkyoku', label: '薬局・ドラッグストア', short: '薬局', group: 'health', color: '#16a34a' },
  { key: 'kaigo', label: '介護の事業所', short: '介護', group: 'health', color: '#9333ea' },
  { key: 'park', label: '公園', short: '公園', group: 'town', color: '#15803d' },
  { key: 'gourmet', label: '飲食店', short: '飲食', group: 'town', color: '#e11d48' },
  { key: 'conveni', label: 'コンビニ', short: 'コンビニ', group: 'town', color: '#0369a1' },
  { key: 'super', label: 'スーパー', short: 'スーパー', group: 'town', color: '#c2410c' },
  { key: 'chokubai', label: '直売所・農園', short: '直売所', group: 'town', color: '#65a30d' },
  { key: 'kaimono', label: '買い物（そのほかのお店）', short: '買い物', group: 'town', color: '#a16207' },
  { key: 'biyo', label: '美容・理容', short: '美容', group: 'town', color: '#c026d3' },
  { key: 'juku', label: '塾・習い事', short: '習い事', group: 'town', color: '#4f46e5' },
  { key: 'sports', label: 'スポーツ・ジム', short: 'スポーツ', group: 'town', color: '#0f766e' },
  { key: 'jisha', label: '寺・神社・教会', short: '寺社', group: 'town', color: '#78350f' },
  { key: 'atm', label: '銀行・郵便局・ATM', short: '銀行・郵便', group: 'town', color: '#b91c1c' },
  { key: 'fuel', label: 'ガソリンスタンド', short: 'ガソリン', group: 'town', color: '#4d7c0f' },
  { key: 'car', label: '車・バイク・自転車の店', short: '車', group: 'town', color: '#334155' },
  { key: 'parking', label: '駐車場', short: '駐車場', group: 'town', color: '#64748b' },
  { key: 'toilet', label: 'トイレ', short: 'トイレ', group: 'town', color: '#0e7490' },
] as const satisfies readonly { key: string; label: string; short: string; group: ShisetsuGroup; color: string }[]

export type ShisetsuCatKey = (typeof SHISETSU_CATS)[number]['key']

const KEYS = new Set<string>(SHISETSU_CATS.map((c) => c.key))
const isKey = (k: string): k is ShisetsuCatKey => KEYS.has(k)

const CREDIT = {
  city: '印西市オープンデータ',
  osm: '© OpenStreetMap contributors',
  food: 'CBI 食レポマップ（© OpenStreetMap contributors ほか）',
  hosp: '病院マップ（印西市・厚生労働省の資料）',
}

export const SHISETSU: Shisetsu[] = [
  ...SHISETSU_CITY.flatMap(([cat, name, addr, tel, lat, lon, sub], i): Shisetsu[] =>
    isKey(cat) ? [{ id: `c${i}`, cat, name, addr, tel, lat, lon, sub, src: 'city', url: '', credit: CREDIT.city }] : [],
  ),
  ...SHISETSU_OSM.flatMap(([cat, name, lat, lon, sub], i): Shisetsu[] =>
    isKey(cat) ? [{ id: `o${i}`, cat, name, addr: '', tel: '', lat, lon, sub, src: 'osm', url: '', credit: CREDIT.osm }] : [],
  ),
  ...SHISETSU_POI.flatMap(([cat, name, addr, lat, lon, url, a], i): Shisetsu[] =>
    isKey(cat)
      ? [{ id: `p${i}`, cat, name, addr, tel: '', lat, lon, sub: '', src: 'poi', url, credit: `OpenPOI API：${(SHISETSU_POI_ATTR[a] ?? '').split('｜')[0]}` }]
      : [],
  ),
  ...SHISETSU_FOOD.map(([name, lat, lon, kind], i): Shisetsu => ({
    id: `f${i}`,
    cat: 'gourmet',
    name,
    addr: '',
    tel: '',
    lat,
    lon,
    sub: kind,
    src: 'food',
    url: GOURMET_MAP_URL,
    credit: CREDIT.food,
  })),
  ...HOSPITALS.map(
    (h): Shisetsu => ({
      id: `h${h.id}`,
      cat: h.kind === '歯科' ? 'shika' : 'iryo',
      name: h.name,
      addr: [h.addr, h.bld].filter(Boolean).join(' '),
      tel: h.tel,
      lat: h.lat,
      lon: h.lon,
      sub: h.dept.slice(0, 4).join('・') + (h.approx ? '（位置はおおよそ）' : ''),
      src: 'hosp',
      url: '/hospitals',
      credit: CREDIT.hosp,
    }),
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

/** くわしく見る先の文言（点を押したときのリンク） */
export function moreLabel(s: Shisetsu): string {
  if (s.src === 'hosp') return '病院マップで診療科・土日を見る'
  if (s.src === 'food') return '食レポマップで見る'
  return 'ホームページ'
}
