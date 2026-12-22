// SNS巡回の候補（disaster_sns_candidates）から、AI（Claude Haiku）で「通れた／通れない／解除」と場所を読み取り、
// 座標を付けて disaster_sns_road_reports に保存する。未確認情報として地図に出す前提（2026-09-25 事業主決定A）。
//
// 正規表現だけの判定は、台風25号の実データ389件で場所が決まった投稿が0件・「解除された」を「通れない」と誤判定したため、
// 文と添付写真の読み取りは AI に任せ、座標は場所の名前から「橋辞書 → OpenStreetMap Nominatim → 国土地理院 住所検索 → 名前の断片」の順に決める
// （AI が答える座標は使わない・2026-09-25 見直し。詳細は locateRoadReport）。
// 一般公開は confidence=high だけ。名前の断片で決めたときは medium までに抑える（運営パネルにだけ出る）。
import Anthropic from '@anthropic-ai/sdk'
import type { SupabaseClient } from '@supabase/supabase-js'
import places from './disaster-sns-road-places.json'
import road464 from './disaster-sns-road-464.json'
import { notifyFloodRoadAdded } from './disaster-notify'

export const SNS_ROAD_MODEL = 'claude-haiku-4-5'
export const SNS_ROAD_EVENT_START = '2026-09-20T00:00:00+09:00'
// 巡回のたびに AI へ掛ける候補の範囲（日数）。古い候補は読んでも地図の「直近24時間」に出ないので読まない
export const SNS_ROAD_RECENT_DAYS = 14
export const SNS_ROAD_TABLE = 'disaster_sns_road_reports'
export const SNS_ROAD_SCAN_TABLE = 'disaster_sns_road_scans'
// 地図の範囲（防災MAPと同じ）。この外の座標は捨てる
const AREA = { south: 35.72, north: 35.92, west: 140.03, east: 140.34 }
// AI に渡す前の粗いふるい。通行に触れていない投稿（避難所・停電など）に AI 費用を掛けない。
// 2026-09-28 平時にも使うため、工事・事故・道路の傷みの言葉を足した（事業主決定：道路・交通の困りごと）
const ROAD_WORDS = /通れ|通行|冠水|水没|開通|封鎖|迂回|う回|橋|国道|道路|道が|アンダーパス|渋滞|抜けられ|工事|事故|規制|片側|車線|陥没|段差|倒木|落下物|凍結|凍って|凍り|アイスバーン|スリップ|路面|積雪|圧雪|雪道/

// caution＝通れるが支障あり（片側交互通行・車線規制・渋滞・陥没・落下物など）。2026-09-28 平時のために追加
export type RoadKind = 'passed' | 'blocked' | 'cleared' | 'caution'
// 通行に支障が出た理由。空文字は不明（台風25号の分は読み取っていない）
// ice＝路面の凍結・積雪（2026-12-22 雪の日に追加。凍結だけを取り出して別の画面に分けられるよう、理由の1つとして持つ）
export type RoadCause = 'flood' | 'construction' | 'accident' | 'fallen_tree' | 'damage' | 'congestion' | 'ice' | 'other' | ''
export const ROAD_CAUSES: RoadCause[] = ['flood', 'construction', 'accident', 'fallen_tree', 'damage', 'congestion', 'ice', 'other', '']
export type Confidence = 'high' | 'medium' | 'low'

type Candidate = {
  id: string
  platform: string
  permalink: string
  body_text: string
  posted_at: string
  review_status?: string | null
  raw_payload?: Record<string, unknown> | null
}

type Extraction = {
  is_road_report: boolean
  kind: RoadKind | 'unknown'
  cause: RoadCause
  location_text: string
  location_kind: 'bridge' | 'station' | 'road' | 'town' | 'facility' | 'other' | ''
  image_findings: string
  location_source: 'text' | 'image' | 'both' | ''
  section_from: string
  section_to: string
  observed_at: string | null
  confidence: Confidence
  summary: string
  quote: string
  reason: string
}

export type SnsRoadReport = {
  id: string
  kind: RoadKind
  cause: RoadCause
  lat: number
  lng: number
  locationName: string
  locationBasis: string
  observedAt: string | null
  postedAt: string
  sourceUrl: string
  platform: string
  sourceLabel: string   // 運営が管理画面に貼った情報の出どころ（X・ニュース など）。巡回で拾った投稿は空
  confidence: Confidence
  summary: string
  quote: string
  hidden: boolean
  imageNote: string
  embedUrl: string
  unlocated: boolean
  path: Array<[number, number]> | null
  sectionLabel: string
}

// 読み直しで場所が決まらず自動で伏せた点の印（location_basis の先頭）
export const UNLOCATED_BASIS = '場所を特定できず'
// 運営が地図で置き直した点の印（location_basis の先頭）。読み直しても場所を変えない
export const MOVED_BASIS = '運営が地図で指定'

export function inArea(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east
}

export function looksLikeRoadPost(text: string) {
  return ROAD_WORDS.test(String(text || '').normalize('NFKC'))
}

// 「〜付近」「〜あたり」「〜前」などを外し、地名検索に掛ける芯の部分だけ残す
export function coreLocationName(text: string) {
  return String(text || '').normalize('NFKC').replace(/\s+/g, '')
    .replace(/(の)?(付近|あたり|辺り|周辺|近く|手前|前|方面|方向|入口|出口|交差点|付け根|ところ|所|あと|側)$/u, '')
    .replace(/^(印西市|成田市|白井市|佐倉市|栄町|千葉県)/u, '')
}

