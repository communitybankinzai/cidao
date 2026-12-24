'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { insertNotification, notifyAllMembers } from '@/lib/notify'
import { nameWithSan } from '@/lib/honorific'
import { DISASTER_MAP_URL } from '@/lib/disaster-notify'
import { DISASTER_CATEGORIES } from '@/lib/disaster-notify-categories'
import { eventNotifyPrefs, type EventNotifyMode } from '@/lib/event-notify-mode'
import { REGISTER_CONFIRM_PUSH_KEY } from '@/lib/register-confirm-pref'
import { isGomiTown } from '@/lib/gomi'
import { BROADCAST_CHANNEL_LABEL, findBroadcastTopic, type BroadcastChannel } from '@/lib/broadcast-notify-prefs'
import { normalizeMobileCarriers } from '@/lib/mobile-carriers'

// 退会（ソフトデリート）。仕様書 v2.1 §4.4：退会から30日以内は復元可。
// 30日経過後の物理削除（匿名化）バッチは未実装のため、それまでは
// 再ログイン時に auth/callback で deleted_at をクリアして復元する運用。
export async function deleteAccount() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  // 団体代表者のまま退会すると organizations.representative_id が宙に浮くためブロック
  const { data: repOrgs } = await supabase
    .from('organizations')
    .select('name')
    .eq('representative_id', user.id)
    .limit(1)
  if (repOrgs && repOrgs.length > 0) {
    throw new Error(`団体「${repOrgs[0].name}」の代表者のため退会できません。先に管理者へ代表者の変更を依頼してください`)
  }

  const { error } = await supabase
    .from('members')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', user.id)
  if (error) throw new Error(`退会処理に失敗: ${error.message}`)

  await supabase.auth.signOut()
  redirect('/login?deleted=1')
}

type ProfileUpdate = {
  display_name: string
  real_name?: string | null     // 非公開（member_private テーブル）。受付での本人確認用
  residency_type: 'citizen' | 'related_population'
  relation_type?: string | null
  interests: string[]
  self_introduction?: string | null
  skills_text?: string | null
  contact_permission: boolean
  ranking_opt_in: boolean
  proposal_email: boolean       // 提案・投票のメール通知（contact_preferences.proposal_email）
  event_notify_mode: EventNotifyMode // 新着イベントの知らせ方（その都度／毎日18時にまとめて／受け取らない）。notify_event も一緒に保存する
  notify_freefree: boolean      // FreeFree掲示板の新着（contact_preferences.notify_freefree）
  mobile_carriers: string[]     // 使っている携帯会社（その会社の通信障害のプッシュの宛先。空＝選ばない）
}

