// 近くの不審者情報のお知らせ（2026-12-08 事業主決定A「公式の新着を見張って、リンクだけを知らせる」）。
// 千葉県警「くらしの安全マップ」が公開している不審者情報の一覧（TSV）を毎日読み、印西市で新しく載った情報の場所から
// 町の中心まで約1.5km以内の町を求める。その町を登録して「近くの不審者情報を受け取る」を入れた会員にだけ知らせる。
// - 知らせるのは「近くで情報が加わった」ことと、県警の地図へのリンクだけ。事案の中身・番地・日時は写さない
//   （ちば安全・安心メールの転載には県警の承諾書が要る。cidao/2026-11-23_防犯マップの検討.md）
// - 県警の地図に載るのは発生からおよそ1か月後（2026-12-08 に一覧で確認：10/6 の発生 → 11/11 に掲載）
import { distanceKm, FLOOD_NEAR_RADIUS_KM, type LatLon } from '@/lib/flood-near'
import { TOWN_CENTERS } from '@/lib/town-centers'

/** 県警の地図（お知らせのリンク先） */
export const POLICE_SAFETY_MAP_URL = 'https://map.police.chiba.dsvc.jp/'
/** 県警の地図が読んでいる不審者情報の一覧 */
export const POLICE_SUSP_TSV_URL = 'https://map.police.chiba.dsvc.jp/data/tsv/susp.tsv'
/** 町の中心から、この距離以内を「近く」とみなす（冠水と同じ） */
export const BOUHAN_NEAR_RADIUS_KM = FLOOD_NEAR_RADIUS_KM
/** 県警の一覧に載ってから、この日数のうちに見つけたものだけ知らせる（古い情報をまとめて鳴らさない） */
export const BOUHAN_FRESH_DAYS = 7
/** 印西市の市区町村コード */
const INZAI_CITY_CODE = '12231'

export type SuspItem = {
  /** 県警の一覧の番号 */
  id: string
  /** 発生地（例：印西市中央南２丁目） */
  address: string
  /** 県警の一覧に載った時刻（日本時間の文字列から作る） */
  registeredAt: Date
}

const DATE_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/

/** 日本時間の「YYYY-MM-DD HH:MM:SS(.ffffff)」を Date にする */
function parseJst(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(s.trim())
  if (!m) return null
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * 県警の TSV から印西市の行だけを取り出す。
 * 列：0 番号／2 発生日時／3 発生地／4 住所コード／…／最後 一覧に載った時刻。説明に区切りが混じる行もあるので、
 * 載った時刻は「後ろから見て最初に日時の形をした列」を使う。
 */
export function parseInzaiSuspTsv(tsv: string): SuspItem[] {
  const out: SuspItem[] = []
  for (const line of tsv.split(/\r?\n/)) {
    if (!line.trim()) continue
    const cols = line.split('\t')
    if (cols.length < 6) continue
    const id = cols[0].trim()
    const address = cols[3].trim()
    const code = cols[4].trim()
    if (!/^\d+$/.test(id)) continue
    if (!code.startsWith(INZAI_CITY_CODE) && !address.startsWith('印西市')) continue
    let registeredAt: Date | null = null
    for (let i = cols.length - 1; i > 4; i--) {
      if (DATE_RE.test(cols[i].trim())) {
        registeredAt = parseJst(cols[i])
        break
      }
    }
    if (!registeredAt) continue
    out.push({ id, address, registeredAt })
  }
  return out
}

/** 一覧に載ってから BOUHAN_FRESH_DAYS 日以内で、まだ見ていないもの */
export function pickFresh(items: SuspItem[], seen: ReadonlySet<string>, now: Date): SuspItem[] {
  const since = now.getTime() - BOUHAN_FRESH_DAYS * 86_400_000
  return items.filter((it) => !seen.has(it.id) && it.registeredAt.getTime() >= since)
}

/** 全角数字を半角にし、「〇丁目」を外した町名（地理院で場所が取れないときの代わりに使う） */
export function baseTownName(address: string): string {
  return address
    .replace(/^印西市/, '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\d+丁目.*$/, '')
    .trim()
}

/**
 * 発生地の座標。国土地理院の住所検索で取り、取れなければ町名の一覧の中心で代用する。どちらも無ければ null。
 */
export async function locateAddress(fetchFn: typeof fetch, address: string): Promise<LatLon | null> {
  try {
    const res = await fetchFn(
      `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(`千葉県${address}`)}`,
      { cache: 'no-store', signal: AbortSignal.timeout(10_000) },
    )
    if (res.ok) {
      const list = (await res.json()) as { geometry?: { coordinates?: [number, number] }; properties?: { title?: string } }[]
      const hit = Array.isArray(list) ? list.find((f) => (f.properties?.title ?? '').includes('印西市')) : undefined
      const c = hit?.geometry?.coordinates
      if (c && Number.isFinite(c[0]) && Number.isFinite(c[1])) return [c[1], c[0]]
    }
  } catch {
    // 地理院が使えないときは町名で代用する
  }
  const center = TOWN_CENTERS[baseTownName(address)]
  return center ?? null
}

/** 地点から、中心が radiusKm 以内にある町名 */
export function townsNear(point: LatLon, radiusKm = BOUHAN_NEAR_RADIUS_KM): string[] {
  return Object.entries(TOWN_CENTERS)
    .filter(([, center]) => distanceKm(point, center) <= radiusKm)
    .map(([town]) => town)
}

/** お知らせの文面（事案の中身・番地・日時は入れない） */
export function bouhanNotice(town: string): { title: string; body: string } {
  return {
    title: `🛡 ${town}の近くで、不審者の情報が県警の地図に加わりました`,
    body: `千葉県警「くらしの安全マップ」に、${town}の中心から約${BOUHAN_NEAR_RADIUS_KM}km以内の不審者の情報が加わりました。くわしくは県警の地図で確かめてください（地図に載るのは、発生からおよそ1か月後です）。`,
  }
}