const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    is_road_report: { type: 'boolean', description: '投稿者自身が、特定の道・橋・場所の通行の状態（通れた／通れない／解除された／通れるが支障がある）を伝えているか' },
    kind: { type: 'string', enum: ['passed', 'blocked', 'cleared', 'caution', 'unknown'], description: 'passed=通れた・通行可能、blocked=通れない・通行止め・冠水で不通、cleared=通行止めの解除・開通、caution=通れるが支障あり（片側交互通行・車線規制・渋滞・陥没や段差・落下物・事故処理中で徐行など）、unknown=判断できない' },
    cause: { type: 'string', enum: ['flood', 'construction', 'accident', 'fallen_tree', 'damage', 'congestion', 'ice', 'other', ''], description: '支障の理由。flood=冠水・浸水、construction=工事、accident=事故、fallen_tree=倒木・落下物、damage=陥没・段差・穴など道路の傷み、congestion=渋滞、ice=路面の凍結・積雪・スリップ、other=その他、空文字=本文から分からない。passed で理由が無いときも空文字' },
    location_text: { type: 'string', description: '投稿に書かれた場所の名前（例：舟戸大橋、成田湯川駅付近、国道464号 台方〜北須賀）。1か所に特定できないときは空文字' },
    location_kind: { type: 'string', enum: ['bridge', 'station', 'road', 'town', 'facility', 'other', ''] },
    image_findings: { type: 'string', description: '添付写真から読み取れた場所の手掛かり（看板・駅名標・橋の名板・店名など、写っている文字）と状況（冠水・通行止めの柵など）。写真が無い・手掛かりが無いときは空文字。推測で地名を足さない' },
    location_source: { type: 'string', enum: ['text', 'image', 'both', ''], description: 'location_text の根拠。本文だけ=text、写真に写った文字だけ=image、両方=both、場所なし=空' },
    section_from: { type: 'string', description: '「AからBまで」「A〜B」のような区間のとき、始まりの地点名（交差点・駅・インター・町名。道路名は付けない）。区間でなければ空文字' },
    section_to: { type: 'string', description: '区間の終わりの地点名。区間でなければ空文字' },
    observed_at: { type: ['string', 'null'], description: '投稿者がその状況を見た日時（ISO 8601・日本時間 +09:00）。本文に時刻や「今」「昨日18時」などの手掛かりがあるときだけ。無ければ null。投稿時刻で埋めない' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'], description: 'high=特定の1か所と状態が本文にはっきり書かれ、投稿者自身の見聞。medium=場所が地区・町名程度、または人づて・公式発表の転記。low=推測や曖昧' },
    summary: { type: 'string', description: '地図の吹き出しに出す1文（40字以内・敬体不要・例：国道464号の台方〜北須賀が冠水で通行止め）' },
    quote: { type: 'string', description: '判断の根拠になった本文の一節（そのまま・80字以内）' },
    reason: { type: 'string', description: '判定理由（短く）' },
  },
  required: ['is_road_report', 'kind', 'cause', 'location_text', 'location_kind', 'image_findings', 'location_source', 'section_from', 'section_to', 'observed_at', 'confidence', 'summary', 'quote', 'reason'],
  additionalProperties: false,
} as const

const SYSTEM_PROMPT = `あなたは千葉県印西市とその周辺（成田市・白井市・佐倉市・栄町）の防災マップの係です。
SNSの投稿1件を読み、「特定の道・橋・場所が 通れた／通れない／通行止めが解除された／通れるが支障がある」という通行情報と、その理由を取り出します。
大雨などの災害のときだけでなく、ふだんの工事・事故・渋滞・倒木・道路の傷み（陥没・段差・穴）も対象です。

判断の決まり：
- 投稿者自身が見聞きした、または明確に伝えている通行の状態だけを通行情報とする。
- 「通行止めが解除された」「開通した」「通れるようになった」は cleared。過去形の「通行止めだった」は現在の状態ではないので、解除や開通の文脈なら cleared、そうでなければ unknown。
- 疑問・推測（〜かも、〜らしい、〜そう）、他人への質問、ニュース記事の丸ごと転載、「多くの道が通行止め」のように場所が1か所に定まらないものは、location_text を空にする（is_road_report は内容に従う）。
- 片側交互通行・車線規制・渋滞・事故処理中で徐行・陥没や段差・落下物など、通れるが気を付ける必要があるものは caution。工事や事故でも通行止めなら blocked。
- 理由（cause）は本文や写真にはっきり書かれているものだけを選ぶ。分からなければ空文字。
- 路面の凍結・積雪・スリップは cause=ice。「橋の上が凍っている」「一部凍結あり」は caution、「凍結なし」「問題なし」とはっきり書かれた道は passed で cause=ice。凍結でスリップ事故が起きているときも ice を選ぶ。
- 媒体が line_openchat（LINEオープンチャット）の書き込みも、ほかのSNSの投稿と同じ決まりで読む。「〜より転載」と書かれたものは人づてなので confidence を medium 以下にする。
- 媒体が web（運営が管理画面に貼った、X・Facebook・ニュースなどネットで見かけた書き込みや記事）も同じ決まりで読む。報道や役所の発表を写したものは、場所がはっきりしていれば high にしてよい。
- イベントの交通規制の予告、渋滞の一般論、ニュース記事の丸ごと転載は、場所と時間が特定できなければ location_text を空にする。
- 「〜から〜まで通行止め」のような区間は、区間の代表となる場所を location_text にし、summary に区間を書く。
- location_text を道路名だけ（「国道464号」など）にしない。本文に駅・橋・交差点・施設・町名が出てくれば、道路名に添えて必ず含める（例：「国道464号 成田湯川駅付近」「北千葉道路 北須賀交差点」）。
- 場所の名前は本文に書かれた表記を使い、市名は付けない（例：舟戸大橋、成田湯川駅、はなのき台、中平橋）。
- 写真が添付されていたら必ず見る。看板・駅名標・橋の名板・交差点名の標識・店名など、写っている文字は場所の手掛かりとして image_findings に書き写す。
- 本文の場所が「国道464号」「印旛沼周辺」のように広いとき、写真の文字でもっと狭い場所（駅・橋・交差点・施設）が分かれば、それを location_text にする。
- 写真の文字が本文の場所と食い違うときは本文を優先し、reason に食い違いを書く。写真の風景だけから地名を推測してはいけない（文字として写っているものだけ）。
- 座標は答えない。場所の名前だけを答える。
- observed_at は本文に時刻や「今」「先ほど」「昨日の18時」などの手掛かりがあるときだけ、参考の投稿時刻から計算して ISO 8601（+09:00）で答える。無ければ null。
- 印西市周辺と関係ない地域の話なら is_road_report=false。`