export async function updateProfile(input: ProfileUpdate) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  // 興味分野は任意（2026-11-06）。空のままでも保存できる。
  if (input.display_name.trim().length === 0) {
    throw new Error('表示名を入力してください')
  }

  // contact_preferences は jsonb 丸ごと更新になるため、既存キーを保持してマージする
  // profile_confirmed_at は「表示名の確認を初めて済ませた瞬間」の判定に使う
  // （2026-11-28：仮登録・本登録の区別をやめた。判定は lib/member-onboarding.ts）
  const { data: current } = await (createServiceClient() ?? supabase)
    .from('members')
    .select('contact_preferences, profile_confirmed_at')
    .eq('id', user.id)
    .single()
  const prefs = {
    ...((current?.contact_preferences ?? {}) as Record<string, unknown>),
    proposal_email: input.proposal_email,
    ...eventNotifyPrefs(input.event_notify_mode),
    notify_freefree: input.notify_freefree,
  }

  const update: Record<string, unknown> = {
    display_name: input.display_name.trim(),
    residency_type: input.residency_type,
    relation_type: input.relation_type ?? null,
    interests: input.interests,
    self_introduction: input.self_introduction ?? null,
    skills_text: input.skills_text ?? null,
    contact_permission: input.contact_permission,
    // collaboration_consent（街活性室等への情報連携）は連携中止に伴い設定項目から削除（2026-07-25）。
    // DBカラムと既存値は保持するが、以後更新しない
    ranking_opt_in: input.ranking_opt_in,
    contact_preferences: prefs,
    mobile_carriers: normalizeMobileCarriers(input.mobile_carriers),
  }

  // 表示名の確認を初めて済ませた保存か（いまの値を読めなかったときは、通知を二重に出さないよう false）
  const firstConfirm = Boolean(current) && !current?.profile_confirmed_at
  if (firstConfirm) {
    update.profile_confirmed_at = new Date().toISOString()
  }

  const { error } = await supabase
    .from('members')
    .update(update)
    .eq('id', user.id)

  if (error) throw new Error(`プロフィール更新に失敗: ${error.message}`)

  // 表示名の確認を初めて済ませた瞬間に、一覧に載っていない人へ
  // 「一覧に載るには人材バンクでの公開が必要」をベル通知＋Webプッシュで案内する。
  // 登録確認メールが存在しない（LINEログイン一本化）ため、これが全員に届く唯一の案内経路
  if (firstConfirm) {
    // 全メンバーへ「新しい仲間が増えた」通知（ベル＋Webプッシュ）。
    // 最初の確認の瞬間だけ（表示名が LINE の名前のまま流れないよう、登録の瞬間には出さない）。以後のプロフィール編集では飛ばさない。
    //
    // この時点では「登録メンバー」一覧（/talent）にはまだ載らない。
    // 一覧は人材バンクで公開された紹介文（talent_profiles）を起点にしており、運営の承認が要るため。
    // リンクを付けると押しても本人が居ないので付けず、そのことを本文で説明する。
    // 一覧に載った瞬間の通知は、運営の承認時（talent-bank/profile/publish.ts の adminApprove）に本人へ出る
    const newName = input.display_name.trim()
    after(async () => {
      await notifyAllMembers({
        kind: 'member',
        topicKey: 'notify_member_new',
        actorId: user.id,
        title: `${nameWithSan(newName)}が新しく登録しました`,
        body: '「登録メンバー」一覧に載るのは、人材バンクで紹介文を公開した人です',
      })
    })

    const { data: myPr } = await supabase
      .from('member_profiles_pr')
      .select('member_id')
      .eq('member_id', user.id)
      .maybeSingle()
    if (!myPr) {
      await insertNotification({
        recipientId: user.id,
        kind: 'system',
        title: 'プロフィールの確認が完了しました🎉 「登録メンバー」一覧に載るには、人材バンクでの公開が必要です',
        body: '人材バンクで自己紹介を書いて紹介文を作り、公開を申請してください。運営が確認して承認すると一覧に載り、団体から活動の声がけが届くようになります。',
        linkUrl: '/me/talent',
      })
    }
  }

  // 実名（非公開）は member_private に upsert（RLS: 本人のみ書込可）
  if (input.real_name !== undefined) {
    const realName = input.real_name?.trim().slice(0, 50) || null
    const { error: privErr } = await supabase
      .from('member_private')
      .upsert(
        { member_id: user.id, real_name: realName, updated_at: new Date().toISOString() },
        { onConflict: 'member_id' },
      )
    if (privErr) throw new Error(`実名の保存に失敗: ${privErr.message}`)
  }

  revalidatePath('/me')
}

export async function updatePublicSettings(publicSettings: Record<string, 'public' | 'members_only' | 'consent_only' | 'private'>) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { error } = await supabase
    .from('members')
    .update({ public_settings: publicSettings })
    .eq('id', user.id)

  if (error) throw new Error(`公開範囲設定に失敗: ${error.message}`)
  revalidatePath('/me')
}

/**
 * 災害情報の通知の試験送信（本人宛てだけ・2026-10-12）。
 * マイメニューの「試験通知を自分に送る」から呼ぶ。ベル🔔とWebプッシュが実際に届くかを本人が確かめる用途。
 * - 宛先はログイン中の本人だけ（他の会員には絶対に送らない）
 * - 設定の保存前でも送れる（スイッチの状態は見ない）
 * - 連打は30秒に1回まで
 */
export async function sendDisasterTestNotification(): Promise<{ ok: boolean; message: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'ログインしてください' }

  const since = new Date(Date.now() - 30_000).toISOString()
  const { data: recent } = await supabase
    .from('notifications')
    .select('id')
    .eq('kind', 'disaster')
    .like('title', '【試験】%')
    .gte('created_at', since)
    .limit(1)
  if (recent && recent.length > 0) return { ok: false, message: '30秒ほど待ってからもう一度押してください' }

  const r = await insertNotification({
    recipientId: user.id,
    kind: 'disaster',
    title: '【試験】災害情報の通知のテストです',
    body: 'ベルとスマホ（プッシュ許可時）に届けば設定は正常です。実際の災害情報ではありません。',
    linkUrl: `${DISASTER_MAP_URL}#d=test`,
  })
  // 成否を正直に返す（以前は保存に失敗しても「送りました」と出していた）
  if (!r.inserted) {
    return {
      ok: false,
      message: `ベル🔔の保存に失敗しました（${r.error ?? '原因不明'}）。運営に連絡してください`,
    }
  }
  return {
    ok: true,
    message: r.pushed > 0
      ? `試験通知を送りました。ベル🔔と、プッシュ許可済みの${r.pushed}台に送信しました`
      : '試験通知をベル🔔に入れました。スマホへのプッシュは0台です（この端末で「プッシュ通知設定」を許可すると届きます）',
  }
}

