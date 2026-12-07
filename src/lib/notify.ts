import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { sendWebPush, sendWebPushToMany } from '@/lib/push'
import { wantsDisasterNotify } from '@/lib/disaster-notify-categories'
import { splitBroadcastRecipients, type BroadcastTopicKey } from './broadcast-notify-prefs'

export type NotificationKind =
  | 'comment'
  | 'vote'
  | 'proposal'
  | 'system'
  | 'freefree'
  | 'event'
  | 'member'
  | 'org'
  | 'disaster'

const INSERT_CHUNK = 500 // 一度に INSERT する notifications 行数

function adminClient() {
  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!supaUrl || !serviceKey) return null
  return createSupabaseClient(supaUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/**
 * アプリ内通知（notifications テーブル）への挿入ヘルパー。
 *
 * - INSERT は RLS で一般ユーザーに開放していないため service_role で行う
 * - best-effort：通知の失敗は呼び出し元のアクション（コメント投稿等）を失敗させない
 * - recipient と actor が同一人物の場合はスキップ（自分のアクションは通知しない）
 * - 戻り値で保存・プッシュの成否を返す（呼び出し側は無視してよい。試験通知の結果表示に使う）
 * - notificationId は作った通知の行ID。運営の個別お知らせ（direct_notices）が「読まれたか」を引くために使う
 */
export async function insertNotification(input: {
  recipientId: string
  actorId?: string | null
  kind: NotificationKind
  title: string
  body?: string
  linkUrl?: string
  /** false ならベルのみ（スマホへのプッシュは送らない）。省略は従来どおり送る */
  push?: boolean
}): Promise<{ inserted: boolean; pushed: number; error?: string; notificationId?: string }> {
  try {
    if (input.actorId && input.actorId === input.recipientId) return { inserted: false, pushed: 0 }

    const admin = adminClient()
    if (!admin) return { inserted: false, pushed: 0, error: 'サーバーの設定（SUPABASE_SERVICE_ROLE_KEY）がありません' }

    const { data: created, error } = await admin
      .from('notifications')
      .insert({
        recipient_id: input.recipientId,
        actor_id: input.actorId ?? null,
        kind: input.kind,
        title: input.title.slice(0, 200),
        body: input.body ?? null,
        link_url: input.linkUrl ?? null,
      })
      .select('id')
      .single()

    // Webプッシュ（購読者のみ・best-effort）。スリープ中の端末にも届く
    const pushed =
      input.push === false
        ? 0
        : await sendWebPush({
            recipientId: input.recipientId,
            title: input.title,
            body: input.body,
            url: input.linkUrl,
          })
    return { inserted: !error, pushed, error: error?.message, notificationId: created?.id as string | undefined }
  } catch {
    // best-effort：通知失敗は本体処理に影響させない
    return { inserted: false, pushed: 0, error: '予期しないエラー' }
  }
}

/**
 * 全メンバーへの一斉通知（ベル🔔＋Webプッシュ）。
 *
 * 用途は2つ:
 *   1. 全体に知らせるべきアクションの自動通知
 *      （新着イベント / FreeFree掲載 / 新規提案 / メンバー本登録 / 団体の公開・更新）
 *   2. 管理者からの一斉お知らせ（/admin/notice、kind='system'）
 *
 * 仕様
 * - 宛先は未退会メンバー全員（tier 不問）。actorId 本人だけは除外する
 * - prefKey を指定すると、members.contact_preferences[prefKey] === false の人を宛先から外す
 *   （/me/edit の「イベント通知を受け取る」等のチェック。未設定は受け取る扱い）
 * - recipientFilter を指定すると、contact_preferences がその条件に合う人だけに絞る
 *   （新着イベントを『その都度』にした人だけにすぐ送り、『毎日18時にまとめて』の人は除く、など）
 * - notifications を INSERT_CHUNK 件ずつ一括 INSERT し、そのあと購読端末へまとめてプッシュ
 * - push: false ならベルのみ（更新系など、端末に鳴らすほどではない通知に使う）
 * - topicKey を指定すると、会員が種類ごとに選んだ届け方に従う（マイページの「お知らせの届け方」）。
 *   「受け取らない」の人には送らず、「ベルだけ」の人にはベルだけ届けてスマホは鳴らさない
 * - dedupeMinutes を指定すると、同じ kind・同じ linkUrl の全体通知が直近N分以内に
 *   出ていた場合はスキップする（団体情報の連続編集などで何通も飛ばさないため）
 * - broadcast_id を全行に付与し、1回の送信を1グループとして後から追えるようにする
 * - best-effort：失敗しても呼び出し元のアクション（投稿・登録など）は成立させる
 */
export async function notifyAllMembers(input: {
  kind: NotificationKind
  title: string
  body?: string
  linkUrl?: string
  actorId?: string | null
  push?: boolean
  dedupeMinutes?: number
  prefKey?: string
  recipientFilter?: (prefs: Record<string, unknown>) => boolean
  topicKey?: BroadcastTopicKey
}): Promise<{ recipients: number; pushed: number; broadcastId: string | null }> {
  const empty = { recipients: 0, pushed: 0, broadcastId: null }
  try {
    const admin = adminClient()
    if (!admin) return empty

    if (input.dedupeMinutes && input.linkUrl) {
      const since = new Date(Date.now() - input.dedupeMinutes * 60_000).toISOString()
      const { data: recent } = await admin
        .from('notifications')
        .select('id')
        .eq('kind', input.kind)
        .eq('link_url', input.linkUrl)
        .not('broadcast_id', 'is', null)
        .gte('created_at', since)
        .limit(1)
      if (recent && recent.length > 0) return empty
    }

    const { data: members, error } = await admin
      .from('members')
      .select('id, contact_preferences')
      .is('deleted_at', null)
    if (error || !members) return empty

    const prefKey = input.prefKey
    const candidates = (members as { id: string; contact_preferences: unknown }[]).filter((m) => {
      if (m.id === input.actorId) return false
      const prefs = (m.contact_preferences ?? {}) as Record<string, unknown>
      if (prefKey && prefs[prefKey] === false) return false // 未設定は「受け取る」
      return input.recipientFilter ? input.recipientFilter(prefs) : true
    })
    // topicKey があれば、会員が選んだ届け方で「ベルに届ける人」と「スマホにも鳴らす人」に分ける
    const split = input.topicKey
      ? splitBroadcastRecipients(candidates, input.topicKey, input.push !== false)
      : null
    const recipientIds = split ? split.bellIds : candidates.map((m) => m.id)
    const pushIds = split ? split.pushIds : input.push !== false ? recipientIds : []
    if (recipientIds.length === 0) return empty

    const broadcastId = crypto.randomUUID()
    const title = input.title.slice(0, 200)

    for (let i = 0; i < recipientIds.length; i += INSERT_CHUNK) {
      const chunk = recipientIds.slice(i, i + INSERT_CHUNK)
      const { error: insertErr } = await admin.from('notifications').insert(
        chunk.map((recipientId) => ({
          recipient_id: recipientId,
          actor_id: input.actorId ?? null,
          kind: input.kind,
          title,
          body: input.body ?? null,
          link_url: input.linkUrl ?? null,
          broadcast_id: broadcastId,
        })),
      )
      if (insertErr) return { recipients: 0, pushed: 0, broadcastId: null }
    }

    let pushed = 0
    if (pushIds.length > 0) {
      pushed = await sendWebPushToMany({
        recipientIds: pushIds,
        title,
        body: input.body,
        url: input.linkUrl,
      })
    }

    return { recipients: recipientIds.length, pushed, broadcastId }
  } catch {
    return empty
  }
}

/**
 * 宛先を呼び出し側で決める通知（ベル🔔＋Webプッシュ）。
 *
 * notifyAllMembers が「全員（＋個人設定での除外）」なのに対し、こちらは recipientIds をそのまま使う。
 * 例：参加登録したイベントの前日リマインド（参加者だけに送る）。
 * - 同じ recipientId が混じっていても1通にする
 * - 1回の送信を broadcast_id でまとめるので、管理画面の配信履歴で既読数まで追える
 * - push: false ならベルのみ
 * - best-effort：失敗しても呼び出し元（巡回・登録処理）は成立させる
 */
export async function notifyMembers(input: {
  recipientIds: string[]
  kind: NotificationKind
  title: string
  body?: string
  linkUrl?: string
  push?: boolean
}): Promise<{ recipients: number; pushed: number; broadcastId: string | null }> {
  const empty = { recipients: 0, pushed: 0, broadcastId: null }
  try {
    const admin = adminClient()
    if (!admin) return empty

    const recipientIds = [...new Set(input.recipientIds)]
    if (recipientIds.length === 0) return empty

    const broadcastId = crypto.randomUUID()
    const title = input.title.slice(0, 200)

    for (let i = 0; i < recipientIds.length; i += INSERT_CHUNK) {
      const chunk = recipientIds.slice(i, i + INSERT_CHUNK)
      const { error: insertErr } = await admin.from('notifications').insert(
        chunk.map((recipientId) => ({
          recipient_id: recipientId,
          kind: input.kind,
          title,
          body: input.body ?? null,
          link_url: input.linkUrl ?? null,
          broadcast_id: broadcastId,
        })),
      )
      if (insertErr) return empty
    }

    let pushed = 0
    if (input.push !== false) {
      pushed = await sendWebPushToMany({ recipientIds, title, body: input.body, url: input.linkUrl })
    }
    return { recipients: recipientIds.length, pushed, broadcastId }
  } catch {
    return empty
  }
}

/**
 * 災害情報の通知（ベル🔔＋Webプッシュ）。マイメニューで希望した会員だけが宛先（2026-10-12 事業主指示）。
 *
 * - 宛先は contact_preferences.notify_disaster === true の未退会メンバーだけ（未設定＝受け取らない。初期OFF）
 * - さらに種類ごとのチェック contact_preferences[prefKey]（例 notify_disaster_evac）が true の人だけ
 *   （未設定＝受け取らない。2026-10-14 事業主指示「チェックした人だけ」）
 * - dedupeKey が同じ通知が dedupeMinutes 以内に出ていたら送らない（link_url の末尾 #d=<dedupeKey> で照合）
 * - best-effort：失敗しても呼び出し元（巡回・記録の保存）は成立させる
 */
export async function notifyDisasterSubscribers(input: {
  prefKey: string
  dedupeKey: string
  title: string
  body?: string
  linkBase: string
  dedupeMinutes?: number
}): Promise<{ recipients: number; pushed: number }> {
  const empty = { recipients: 0, pushed: 0 }
  try {
    const admin = adminClient()
    if (!admin) return empty
    const linkUrl = `${input.linkBase}#d=${encodeURIComponent(input.dedupeKey)}`

    const since = new Date(Date.now() - (input.dedupeMinutes ?? 360) * 60_000).toISOString()
    const { data: recent } = await admin
      .from('notifications')
      .select('id')
      .eq('kind', 'disaster')
      .eq('link_url', linkUrl)
      .gte('created_at', since)
      .limit(1)
    if (recent && recent.length > 0) return empty

    const { data: members, error } = await admin
      .from('members')
      .select('id, contact_preferences')
      .is('deleted_at', null)
      .contains('contact_preferences', { notify_disaster: true })
    if (error || !members) return empty

    const recipientIds = (members as { id: string; contact_preferences: unknown }[])
      .filter((m) => wantsDisasterNotify(m.contact_preferences, input.prefKey))
      .map((m) => m.id)
    if (recipientIds.length === 0) return empty

    const broadcastId = crypto.randomUUID()
    const title = input.title.slice(0, 200)
    for (let i = 0; i < recipientIds.length; i += INSERT_CHUNK) {
      const chunk = recipientIds.slice(i, i + INSERT_CHUNK)
      const { error: insertErr } = await admin.from('notifications').insert(
        chunk.map((recipientId) => ({
          recipient_id: recipientId,
          kind: 'disaster',
          title,
          body: input.body ?? null,
          link_url: linkUrl,
          broadcast_id: broadcastId,
        })),
      )
      if (insertErr) return empty
    }
    const pushed = await sendWebPushToMany({ recipientIds, title, body: input.body, url: linkUrl })
    return { recipients: recipientIds.length, pushed }
  } catch {
    return empty
  }
}

/**
 * 近くの冠水道路のお知らせ（2026-12-07 事業主決定A）。
 * マイページで町名を登録し「近くの冠水道路を受け取る」（member_residence.flood_notify）を入れた会員のうち、
 * その町の中心が冠水の地点から約1.5km以内の人にだけ、ベル🔔＋プッシュで知らせる。
 * - 市全体の「通れない冠水道路の追加」を受け取っている人（災害情報の通知）は、そちらで届くので除く（二重に鳴らさない）
 * - 同じ町へは10分に最大1通（dedupeKey に町名と10分の区切りを入れる）
 */
export async function notifyFloodNearResidents(input: {
  towns: string[]
  bucket: number
  title: (town: string) => string
  body: string
  linkBase: string
}): Promise<{ recipients: number; pushed: number }> {
  const empty = { recipients: 0, pushed: 0 }
  if (input.towns.length === 0) return empty
  try {
    const admin = adminClient()
    if (!admin) return empty

    const { data: rows, error } = await admin
      .from('member_residence')
      .select('member_id, town')
      .eq('flood_notify', true)
      .in('town', input.towns)
    if (error || !rows || rows.length === 0) return empty

    const ids = [...new Set((rows as { member_id: string }[]).map((r) => r.member_id))]
    const { data: members } = await admin
      .from('members')
      .select('id, contact_preferences')
      .is('deleted_at', null)
      .in('id', ids)
    const active = new Map(
      ((members ?? []) as { id: string; contact_preferences: unknown }[]).map((m) => [m.id, m.contact_preferences]),
    )

    let recipients = 0
    let pushed = 0
    const byTown = new Map<string, string[]>()
    for (const r of rows as { member_id: string; town: string }[]) {
      if (!active.has(r.member_id)) continue
      if (wantsDisasterNotify(active.get(r.member_id), 'notify_disaster_flood')) continue
      byTown.set(r.town, [...(byTown.get(r.town) ?? []), r.member_id])
    }

    const since = new Date(Date.now() - 10 * 60_000).toISOString()
    for (const [town, recipientIds] of byTown) {
      const linkUrl = `${input.linkBase}#d=${encodeURIComponent(`flood-near-${town}-b${input.bucket}`)}`
      const { data: recent } = await admin
        .from('notifications')
        .select('id')
        .eq('kind', 'disaster')
        .eq('link_url', linkUrl)
        .gte('created_at', since)
        .limit(1)
      if (recent && recent.length > 0) continue
      const title = input.title(town).slice(0, 200)
      const broadcastId = crypto.randomUUID()
      const { error: insertErr } = await admin.from('notifications').insert(
        recipientIds.map((recipientId) => ({
          recipient_id: recipientId,
          kind: 'disaster',
          title,
          body: input.body,
          link_url: linkUrl,
          broadcast_id: broadcastId,
        })),
      )
      if (insertErr) continue
      recipients += recipientIds.length
      pushed += await sendWebPushToMany({ recipientIds, title, body: input.body, url: linkUrl })
    }
    return { recipients, pushed }
  } catch {
    return empty
  }
}