// ワークスペースの扱い（2026-09-25）：
// 手元のキーは「anthropic-workspace-id ヘッダーが必須」と 400 を返すが、本番（Vercel）のキーはヘッダー無しで通り、
// 逆にヘッダーを付けると「Workspace not found」404 になった（キーの組織が違う）。
// そのため既定はヘッダー無しで呼び、「指定必須」と言われたときだけ付けて1回やり直す。
// ID は秘密ではないので既定値を置く。環境変数に区画ID（681a0d59-…）が入っていた事故があるため wrkspc_ で始まる値だけ採用する
const DEFAULT_WORKSPACE_ID = 'wrkspc_01Draz5nuRYPiaBxzHMbh5Gu'
function workspaceId() {
  const configured = (process.env.ANTHROPIC_WORKSPACE_ID ?? '').trim()
  return /^wrkspc_[A-Za-z0-9]+$/.test(configured) ? configured : DEFAULT_WORKSPACE_ID
}
export function anthropicClient(withWorkspace = false) {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured')
  return new Anthropic({ apiKey, defaultHeaders: withWorkspace ? { 'anthropic-workspace-id': workspaceId() } : undefined })
}
export function needsWorkspaceHeader(error: unknown) {
  return error instanceof Anthropic.APIError && error.status === 400 && /anthropic-workspace-id/.test(error.message)
}

// 投稿に添付された写真のアドレス（最大2枚）。Instagram は写真・複数枚の1枚目（media_url）、Bluesky は画像の fullsize。
// 動画（Instagram のリール）は media_url が動画なので使わない。Bluesky のリンクカードの画像は記事の画像で現地の写真ではないので使わない
export function mediaImageUrls(candidate: Pick<Candidate, 'platform' | 'raw_payload'>): string[] {
  const raw = (candidate.raw_payload || {}) as Record<string, unknown>
  if (candidate.platform === 'instagram') {
    const type = String(raw.media_type || '')
    return (type === 'IMAGE' || type === 'CAROUSEL_ALBUM') && typeof raw.media_url === 'string' ? [raw.media_url] : []
  }
  if (candidate.platform === 'bluesky') {
    const embed = (raw.embed || {}) as { images?: Array<{ fullsize?: string }>; media?: { images?: Array<{ fullsize?: string }> } }
    const images = embed.images ?? embed.media?.images ?? []
    return images.map((image) => image.fullsize || '').filter((u) => /^https:\/\/cdn\.bsky\.app\//.test(u)).slice(0, 2)
  }
  return []
}

// 公式の埋め込み表示のアドレス（2026-09-25 事業主決定：写真は転載せず、投稿者が消せば地図からも消える公式の埋め込みで出す）
export function embedUrlOf(candidate: Pick<Candidate, 'platform' | 'permalink' | 'raw_payload'>): string {
  const raw = (candidate.raw_payload || {}) as Record<string, unknown>
  if (candidate.platform === 'instagram') {
    const m = String(candidate.permalink || '').match(/^https:\/\/www\.instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/)
    return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed/` : ''
  }
  if (candidate.platform === 'bluesky') {
    const m = String(raw.uri || '').match(/^at:\/\/(did:[a-z0-9:._-]+)\/app\.bsky\.feed\.post\/([A-Za-z0-9]+)$/i)
    return m ? `https://embed.bsky.app/embed/${m[1]}/app.bsky.feed.post/${m[2]}` : ''
  }
  return ''
}

type ImageBlock = { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; data: string } }
// 画像は自前で取ってから base64 で渡す（Instagram の CDN は署名付きで、Anthropic 側からの取得が通らないことがある）。取れなければ本文だけで判定する
async function loadImages(urls: string[], fetcher: typeof fetch): Promise<ImageBlock[]> {
  const blocks: ImageBlock[] = []
  for (const url of urls) {
    try {
      const response = await fetcher(url)
      if (!response.ok) continue
      const type = (response.headers.get('content-type') || '').split(';')[0].trim()
      if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(type)) continue
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length > 4.5 * 1024 * 1024) continue
      blocks.push({ type: 'image', source: { type: 'base64', media_type: type as ImageBlock['source']['media_type'], data: buffer.toString('base64') } })
    } catch { /* 期限切れのアドレスなど。本文だけで続ける */ }
  }
  return blocks
}

// model：既定は SNS_ROAD_MODEL。モデル比較（scripts/compare-sns-road-models.ts）のときだけ別のモデルを渡す。
// Haiku 4.5 は effort を受け付けないので、effort は Haiku 以外のときだけ付ける
export async function extractRoadReport(client: Anthropic, candidate: Candidate, fetcher: typeof fetch = fetch, model: string = SNS_ROAD_MODEL, effort?: 'low' | 'medium' | 'high', examplesText = ''): Promise<{ extraction: Extraction; usage: { input: number; output: number }; imageCount: number }> {
  const postedJst = new Date(candidate.posted_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false })
  const images = await loadImages(mediaImageUrls(candidate), fetcher)
  const response = await client.messages.create({
    model,
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    output_config: { format: { type: 'json_schema', schema: EXTRACTION_SCHEMA }, ...(effort && !model.includes('haiku') ? { effort } : {}) },
    messages: [{
      role: 'user',
      content: [
        ...images,
        ...(examplesText ? [{ type: 'text' as const, text: examplesText }] : []),
        { type: 'text', text: `媒体: ${candidate.platform}\n添付写真: ${images.length}枚\n投稿時刻（日本時間・参考）: ${postedJst}\n本文:\n${String(candidate.body_text || '').slice(0, 1500)}` },
      ],
    }],
  })
  const text = response.content.filter((block): block is Anthropic.TextBlock => block.type === 'text').map((block) => block.text).join('')
  const extraction = JSON.parse(text) as Extraction
  return { extraction, usage: { input: response.usage.input_tokens, output: response.usage.output_tokens }, imageCount: images.length }
}

