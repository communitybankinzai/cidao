// 代理登録のイベントを「だれが・どの経路で」登録したかを、運営向けの言葉に直す。
// 新しい列は足していない。代理登録（proxy_registration=true）では organizer_id が登録した会員を指す
// （events/actions.ts の resolveOrganizer・取り込みは INGEST_BOT_MEMBER_ID）。
// 表示は運営（is_admin）だけ。会員の表示名は本名のことがあるので、一般の画面に出さない。

export type RegistrarEvent = {
  proxy_registration: boolean
  organizer_id: string
  external_source?: string | null
  proxy_source_url?: string | null
}

const SOURCE_LABEL: Record<string, string> = {
  'cbi-kouhou-import': '広報いんざいの取り込み',
  'inzai-city-calendar': '市のイベントカレンダー（自動）',
  'inzai-bunka-calendar': '文化ホールの公演（自動）',
  'instagram-hashtag': 'Instagramの投稿（自動）',
  'instagram-account': 'Instagramの投稿（自動）',
  'goguynet-cosmos': '号外NETから取り込み',
  bighop: 'BIG HOPのイベント（自動）',
  inzainet: 'いんざいネット.comのイベント（自動）',
  'inzai-library': '市立図書館の催し（自動）',
  'inzai-koureisha': '高齢者就労支援センターの講習（自動）',
  'inzai-kosodate-otayori': '子育て拠点のおたより（自動）',
  'cocola-image-scan': 'チラシ画像の読み取り',
}

/** 登録の経路。取り込み元の名前が無いときは、登録フォームか直接の登録かで分ける */
export function registrarRouteLabel(e: RegistrarEvent): string {
  if (e.external_source) return SOURCE_LABEL[e.external_source] ?? `取り込み（${e.external_source}）`
  if (e.proxy_source_url?.includes('/events/new')) return '登録フォーム'
  return 'データの直接登録'
}

/** 登録した人の名前。取り込み用の会員は人ではないので、そう分かる名前にする */
export function registrarName(
  e: RegistrarEvent,
  displayName: string | null | undefined,
  botMemberId: string | null | undefined,
): string {
  if (botMemberId && e.organizer_id === botMemberId) return '自動の登録（取り込み・AIの代行）'
  const name = displayName?.trim()
  return name ? `${name}さん` : '退会した会員'
}

/** 一覧の絞り込みに出す、登録者ごとの件数（多い順） */
export function countByRegistrar(
  rows: { organizer_id: string }[],
): { id: string; count: number }[] {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r.organizer_id, (m.get(r.organizer_id) ?? 0) + 1)
  return [...m.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
}