/**
 * 災害情報の通知の希望と種類を保存する（マイページの通知欄・押した時点で保存。2026-10-12）。
 * - contact_preferences は jsonb 丸ごと更新になるため、既存キーを保持してマージする
 * - 種類（notify_disaster_*）は DISASTER_CATEGORIES に挙げたキーだけ受け付ける（任意のキーは書かせない）
 * - 親（notify_disaster）がOFFの間も、種類の以前の選択は残す
 */
export async function saveDisasterNotifyPrefs(input: {
  enabled: boolean
  kinds?: Record<string, boolean>
}): Promise<{ ok: boolean; message: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'ログインしてください' }

  const { data: current } = await (createServiceClient() ?? supabase)
    .from('members')
    .select('contact_preferences')
    .eq('id', user.id)
    .single()
  const prefs: Record<string, unknown> = {
    ...((current?.contact_preferences ?? {}) as Record<string, unknown>),
    notify_disaster: input.enabled === true,
  }
  for (const c of DISASTER_CATEGORIES) {
    if (input.kinds && typeof input.kinds[c.prefKey] === 'boolean') prefs[c.prefKey] = input.kinds[c.prefKey]
  }
  const { error } = await supabase.from('members').update({ contact_preferences: prefs }).eq('id', user.id)
  if (error) return { ok: false, message: `保存できませんでした：${error.message}` }
  revalidatePath('/me')
  return { ok: true, message: '保存しました' }
}

/**
 * イベントを登録したときの確認通知を、スマホにも鳴らすかを保存する（マイページの通知欄・押した時点で保存）。
 * - false ならアプリ内のベル🔔にだけ届く。true（初期）は従来どおりスマホにも鳴らす
 * - contact_preferences は jsonb 丸ごと更新になるため、既存キーを保持してマージする
 */
export async function saveRegisterConfirmPref(input: { push: boolean }): Promise<{ ok: boolean; message: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'ログインしてください' }

  const { data: current } = await (createServiceClient() ?? supabase)
    .from('members')
    .select('contact_preferences')
    .eq('id', user.id)
    .single()
  const prefs: Record<string, unknown> = {
    ...((current?.contact_preferences ?? {}) as Record<string, unknown>),
    [REGISTER_CONFIRM_PUSH_KEY]: input.push === true,
  }
  const { error } = await supabase.from('members').update({ contact_preferences: prefs }).eq('id', user.id)
  if (error) return { ok: false, message: `保存できませんでした：${error.message}` }
  revalidatePath('/me')
  return { ok: true, message: input.push === true ? '保存しました（スマホにも通知します）' : '保存しました（ベル🔔だけに届きます）' }
}

/**
 * 全会員向けの自動通知（新しい団体・提案・会員の本登録など）の届け方を、種類ごとに保存する
 * （マイページの「お知らせの届け方」・押した時点で保存）。
 * - 種類と届け方は BROADCAST_TOPICS に挙げたものだけ受け付ける（任意のキー・値は書かせない）
 * - contact_preferences は jsonb 丸ごと更新になるため、既存キーを保持してマージする
 */
export async function saveBroadcastNotifyPref(input: { key: string; channel: string }): Promise<{ ok: boolean; message: string }> {
  const topic = findBroadcastTopic(input.key)
  if (!topic) return { ok: false, message: '設定の種類が正しくありません' }
  if (!topic.channels.includes(input.channel as BroadcastChannel)) {
    return { ok: false, message: 'この種類では選べない届け方です' }
  }
  const channel = input.channel as BroadcastChannel

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'ログインしてください' }

  const { data: current } = await (createServiceClient() ?? supabase)
    .from('members')
    .select('contact_preferences')
    .eq('id', user.id)
    .single()
  const prefs: Record<string, unknown> = {
    ...((current?.contact_preferences ?? {}) as Record<string, unknown>),
    [topic.key]: channel,
  }
  const { error } = await supabase.from('members').update({ contact_preferences: prefs }).eq('id', user.id)
  if (error) return { ok: false, message: `保存できませんでした：${error.message}` }
  revalidatePath('/me')
  return { ok: true, message: `保存しました（${topic.label}：${BROADCAST_CHANNEL_LABEL[channel]}）` }
}