type Located = { lat: number; lng: number; basis: string; byModel: boolean }

// 辞書の名前が本文の場所名に丸ごと含まれるときだけ採る（逆向きの部分一致は「国道」→「北80-3地先(国道356号…)」のような誤一致を生んだ）
function fromPlaces(name: string): Located | null {
  const core = coreLocationName(name)
  if (core.length < 2) return null
  const hit = places.points.find((p) => p.aliases.some((a) => { const alias = coreLocationName(a); return alias.length >= 3 && core.includes(alias) }))
  return hit && inArea(hit.lat, hit.lng) ? { lat: hit.lat, lng: hit.lng, basis: hit.basis, byModel: false } : null
}

// 1点に決められない場所の名前（道路名だけ・沼・川・市町村・広い地域）。これしか無い投稿は地図に置かない（2026-09-25 事業主指摘：
// 「国道464号」「北千葉道路」が道路上の遠い1点に、「印旛沼」が沼の中心に置かれ、投稿の場所と数km違っていた）
const WIDE_AREA = /^(国道|県道|市道|道路|北千葉道路|(国道|県道)\d+号線?|印旛沼|北印旛沼|西印旛沼|手賀沼|利根川|印旛放水路|新川|千葉ニュータウン|ニュータウン|北総|印西|白井|成田|佐倉|栄町|酒々井|印西市|白井市|成田市|佐倉市|市内|市街地?)(の)?(全域|全体|沿い|周辺|付近|一帯|各地|あたり)?$/u
export function isWideArea(text: string) {
  const core = coreLocationName(text).replace(/(周辺|付近|一帯|沿い|全域)$/u, '')
  // 「本埜バイパス」「成田街道」など、名前の付いた道路そのものも1点に決められない
  return WIDE_AREA.test(core) || /(バイパス|街道|道路|通り|線)$/u.test(core)
}
// 駅・橋・交差点などの目印。道路名と一緒に書かれていても、こちらを先に探す
const LANDMARK = /(駅|大橋|橋|交差点|トンネル|隧道|アンダーパス|小学校|中学校|高校|公園|IC|インター|病院|役所|市役所|センター)$/u

// 名前が一致しない結果は捨てる（Nominatim は範囲指定すると近い別物を返す：舟戸大橋→千葉徳洲苑 など）
async function fromNominatim(name: string, fetcher: typeof fetch): Promise<Located | null> {
  const core = coreLocationName(name)
  if (core.length < 2) return null
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&bounded=1&accept-language=ja'
    + `&viewbox=${AREA.west},${AREA.north},${AREA.east},${AREA.south}&q=${encodeURIComponent(core)}`
  const response = await fetcher(url, { headers: { 'User-Agent': 'cidao-disaster-map/1.0 (https://communitybankinzai.github.io/cbi-site/)' } })
  if (!response.ok) return null
  const rows = await response.json().catch(() => []) as Array<{ lat: string; lon: string; display_name?: string; name?: string; type?: string; category?: string; addresstype?: string }>
  for (const row of rows) {
    // 沼・川・市町村のような面や線の代表点は、投稿の場所から数km離れうるので採らない。
    // 道路（highway）は橋・交差点など目印の名前で当たったときだけ採る（道路名だけだと道路上の遠い1点になる）
    if (['natural', 'waterway', 'boundary', 'landuse'].includes(row.category || '')) continue
    if (['city', 'town', 'village', 'county', 'state', 'province', 'municipality', 'administrative'].includes(row.addresstype || row.type || '')) continue
    if (row.category === 'highway' && !LANDMARK.test(core)) continue
    // 「阿蘇橋」のような名前のバス停は、橋そのものから離れていることがある
    if (['bus_stop', 'platform', 'stop_position', 'stop'].includes(row.type || '')) continue
    const labels = [row.name || '', (row.display_name || '').split(',')[0]].map(coreLocationName).filter(Boolean)
    if (!labels.some((label) => label.includes(core) || core.includes(label))) continue
    const lat = Number(row.lat), lng = Number(row.lon)
    if (inArea(lat, lng)) return { lat, lng, basis: `OpenStreetMap（${row.type || '地点'}・© OpenStreetMap contributors）`, byModel: false }
  }
  return null
}