/**
 * ごみの日の町名と、前日18時のお知らせを受け取るかを保存する（マイページ・押した時点で保存。2026-12-07 事業主決定A）。
 * - 町名は本人と管理者だけが読める member_residence に入れる（RLS：本人だけが書ける）
 * - 町名は市の表にあるものだけ受け付ける。空にすると町名を消し、お知らせも止める
 * - 町名が無いままお知らせだけ入れることはできない
 * - flood は「近くの冠水道路のお知らせ」（member_residence.flood_notify・2026-12-07 追加）
 * - rain は「雨の前のお知らせ」（member_residence.rain_notify・2026-12-19 追加）
 */
export async function saveGomiPrefs(input: { town: string; notify: boolean; flood?: boolean; bouhan?: boolean; rain?: boolean }): Promise<{ ok: boolean; message: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'ログインしてください' }

  const town = (input.town ?? '').trim()
  if (town !== '' && !isGomiTown(town)) return { ok: false, message: '町名を一覧から選んでください' }
  const notify = town !== '' && input.notify === true
  // 近くの冠水道路のお知らせ（2026-12-07 事業主決定A）。渡されなかったときは今の値を変えない
  const flood = input.flood === undefined ? undefined : town !== '' && input.flood === true
  // 近くの不審者情報のお知らせ（2026-12-08 事業主決定A）。渡されなかったときは今の値を変えない
  const bouhan = input.bouhan === undefined ? undefined : town !== '' && input.bouhan === true
  // 雨の前のお知らせ（2026-12-19 事業主決定B）。渡されなかったときは今の値を変えない
  const rain = input.rain === undefined ? undefined : town !== '' && input.rain === true

  const { error } = await supabase
    .from('member_residence')
    .upsert(
      { member_id: user.id, town: town || null, gomi_notify: notify, ...(flood === undefined ? {} : { flood_notify: flood }), ...(bouhan === undefined ? {} : { bouhan_notify: bouhan }), ...(rain === undefined ? {} : { rain_notify: rain }), ...(town ? {} : { flood_notify: false, bouhan_notify: false, rain_notify: false }) },
      { onConflict: 'member_id' },
    )
  if (error) return { ok: false, message: `保存できませんでした：${error.message}` }
  revalidatePath('/me')
  if (!town) return { ok: true, message: '町名を消しました。お知らせも止めました' }
  if (bouhan !== undefined) return { ok: true, message: bouhan ? `保存しました。${town}の近くの不審者の情報をお知らせします` : '保存しました' }
  if (flood !== undefined) return { ok: true, message: flood ? `保存しました。${town}の近くの冠水道路をお知らせします` : '保存しました' }
  return { ok: true, message: notify ? `保存しました。前の日の18時に${town}のごみの日をお知らせします` : '保存しました' }
}

/**
 * 雨の前のお知らせ（member_residence.rain_notify）だけを切り替える（天気のページのスイッチ・2026-12-21 事業主決定A「その場で切替」）。
 * - 町名・ごみの日などほかの設定は触らない（画面が古い町名を持っていても書き換えないように、町名はサーバーで読む）
 * - 町名が無いときはオンにできない（マイページで町名を選んでもらう）
 */
export async function saveRainNotify(rain: boolean): Promise<{ ok: boolean; message: string; rain?: boolean }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'ログインしてください' }

  const { data: row, error: readError } = await supabase.from('member_residence').select('town').eq('member_id', user.id).maybeSingle()
  if (readError) return { ok: false, message: `読み込めませんでした：${readError.message}` }
  const town = isGomiTown(row?.town) ? row.town : ''
  if (rain && !town) return { ok: false, message: 'マイページで町名を選ぶと受け取れます' }

  const { error } = await supabase.from('member_residence').update({ rain_notify: rain && town !== '' }).eq('member_id', user.id)
  if (error) return { ok: false, message: `保存できませんでした：${error.message}` }
  revalidatePath('/me')
  return { ok: true, rain: rain && town !== '', message: rain ? `オンにしました。${town}に雨が降りだしそうなときにお知らせします` : 'オフにしました' }
}