async function fromGsi(name: string, fetcher: typeof fetch): Promise<Located | null> {
  const core = coreLocationName(name)
  if (core.length < 2) return null
  const response = await fetcher(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(core)}`)
  if (!response.ok) return null
  const rows = await response.json().catch(() => []) as Array<{ geometry: { coordinates: [number, number] }; properties: { title?: string } }>
  const hits = rows.filter((row) => coreLocationName(row.properties?.title || '').includes(core))
    .map((row) => ({ lng: row.geometry.coordinates[0], lat: row.geometry.coordinates[1] }))
    .filter((p) => inArea(p.lat, p.lng))
  if (!hits.length) return null
  // 同じ名前の町が範囲内の離れた場所に複数あるときは決めない（「松崎」が印西市西部に当たり、成田市の松崎インターと10km以上ずれた）
  const far = hits.some((p) => Math.hypot((p.lat - hits[0].lat) * 111, (p.lng - hits[0].lng) * 91) > 2)
  return far ? null : { lat: hits[0].lat, lng: hits[0].lng, basis: '国土地理院 住所検索（町名の代表点）', byModel: false }
}

// ── 覚えた地点（disaster_sns_places）──────────────────────────────
// OpenStreetMap から取った国道464号沿いの地点と、運営が地図で置き直したときに教えた地名（2026-09-25 事業主決定B）
export type LearnedPlace = { name: string; lat: number; lng: number; road_ref: string; source: 'osm' | 'moderator' }
export const SNS_PLACES_TABLE = 'disaster_sns_places'
export const SNS_FEEDBACK_TABLE = 'disaster_sns_road_feedback'

export async function loadLearnedPlaces(supabase: SupabaseClient): Promise<LearnedPlace[]> {
  const { data } = await supabase.from(SNS_PLACES_TABLE).select('name, lat, lng, road_ref, source').limit(2000)
  return (data ?? []) as LearnedPlace[]
}

// 覚えた地点の名前が場所名に含まれていれば採る。いちばん長く一致したものを、同じ長さなら運営が教えたものを優先
export function fromLearned(text: string, learned: LearnedPlace[]): (Located & { place: LearnedPlace }) | null {
  const core = coreLocationName(text)
  if (core.length < 2) return null
  let best: LearnedPlace | null = null, bestLen = 0
  for (const p of learned) {
    const name = coreLocationName(p.name)
    if (name.length < 2 || !(core === name || core.includes(name))) continue
    if (name.length > bestLen || (name.length === bestLen && p.source === 'moderator' && best?.source !== 'moderator')) { best = p; bestLen = name.length }
  }
  if (!best || !inArea(best.lat, best.lng)) return null
  return {
    lat: best.lat, lng: best.lng, byModel: false, place: best,
    basis: best.source === 'moderator' ? `運営が教えた地点「${best.name}」` : `覚えた地点「${best.name}」（OpenStreetMap）`,
  }
}

// ── 国道464号の区間（「台方〜北須賀」など）を道路の形に沿った線にする ─────────────
type Pt = [number, number]
let road464Graph: { nodes: Pt[]; edges: Map<number, Array<[number, number]>> } | null = null
function metersBetween(a: Pt, b: Pt) {
  return Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180))
}
function graph464() {
  if (road464Graph) return road464Graph
  const index = new Map<string, number>(); const nodes: Pt[] = []; const edges = new Map<number, Array<[number, number]>>()
  const id = (p: Pt) => { const k = `${p[0]},${p[1]}`; let i = index.get(k); if (i === undefined) { i = nodes.length; nodes.push(p); index.set(k, i) } return i }
  for (const way of road464.ways as Pt[][]) {
    for (let i = 1; i < way.length; i++) {
      const a = id(way[i - 1]), b = id(way[i]), d = metersBetween(way[i - 1], way[i])
      if (!edges.has(a)) edges.set(a, []); if (!edges.has(b)) edges.set(b, [])
      edges.get(a)!.push([b, d]); edges.get(b)!.push([a, d])
    }
  }
  // 上下線が別の way で、交差点でも節点を共有していない（北須賀交差点で19m離れていて吉高〜北須賀がつながらなかった。2026-09-25）。
  // 25m 以内の節点同士をつないで、車線をまたいで経路を引けるようにする（形の描画が目的なので、車線の違いは気にしない）
  const LINK_M = 25
  const cell = (p: Pt) => `${Math.floor(p[0] / 0.0004)},${Math.floor(p[1] / 0.0004)}`
  const grid = new Map<string, number[]>()
  nodes.forEach((p, i) => { const k = cell(p); if (!grid.has(k)) grid.set(k, []); grid.get(k)!.push(i) })
  nodes.forEach((p, i) => {
    const [cy, cx] = [Math.floor(p[0] / 0.0004), Math.floor(p[1] / 0.0004)]
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const j of grid.get(`${cy + dy},${cx + dx}`) ?? []) {
        if (j <= i) continue
        const d = metersBetween(p, nodes[j])
        if (d > LINK_M) continue
        if (!edges.has(i)) edges.set(i, []); if (!edges.has(j)) edges.set(j, [])
        if (edges.get(i)!.some(([v]) => v === j)) continue
        edges.get(i)!.push([j, d]); edges.get(j)!.push([i, d])
      }
    }
  })
  road464Graph = { nodes, edges }
  return road464Graph
}
function nearestNode(p: Pt) {
  const { nodes } = graph464(); let best = -1, bestD = Infinity
  nodes.forEach((n, i) => { const d = metersBetween(p, n); if (d < bestD) { bestD = d; best = i } })
  return { index: best, distance: bestD }
}
// 2点を464号の上でつなぐ（最短経路）。どちらかが道路から300m以上離れている・20km超・つながらないときは null
export function path464(from: Pt, to: Pt): Pt[] | null {
  const a = nearestNode(from), b = nearestNode(to)
  if (a.index < 0 || b.index < 0 || a.distance > 300 || b.distance > 300 || a.index === b.index) return null
  const { nodes, edges } = graph464()
  const dist = new Map<number, number>([[a.index, 0]]), prev = new Map<number, number>(), done = new Set<number>()
  for (;;) {
    let u = -1, du = Infinity
    for (const [k, v] of dist) if (!done.has(k) && v < du) { u = k; du = v }
    if (u < 0 || du > 20000) return null
    if (u === b.index) break
    done.add(u)
    for (const [v, w] of edges.get(u) ?? []) if (du + w < (dist.get(v) ?? Infinity)) { dist.set(v, du + w); prev.set(v, u) }
  }
  const path: Pt[] = []
  for (let u: number | undefined = b.index; u !== undefined; u = prev.get(u)) path.unshift(nodes[u])
  return path.length >= 2 ? path : null
}

// 区間の始まりと終わりが両方とも「覚えた地点」で、464号の上でつながるときだけ線にする
export function locateSection(extraction: Pick<Extraction, 'location_text' | 'section_from' | 'section_to'>, learned: LearnedPlace[]) {
  let from = (extraction.section_from || '').trim(), to = (extraction.section_to || '').trim()
  if (!from || !to) {
    const m = coreLocationName(extraction.location_text || '').match(/([^～〜~、,]+?)(?:[～〜~]|から)([^～〜~、,]+?)(?:まで|方面|区間)?$/u)
    if (m) { from = m[1]; to = m[2] }
  }
  if (!from || !to) return null
  const strip = (s: string) => s.replace(/^(国道\d+号線?|北千葉道路|旧道?464号線?)/u, '')
  const a = fromLearned(strip(from), learned), b = fromLearned(strip(to), learned)
  if (!a || !b) return null
  const path = path464([a.lat, a.lng], [b.lat, b.lng])
  if (!path) return null
  const mid = path[Math.floor(path.length / 2)]
  return { lat: mid[0], lng: mid[1], path, label: `${a.place.name}〜${b.place.name}`, basis: `国道464号の区間（${a.place.name}〜${b.place.name}・道路の形は © OpenStreetMap contributors）`, byModel: false }
}

// ── 運営の判断例（disaster_sns_road_feedback）を AI に添える ───────────────────
type FeedbackRow = { action: string; reason: string; place_name: string; kind: string; body_excerpt: string }
export async function loadFeedbackExamples(supabase: SupabaseClient): Promise<FeedbackRow[]> {
  const { data } = await supabase.from(SNS_FEEDBACK_TABLE).select('action, reason, place_name, kind, body_excerpt').neq('body_excerpt', '').order('created_at', { ascending: false }).limit(200)
  return (data ?? []) as FeedbackRow[]
}
function bigrams(text: string) {
  const t = String(text || '').normalize('NFKC').replace(/[\s#＃、。！!？?「」（）()・:：]/g, '')
  const set = new Set<string>(); for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2)); return set
}
const REASON_LABELS: Record<string, string> = { not_road: '通行情報ではない', wrong_place: '場所が違う', stale: '古い・重複', other: 'その他' }
// 本文が似ている判断例を最大5件、AI への指示に添える文にする（似ていなければ添えない）
export function examplesFor(body: string, feedback: FeedbackRow[]): string {
  const mine = bigrams(body)
  if (!mine.size) return ''
  const scored = feedback.map((f) => {
    const other = bigrams(f.body_excerpt); let shared = 0
    for (const g of other) if (mine.has(g)) shared++
    return { f, score: shared / Math.max(1, Math.min(mine.size, other.size)) }
  }).filter((x) => x.score >= 0.15).sort((a, b) => b.score - a.score).slice(0, 5)
  if (!scored.length) return ''
  const lines = scored.map(({ f }) => {
    const verdict = f.action === 'move' ? `場所は「${f.place_name}」（運営が地図で確かめた）`
      : f.action === 'hide' ? `地図から伏せた（理由：${REASON_LABELS[f.reason] || f.reason || '不明'}）`
      : `通行情報として正しい（${f.kind === 'passed' ? '通れた' : f.kind === 'cleared' ? '解除' : '通れない'}）`
    return `- 投稿「${f.body_excerpt.slice(0, 160)}」→ ${verdict}`
  })
  return `参考：運営が確かめた、似た投稿の過去の判断例（同じ書き方・同じ場所なら同じように判断する）\n${lines.join('\n')}`
}

// 場所の決め方（2026-09-25 見直し）：
// 1. 道路名・沼・市町村などの広い名前だけなら置かない
// 2. 覚えた地点（運営が教えた地名・464号沿い）→ 丸ごとの名前で 辞書 → OpenStreetMap → 国土地理院
// 3. 見つからなければ断片（「国道464号 成田湯川駅付近」→「成田湯川駅」）で探す。駅・橋・交差点などの目印を先に。目安扱い（confidence は medium まで）
// AI が答えた座標は使わない（成田湯川駅を約5km、手賀大橋を印西市内に置いていた）
export async function locateRoadReport(extraction: Pick<Extraction, 'location_text'>, fetcher: typeof fetch = fetch, learned: LearnedPlace[] = []): Promise<Located | null> {
  const name = extraction.location_text
  if (!name || isWideArea(name)) return null
  const known = fromLearned(name, learned)
  if (known) return { lat: known.lat, lng: known.lng, basis: known.basis, byModel: false }
  const dictionary = fromPlaces(name)
  if (dictionary) return dictionary
  const osm = await fromNominatim(name, fetcher).catch(() => null)
  if (osm) return osm
  const gsi = await fromGsi(name, fetcher).catch(() => null)
  if (gsi) return gsi
  // 目印（駅・橋…）の断片は辞書と OpenStreetMap、それ以外の断片は町名（国土地理院）だけで探す
  // （「本埜バイパス」の「本埜」が OpenStreetMap で小学校に当たった）
  for (const token of locationTokens(name)) {
    if (isWideArea(token)) continue
    const hit = LANDMARK.test(token)
      ? fromPlaces(token) ?? await fromNominatim(token, fetcher).catch(() => null)
      : await fromGsi(token, fetcher).catch(() => null)
    if (hit) return { ...hit, basis: `${hit.basis}・「${token}」から推定した目安`, byModel: true }
  }
  return null
}

export function locationTokens(text: string) {
  const core = coreLocationName(text)
  const parts = core.split(/[、,・/／〜～~\s]|から|まで|国道\d+号線?|県道\d+号線?|北千葉道路|交差点|バイパス|インター|IC|付近|方面/u).map((p) => p.trim())
    // 数字だけ・ひらがなだけの断片（「との」など）は地名ではない（「国道464号との交差点」の「との」が町名検索に当たった）
    .filter((p) => p.length >= 2 && !/^\d+$/.test(p) && !/^[ぁ-ゖー]+$/u.test(p))
  const seen = new Set<string>()
  const tokens: string[] = []
  // 目印（駅・橋・交差点…）の断片を先に。語尾を削った形（手賀大橋→手賀）は別の町に当たるので使わない
  const ordered = [...parts.filter((p) => LANDMARK.test(p)), ...parts.filter((p) => !LANDMARK.test(p))]
  for (const t of ordered) {
    if (t.length >= 2 && t !== core && !seen.has(t)) { seen.add(t); tokens.push(t) }
  }
  return tokens.slice(0, 4)
}

// 管理画面に貼った情報の出どころ（候補の raw_payload.source_label）。巡回で拾った投稿には無い
function sourceLabelOf(candidate: Candidate): string {
  const label = (candidate.raw_payload || {}).source_label
  return typeof label === 'string' ? label.slice(0, 30) : ''
}

function isDismissedOrQuote(candidate: Candidate) {
  if (candidate.review_status === 'dismissed') return true
  const raw = candidate.raw_payload || {}
  const embed = raw.embed as { $type?: string } | undefined
  return raw.is_quote_post === true || Boolean(embed?.$type?.includes('record'))
}

// candidateIds：この候補だけを読む（管理画面にオプチャの書き込みを貼ったとき・2026-12-22）。言葉の絞り込み（looksLikeRoadPost）は掛けない
// holdForReview：新しく作る点は伏せたまま（運営が管理画面で確かめてから公開）。会員への災害通知も送らない。
//   場所が決まらなかった通行情報も、運営が地名を直せるよう伏せた点として残す（位置は印西市役所の仮置き）
export type ProcessOptions = { limit?: number; since?: string; fetcher?: typeof fetch; client?: Anthropic; candidateIds?: string[]; holdForReview?: boolean }

// 場所が決まらなかった書き込みを伏せて残すときの仮の位置（印西市役所）。地図には出さない
export const UNLOCATED_PLACEHOLDER = { lat: 35.8326, lng: 140.1456 }

// 未判定の候補を古い順に limit 件だけ AI に掛ける。巡回（5分ごと）の末尾から呼ばれるので、1回の量は小さく保つ
export async function processSnsRoadCandidates(supabase: SupabaseClient, options: ProcessOptions = {}) {
  const limit = Math.max(1, Math.min(options.limit ?? 6, 60))
  // 既定は直近14日（2026-09-28 平時にも使うため、台風25号の開始日固定をやめた。範囲の外の未判定の候補は読まない）
  const since = options.since ?? new Date(Date.now() - SNS_ROAD_RECENT_DAYS * 86400000).toISOString()
  const fetcher = options.fetcher ?? fetch
  const { data: scanned } = await supabase.from(SNS_ROAD_SCAN_TABLE).select('candidate_id').limit(5000)
  const done = new Set((scanned ?? []).map((row) => String((row as { candidate_id: string }).candidate_id)))
  const picked = options.candidateIds?.length ? options.candidateIds.slice(0, 60) : null
  let candidateQuery = supabase.from('disaster_sns_candidates')
    .select('id, platform, permalink, body_text, posted_at, review_status, raw_payload')
    .neq('review_status', 'dismissed').order('posted_at', { ascending: true }).limit(1500)
  candidateQuery = picked ? candidateQuery.in('id', picked) : candidateQuery.gte('posted_at', since)
  const { data: rows, error } = await candidateQuery
  if (error) throw new Error(`candidates: ${error.message}`)
  const wanted = (c: Candidate) => !done.has(c.id) && !isDismissedOrQuote(c) && (picked ? true : looksLikeRoadPost(c.body_text))
  const targets = ((rows ?? []) as Candidate[]).filter(wanted).slice(0, limit)
  const result = { scanned: 0, reports: 0, noLocation: 0, none: 0, errors: 0, inputTokens: 0, outputTokens: 0, remaining: 0, errorSamples: [] as string[] }
  if (!targets.length) return result
  let client = options.client ?? anthropicClient()
  // 覚えた地点と運営の判断例は1回の処理につき1度だけ読む
  const [learned, feedback] = await Promise.all([loadLearnedPlaces(supabase), loadFeedbackExamples(supabase)])
  for (const candidate of targets) {
    result.scanned++
    let scan: { result: 'report' | 'none' | 'no_location' | 'error'; detail: string; input_tokens: number; output_tokens: number } = { result: 'error', detail: '', input_tokens: 0, output_tokens: 0 }
    try {
      let extracted: Awaited<ReturnType<typeof extractRoadReport>>
      try {
        extracted = await extractRoadReport(client, candidate, fetcher, SNS_ROAD_MODEL, undefined, examplesFor(candidate.body_text, feedback))
      } catch (firstError) {
        if (!needsWorkspaceHeader(firstError) || options.client) throw firstError
        // 「ワークスペース指定が必須」と言われたキー（手元用など）だけヘッダー付きに切り替えて、以降もそれを使う
        client = anthropicClient(true)
        extracted = await extractRoadReport(client, candidate, fetcher, SNS_ROAD_MODEL, undefined, examplesFor(candidate.body_text, feedback))
      }
      const { extraction, usage, imageCount } = extracted
      scan.input_tokens = usage.input; scan.output_tokens = usage.output
      result.inputTokens += usage.input; result.outputTokens += usage.output
      const imageNote = imageCount ? extraction.image_findings.trim().slice(0, 200) : ''
      const isReport = extraction.is_road_report && extraction.kind !== 'unknown'
      // 区間（464号の上でつながる2地点）→ 1地点 の順に決める
      const section = isReport ? locateSection(extraction, learned) : null
      const located = !isReport ? null : section ?? await locateRoadReport(extraction, fetcher, learned)
      const { data: existing } = await supabase.from(SNS_ROAD_TABLE).select('hidden, location_basis').eq('candidate_id', candidate.id).maybeSingle()
      // 運営が地図で置き直した点は、読み直しても場所・公開状態を変えない（運営の判断が AI より優先）
      const movedByModerator = String(existing?.location_basis || '').startsWith(MOVED_BASIS)
      if (movedByModerator) {
        scan = { ...scan, result: 'report', detail: `運営が置いた場所を維持｜${extraction.kind} ${extraction.location_text}`.slice(0, 300) }
        await supabase.from(SNS_ROAD_TABLE).update({ summary: extraction.summary.slice(0, 120), quote: extraction.quote.slice(0, 200), image_note: imageNote, embed_url: embedUrlOf(candidate), updated_at: new Date().toISOString() }).eq('candidate_id', candidate.id)
      } else if (!isReport || !located) {
        scan = !extraction.is_road_report || extraction.kind === 'unknown'
          ? { ...scan, result: 'none', detail: extraction.reason.slice(0, 300) }
          : { ...scan, result: 'no_location', detail: `${extraction.location_text || '(場所なし)'}｜${extraction.reason}`.slice(0, 300) }
        // 管理画面から貼った書き込み：通行情報なのに場所が決まらないものは、運営が地名を直せるよう伏せた点として残す
        if (options.holdForReview && !existing && scan.result === 'no_location') {
          await supabase.from(SNS_ROAD_TABLE).upsert({
            candidate_id: candidate.id, platform: candidate.platform, permalink: candidate.permalink, posted_at: candidate.posted_at,
            kind: extraction.kind, cause: ROAD_CAUSES.includes(extraction.cause) ? extraction.cause : '',
            location_name: (extraction.location_text || '（場所不明）').slice(0, 80), latitude: UNLOCATED_PLACEHOLDER.lat, longitude: UNLOCATED_PLACEHOLDER.lng,
            confidence: 'low', summary: extraction.summary.slice(0, 120), quote: extraction.quote.slice(0, 200), model: SNS_ROAD_MODEL, hidden: true,
            source_label: sourceLabelOf(candidate),
            updated_at: new Date().toISOString(),
            location_basis: `${UNLOCATED_BASIS}（${extraction.location_text || '場所なし'}）`,
          }, { onConflict: 'candidate_id' })
        }
        // 読み直し（rescan）で場所が決まらなくなった既存の点は伏せる。データは残し、運営の一覧に「場所を特定できず」と出す（2026-09-25 事業主決定）
        await supabase.from(SNS_ROAD_TABLE).update({
          hidden: true, location_basis: `${UNLOCATED_BASIS}（${scan.result === 'none' ? '通行情報でない' : extraction.location_text || '場所なし'}）`,
          image_note: imageNote, updated_at: new Date().toISOString(),
        }).eq('candidate_id', candidate.id)
      } else {
        let confidence = extraction.confidence
        if (located.byModel && confidence === 'high') confidence = 'medium'
        const observedAt = extraction.observed_at && Number.isFinite(new Date(extraction.observed_at).getTime())
          && new Date(extraction.observed_at).getTime() <= new Date(candidate.posted_at).getTime() + 15 * 60000
          ? new Date(extraction.observed_at).toISOString() : null
        const fromImage = extraction.location_source === 'image' || extraction.location_source === 'both'
        const row: Record<string, unknown> = {
          path: section?.path ?? null, section_label: section?.label ?? '',
          candidate_id: candidate.id, platform: candidate.platform, permalink: candidate.permalink, posted_at: candidate.posted_at,
          observed_at: observedAt, kind: extraction.kind, cause: ROAD_CAUSES.includes(extraction.cause) ? extraction.cause : '', location_name: extraction.location_text.slice(0, 80),
          location_basis: `${located.basis}${fromImage ? '・場所名は写真に写った文字から' : ''}`,
          latitude: located.lat, longitude: located.lng, confidence, summary: extraction.summary.slice(0, 120), quote: extraction.quote.slice(0, 200),
          image_note: imageNote, embed_url: embedUrlOf(candidate), model: SNS_ROAD_MODEL, updated_at: new Date().toISOString(),
          source_label: sourceLabelOf(candidate),
        }
        // 自動で伏せた点だけ戻す。運営が手で伏せたものはそのまま
        if (existing && String(existing.location_basis || '').startsWith(UNLOCATED_BASIS)) row.hidden = false
        // 管理画面から貼ったもの：運営が確かめるまで伏せる
        if (options.holdForReview && !existing) row.hidden = true
        const { error: insertError } = await supabase.from(SNS_ROAD_TABLE).upsert(row, { onConflict: 'candidate_id' })
        if (insertError) throw new Error(`report insert: ${insertError.message}`)
        // 地図に一般公開される（確度high・通れない）新しい投稿だけ、希望した会員へ災害通知（10分に最大1通）
        if (!existing && !options.holdForReview && extraction.kind === 'blocked' && confidence === 'high') {
          await notifyFloodRoadAdded('sns', extraction.location_text.slice(0, 20), located.lat != null && located.lng != null ? [[located.lat, located.lng]] : []).catch(() => undefined)
        }
        scan = { ...scan, result: 'report', detail: `${extraction.kind} ${extraction.location_text} (${confidence})${imageCount ? ` 写真${imageCount}枚` : ''}`.slice(0, 300) }
      }
    } catch (err) {
      scan = { ...scan, result: 'error', detail: (err instanceof Error ? err.message : String(err)).slice(0, 300) }
    }
    if (scan.result === 'report') result.reports++
    else if (scan.result === 'none') result.none++
    else if (scan.result === 'no_location') result.noLocation++
    else { result.errors++; if (result.errorSamples.length < 3) result.errorSamples.push(scan.detail) }
    // エラーは記録せず次回やり直す（API の一時障害で投稿を取り逃がさない）
    if (scan.result !== 'error') await supabase.from(SNS_ROAD_SCAN_TABLE).upsert({ candidate_id: candidate.id, ...scan }, { onConflict: 'candidate_id' })
    // Nominatim の利用規約（1秒に1回まで）
    await new Promise((resolve) => setTimeout(resolve, 1100))
  }
  result.remaining = Math.max(0, ((rows ?? []) as Candidate[]).filter(wanted).length - targets.length)
  return result
}

export function toPublicReport(row: Record<string, unknown>): SnsRoadReport {
  return {
    id: String(row.id), kind: row.kind as RoadKind, cause: (ROAD_CAUSES.includes(row.cause as RoadCause) ? row.cause : '') as RoadCause, lat: Number(row.latitude), lng: Number(row.longitude),
    locationName: String(row.location_name ?? ''), locationBasis: String(row.location_basis ?? ''),
    observedAt: row.observed_at ? String(row.observed_at) : null, postedAt: String(row.posted_at),
    sourceUrl: String(row.permalink ?? ''), platform: String(row.platform ?? ''), sourceLabel: String(row.source_label ?? ''), confidence: row.confidence as Confidence,
    summary: String(row.summary ?? ''), quote: String(row.quote ?? ''), hidden: Boolean(row.hidden),
    imageNote: String(row.image_note ?? ''), embedUrl: String(row.embed_url ?? ''),
    unlocated: String(row.location_basis ?? '').startsWith(UNLOCATED_BASIS),
    path: Array.isArray(row.path) ? (row.path as Array<[number, number]>) : null, sectionLabel: String(row.section_label ?? ''),
  }
}
