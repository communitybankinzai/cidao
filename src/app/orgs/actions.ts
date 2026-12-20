'use server'

import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { canUserEditOrg } from '@/lib/org-permissions'
import { nameWithSan } from '@/lib/honorific'
import { notifyAllMembers, insertNotification } from '@/lib/notify'
import { announceOrgToSns } from '@/lib/sns-announce'
import { TYPE_LABEL } from '@/lib/org-labels'
import { recordWrite } from '@/lib/audit'
import { isAwaitingRepresentative } from '@/lib/org-placeholder'
import { acceptsInterest, canAcceptJoin } from '@/lib/org-interest'
import { shouldDeleteOnReject, shouldPublishOnApprove } from '@/lib/org-visibility'
import { orgSnsShareOnCreate } from '@/lib/org-sns-share'
import { buildReviewText, textChanged } from '@/lib/content-review'
import { reviewPost } from '@/lib/content-review-run'

/**
 * 団体への所属申告・参加申請が入ったことを CiDAO 管理者へ知らせる。
 * これが無かったため /admin/claims に7件の申請が42〜46日たまっていた（2026-09-09 発覚）。
 * 申請は本人の生活時間で起きるので、管理画面を見に行く運用に依存させない。
 */
async function notifyAdminsOfClaim(orgIds: string[], actorId: string, autoConfirmed = false) {
  if (orgIds.length === 0) return
  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch {
    return  // service role 未設定の環境では通知を諦める（申請そのものは成立させる）
  }
  const [{ data: admins }, { data: orgs }, { data: me }] = await Promise.all([
    admin.from('members').select('id').not('admin_role', 'is', null),
    admin.from('organizations').select('id, name').in('id', orgIds),
    admin.from('members').select('display_name').eq('id', actorId).maybeSingle(),
  ])
  if (!admins?.length) return
  const names = (orgs ?? []).map((o) => o.name).join('、') || '団体'
  const who = me?.display_name ? nameWithSan(me.display_name) : '会員'
  await Promise.all(
    admins
      .filter((a) => a.id !== actorId)
      .map((a) =>
        insertNotification({
          recipientId: a.id,
          actorId,
          kind: 'system',
          title: autoConfirmed
            ? `${who}の団体「${names}」への所属申告を、自動で承認しました`
            : `${who}から団体「${names}」への所属申告が届きました`,
          body: autoConfirmed
            ? '運営の操作は要りません。内容に心当たりがないときだけ、団体ページをご確認ください'
            : '管理画面の「所属申告」から承認・却下できます（すでに代表者がいる団体への代表者の申告です）',
          linkUrl: autoConfirmed && orgIds.length === 1 ? `/orgs/${orgIds[0]}` : '/admin/claims',
        }),
      ),
  )
}

type OrgInput = {
  name: string
  type: 'civic_group' | 'business' | 'government'  // 印西市市民活動推進条例 第2条準拠
  legal_form?: string
  description?: string
  inzai_registration_number?: string
  contact_email?: string
  contact_url?: string
  categories: string[]
  // 作成者が自分を代表者として申告するかどうか。
  // true: representative_id=user, membership role='representative'
  // false: representative_id=null, membership role='member'（情報を入れた人 / 会員扱い）
  as_representative: boolean
  // CBI公式SNSで紹介してよいか（登録画面のチェック。初期はオン）。
  // 運営が代表者としてではなく登録した団体は、この値を使わず「団体に聞いていない」（null）で保存する
  sns_share?: boolean
}

export async function createOrganization(input: OrgInput) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { data: member } = await supabase
    .from('members')
    .select('admin_role')
    .eq('id', user.id)
    .single()
  if (!member) throw new Error('メンバー情報が見つかりません')

  // 登録した団体は、運営でも一般の会員でも、その場で公開する（自動承認・2026-11-16）。
  // 以前は一般の会員の登録を承認待ちにしていたが、承認の画面の不具合と通知の抜けで
  // 3件が17〜33日のあいだ誰にも気づかれなかった。待たせない形を既定にし、
  // 問題のある登録は運営が /admin/orgs から非公開にする（後から外す）。
  const isAdmin = !!member.admin_role
  const asRep = !!input.as_representative
  const nowIso = new Date().toISOString()

  // 一般の会員は RLS のうえで「公開の団体」「承認済みの所属」を自分では作れない
  // （orgs_insert_email_only は public_flag=false のみ）。本人確認と tier の検査を上で済ませたうえで、
  // 一般の会員の分だけ service_role で書く。ID は先に自分で決め、読み返さずに挿入する。
  const writer = isAdmin ? supabase : createAdminClient()
  const orgId = crypto.randomUUID()
  const org = { id: orgId }
  const { error } = await writer
    .from('organizations')
    .insert({
      id: orgId,
      name: input.name,
      type: input.type,
      legal_form: input.legal_form || null,
      description: input.description ?? null,
      inzai_registration_number: input.inzai_registration_number || null,
      contact_email: input.contact_email || null,
      contact_url: input.contact_url || null,
      public_flag: true,
      sns_share: orgSnsShareOnCreate({ isAdmin, asRepresentative: asRep, checked: input.sns_share !== false }),
      // 代表者として申告した場合のみ自分を representative_id にセット。
      // そうでない場合は NULL（後から admin/me/edit で代表者が確定）。
      representative_id: asRep ? user.id : null,
    })
  if (error) throw new Error(`団体作成失敗: ${error.message}`)

  // approved_by が空＝運営の操作を経ない自動承認
  const { error: memError } = await writer.from('memberships').insert({
    org_id: org.id,
    member_id: user.id,
    role: asRep ? 'representative' : 'member',
    status: 'confirmed',
    approved_at: nowIso,
    approved_by: isAdmin ? user.id : null,
    display_in_org: true,
  })
  if (memError) throw new Error(`所属の登録失敗: ${memError.message}`)

  if (input.categories.length > 0) {
    // 活動分野の書込は代表者権限（is_org_representative）が要り、申告直後の本人は通らない。
    // 上で本人が作った団体（org.id は自分で採番）への書込に限り、service_role で保存する。
    const { error: catError } = await createAdminClient()
      .from('organization_categories')
      .insert(input.categories.map((c, i) => ({ org_id: org.id, category: c, is_primary: i === 0 })))
    if (catError) throw new Error(`活動分野の保存失敗: ${catError.message}`)
  }

  // 全メンバーへ新着通知（ベル＋Webプッシュ）。運営にもここで届くので、新しい登録を見落とさない。
  after(async () => {
    // 投稿の自動類別（2026-11-22）。確度の高い重い区分は運営非公開（hidden_by_admin）で止め、全会員への通知・SNS の下書きは出さない
    const review = await reviewPost({
      targetType: 'org', targetId: org.id, action: 'create', authorId: user.id,
      title: input.name, text: buildReviewText([input.name, input.description]),
    })
    if (review.held) return
    await notifyAllMembers({
      kind: 'org',
      topicKey: 'notify_org_new',
      actorId: user.id,
      title: `新しい団体「${input.name}」が登録されました`,
      body: TYPE_LABEL[input.type] ?? undefined,
      linkUrl: `/orgs/${org.id}`,
    })
    // SNS紹介の下書きも作る（承認制・管理者へ通知。best-effort）
    await announceOrgToSns({ id: org.id, name: input.name })
  })

  // redirect() は例外を投げるので、記録はその前に済ませる
  await recordWrite({
    actorId: user.id,
    action: 'org.create',
    targetType: 'org',
    targetId: org.id,
    detail: { name: input.name, type: input.type },
    isAdmin: !!isAdmin,
  })

  revalidatePath('/orgs')
  revalidatePath('/admin/claims')
  redirect(`/orgs/${org.id}`)
}

/**
 * 「人材バンクとしてこの団体で活動したい」というソフトな意思表示。
 * memberships は作らない（正式加入は別 flow）。
 * - org_interests に1行 INSERT
 * - 団体に contact_email があれば Resend で通知
 * - 本人にも控えメール
 * メール送信は best-effort（失敗してもDB は INSERT 済みなのでユーザーには成功扱い、err は email_error 列に保存）。
 */
export async function expressInterest(orgId: string, message: string, contactOk: boolean) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const trimmed = message.trim()
  if (trimmed.length < 1 || trimmed.length > 400) {
    throw new Error('メッセージは 1〜400 字で入力してください')
  }

  const { data: member } = await supabase
    .from('members')
    .select('display_name')
    .eq('id', user.id)
    .single()
  if (!member) throw new Error('メンバー情報が見つかりません')

  const { data: org } = await supabase
    .from('organizations')
    .select('id, name, contact_email, representative_id, recruitment_status')
    .eq('id', orgId)
    .single()
  if (!org) throw new Error('団体が見つかりません')
  // 画面で申し出の欄を出さない団体（届け先がない・募集していない）への送信は止める（2026-12-20）
  if (!acceptsInterest(org.recruitment_status, org.representative_id)) {
    throw new Error('この団体は、いまは CiDAO から申し出を受け付けていません')
  }

  const { data: inserted, error: insertErr } = await supabase
    .from('org_interests')
    .insert({
      org_id: orgId,
      member_id: user.id,
      message: trimmed,
      contact_ok: contactOk,
    })
    .select('id')
    .single()
  if (insertErr) throw new Error(`応募の保存に失敗: ${insertErr.message}`)

  let emailSentAt: string | null = null
  let emailError: string | null = null

  if (org.contact_email && contactOk) {
    try {
      const apiKey = process.env.RESEND_API_KEY
      const from = process.env.MAIL_FROM
      if (apiKey && from) {
        const { Resend } = await import('resend')
        const resend = new Resend(apiKey)
        const senderEmail = user.email ?? '(連絡先非公開)'
        const orgUrl = `https://cidao.vercel.app/orgs/${orgId}`
        const orgInterestsUrl = `https://cidao.vercel.app/orgs/${orgId}#interests`

        const { error: sendErr } = await resend.emails.send({
          from,
          to: org.contact_email,
          subject: `【CiDAO 登録メンバー】${nameWithSan(member.display_name)}から「活動に参加したい」との申し出があります`,
          text: [
            `${org.name} ご担当者様`,
            ``,
            `CiDAO（市民DAO）の登録メンバーから、貴団体への参加意思が届きました。`,
            ``,
            `─────────────────────────────`,
            `差出人: ${member.display_name}`,
            `連絡先: ${senderEmail}`,
            `─────────────────────────────`,
            `メッセージ：`,
            ``,
            trimmed,
            ``,
            `─────────────────────────────`,
            ``,
            `団体ページ（CiDAO）: ${orgUrl}`,
            `応募一覧（要ログイン）: ${orgInterestsUrl}`,
            ``,
            `※ このメールは CiDAO の登録メンバー機能による自動通知です。`,
            `※ 受信を停止したい場合は CiDAO サイトの団体編集画面で contact_email を変更してください。`,
            ``,
            `Community Bank INZAI (CBI) / CiDAO`,
          ].join('\n'),
          replyTo: senderEmail !== '(連絡先非公開)' ? senderEmail : undefined,
        })
        if (sendErr) {
          emailError = sendErr.message ?? 'resend send failed'
        } else {
          emailSentAt = new Date().toISOString()
        }
      } else {
        emailError = 'RESEND_API_KEY or MAIL_FROM not configured'
      }
    } catch (e) {
      emailError = e instanceof Error ? e.message : String(e)
    }
  } else if (!org.contact_email) {
    emailError = 'org has no contact_email'
  }

  // 送信結果を行に書き戻す（best-effort）
  if (inserted) {
    await supabase
      .from('org_interests')
      .update({ email_sent_at: emailSentAt, email_error: emailError })
      .eq('id', inserted.id)
  }

  revalidatePath(`/orgs/${orgId}`)
  return {
    ok: true,
    emailSent: !!emailSentAt,
    emailError,
    hasOrgEmail: !!org.contact_email,
  }
}

export async function leaveOrg(orgId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  // 団体の代表者は脱退不可（organizations.representative_id の FK が残るため、先に代表変更が必要）
  const { data: org } = await supabase
    .from('organizations')
    .select('representative_id, name')
    .eq('id', orgId)
    .single()
  if (org?.representative_id === user.id) {
    throw new Error('団体の代表者は脱退できません。先に管理者へ代表者の変更を依頼してください')
  }

  const { error } = await supabase
    .from('memberships')
    .update({ left_at: new Date().toISOString() })
    .eq('org_id', orgId)
    .eq('member_id', user.id)
    .is('left_at', null)
  if (error) throw new Error(`脱退に失敗: ${error.message}`)

  revalidatePath('/me/edit')
  revalidatePath('/me')
  revalidatePath(`/orgs/${orgId}`)
}

type AutoClaim = { org_id: string; role: 'representative' | 'member' }

/**
 * 所属の申告・参加の申請を、運営の操作を待たずにその場で承認済みにする（2026-11-18 事業主決定「全ていったん自動化」）。
 * 会員が登録したのに、運営が気づくまで何も起きない、という止まり方をなくすため。
 * 例外：すでに別の代表者（承認済み）がいる団体への「代表者としての申告」は、代表の交代にあたるので承認待ちに残す
 * （個人の認証と、団体の代表権の確認は別の話。乗っ取りを防ぐ）。
 * 戻り値は、承認済みにできた団体と、承認待ちに残した団体の id。
 */
async function autoConfirmClaims(claims: AutoClaim[], memberId: string): Promise<{ confirmed: string[]; held: string[] }> {
  const confirmed: string[] = []
  const held: string[] = []
  let db: ReturnType<typeof createAdminClient>
  try {
    db = createAdminClient()
  } catch {
    return { confirmed, held: claims.map((c) => c.org_id) }  // service role 未設定なら、従来どおり承認待ち
  }
  for (const c of claims) {
    try {
      if (c.role === 'representative') {
        const { data: reps } = await db
          .from('memberships')
          .select('member_id')
          .eq('org_id', c.org_id)
          .eq('role', 'representative')
          .eq('status', 'confirmed')
          .is('left_at', null)
          .neq('member_id', memberId)
          .limit(1)
        if (reps && reps.length > 0) {
          held.push(c.org_id)
          continue
        }
      }
      const { data: ok } = await db
        .from('memberships')
        .update({ status: 'confirmed', approved_at: new Date().toISOString(), approved_by: null })
        .eq('org_id', c.org_id)
        .eq('member_id', memberId)
        .eq('status', 'claimed')
        .select('member_id')
      if (!ok || ok.length === 0) {
        held.push(c.org_id)
        continue
      }
      confirmed.push(c.org_id)
      if (c.role === 'representative') {
        const { data: org } = await db
          .from('organizations')
          .select('representative_id, public_flag, hidden_by_admin')
          .eq('id', c.org_id)
          .single()
        if (org) {
          const updates: { representative_id?: string; public_flag?: boolean } = {}
          if (isAwaitingRepresentative(org.representative_id)) updates.representative_id = memberId
          if (shouldPublishOnApprove(org)) updates.public_flag = true
          if (Object.keys(updates).length > 0) await db.from('organizations').update(updates).eq('id', c.org_id)
        }
      }
    } catch {
      held.push(c.org_id)
    }
  }
  return { confirmed, held }
}

export async function requestJoinOrg(orgId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  // (org_id, member_id) は memberships の主キー。再申請で duplicate 500 にならないよう
  // 既存行を必ず先に見て、状態別に処理する。
  const { data: existing } = await supabase
    .from('memberships')
    .select('status, role, left_at')
    .eq('org_id', orgId)
    .eq('member_id', user.id)
    .maybeSingle()

  if (existing && existing.left_at === null) {
    // 既に active（申請中 or 承認済み）→ 何もしない冪等
    revalidatePath(`/orgs/${orgId}`)
    return { alreadyExists: true, status: existing.status, role: existing.role }
  }

  // 代表者のいない団体への参加は受け付けない（団体が知らないまま CiDAO 上だけ「参加」になるため・2026-12-20 事業主決定A）
  const { data: target } = await supabase.from('organizations').select('representative_id').eq('id', orgId).maybeSingle()
  if (!target || !canAcceptJoin(target.representative_id)) {
    throw new Error('この団体は CiDAO 上の代表者がまだいないため、CiDAO からは参加の申し込みができません')
  }

  if (existing && existing.left_at !== null) {
    // 過去に脱退済 → 「再加入」として更新（status='claimed' で承認待ちに戻す）
    const { error } = await supabase
      .from('memberships')
      .update({
        status: 'claimed',
        role: 'member',
        left_at: null,
        approved_at: null,
        approved_by: null,
      })
      .eq('org_id', orgId)
      .eq('member_id', user.id)
    if (error) throw new Error(`再加入申請失敗: ${error.message}`)
    const rejoin = await autoConfirmClaims([{ org_id: orgId, role: 'member' }], user.id)
    after(async () => { await notifyAdminsOfClaim([orgId], user.id, rejoin.confirmed.length > 0) })
    revalidatePath(`/orgs/${orgId}`)
    return { alreadyExists: false, status: rejoin.confirmed.length > 0 ? ('confirmed' as const) : ('claimed' as const), role: 'member' as const }
  }

  const { error } = await supabase.from('memberships').insert({
    org_id: orgId,
    member_id: user.id,
    role: 'member',
    status: 'claimed',
  })
  if (error) throw new Error(`参加申請失敗: ${error.message}`)
  const joined = await autoConfirmClaims([{ org_id: orgId, role: 'member' }], user.id)
  after(async () => { await notifyAdminsOfClaim([orgId], user.id, joined.confirmed.length > 0) })
  revalidatePath(`/orgs/${orgId}`)
  revalidatePath('/admin/claims')
  return { alreadyExists: false, status: joined.confirmed.length > 0 ? ('confirmed' as const) : ('claimed' as const), role: 'member' as const }
}

export type OrgClaim = { org_id: string; as_representative: boolean }

export async function claimMemberships(claims: OrgClaim[]) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  if (!Array.isArray(claims) || claims.length === 0) return { inserted: 0 }

  // 既存 membership がある org は除外（重複申告防止）
  const orgIds = claims.map((c) => c.org_id)
  const { data: existing } = await supabase
    .from('memberships')
    .select('org_id')
    .eq('member_id', user.id)
    .in('org_id', orgIds)
    .is('left_at', null)

  const skip = new Set((existing ?? []).map((r) => r.org_id))
  const toInsert = claims
    .filter((c) => !skip.has(c.org_id))
    .map((c) => ({
      org_id: c.org_id,
      member_id: user.id,
      role: c.as_representative ? ('representative' as const) : ('member' as const),
      status: 'claimed' as const,
    }))

  if (toInsert.length === 0) return { inserted: 0, skipped: claims.length }

  const { error } = await supabase.from('memberships').insert(toInsert)
  if (error) throw new Error(`所属申告失敗: ${error.message}`)

  const auto = await autoConfirmClaims(toInsert.map((t) => ({ org_id: t.org_id, role: t.role })), user.id)
  after(async () => {
    await notifyAdminsOfClaim(auto.confirmed, user.id, true)
    await notifyAdminsOfClaim(auto.held, user.id, false)
  })
  revalidatePath('/me')
  revalidatePath('/orgs')
  revalidatePath('/admin/claims')
  return { inserted: toInsert.length, skipped: claims.length - toInsert.length, confirmed: auto.confirmed.length, held: auto.held.length }
}

export async function approveClaim(orgId: string, memberId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { data: isAdmin } = await supabase.rpc('is_admin')
  if (!isAdmin) throw new Error('管理者権限が必要です')

  // 運営は RLS のうえで他人の所属（memberships）を更新・削除できず、非公開の団体も読めない。
  // 利用者のセッションのままだと、承認・却下を押しても何も変わらないのにエラーも出ない（2026-11-16 発覚）。
  // 上で運営であることを確かめたうえで、ここから先の読み書きは service_role で行う。
  const db = createAdminClient()

  const { data: row } = await db
    .from('memberships')
    .select('role')
    .eq('org_id', orgId)
    .eq('member_id', memberId)
    .single()

  const { data: approved, error } = await db
    .from('memberships')
    .update({ status: 'confirmed', approved_at: new Date().toISOString(), approved_by: user.id })
    .eq('org_id', orgId)
    .eq('member_id', memberId)
    .select('member_id')
  if (error) throw new Error(`承認失敗: ${error.message}`)
  // 1件も変わらなかったら成功扱いにしない（黙って何も起きないのを防ぐ）
  if (!approved || approved.length === 0) throw new Error('承認失敗: 対象の申告が見つかりません')

  // 誰が承認したかを運営どうしで分かるようにする（管理画面「最近の処理」に出す）
  await recordWrite({
    actorId: user.id,
    action: 'claim.approve',
    targetType: 'membership',
    targetId: orgId,
    detail: { org_id: orgId, member_id: memberId, role: row?.role ?? null },
    isAdmin: true,
  })

  // 代表者承認時、その団体に既存代表者がいなければ representative_id を更新。
  // また public_flag=false の新規団体ならここで公開する。
  if (row?.role === 'representative') {
    const { data: org } = await db
      .from('organizations')
      .select('representative_id, public_flag, hidden_by_admin, name, type')
      .eq('id', orgId)
      .single()
    if (org) {
      const updates: { representative_id?: string; public_flag?: boolean } = {}
      // 代理登録された団体には placeholder の代表者IDが入っている。空のときだけ更新していると
      // 承認しても「代表者の更新をお待ちしています」の表示が残るため、placeholder も置き換える。
      if (isAwaitingRepresentative(org.representative_id)) updates.representative_id = memberId
      // 運営が非公開にした団体（hidden_by_admin）は、承認しても公開に戻さない。戻すのは /admin/orgs から。
      if (shouldPublishOnApprove(org)) updates.public_flag = true
      if (Object.keys(updates).length > 0) {
        await db.from('organizations').update(updates).eq('id', orgId)
      }
      // 承認によって初めて公開された団体だけ、全メンバーへ新着通知を出す
      if (updates.public_flag) {
        after(async () => {
          await notifyAllMembers({
            kind: 'org',
            topicKey: 'notify_org_new',
            actorId: user.id,
            title: `新しい団体「${org.name}」が登録されました`,
            body: TYPE_LABEL[org.type] ?? undefined,
            linkUrl: `/orgs/${orgId}`,
          })
          // SNS紹介の下書きも作る（承認制・管理者へ通知。best-effort）
          await announceOrgToSns({ id: orgId, name: String(org.name) })
        })
      }
    }
  }

  // 申請者本人へ承認を知らせる。これが無いと、承認されたことに本人が気づけない
  after(async () => {
    const { data: o } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle()
    await insertNotification({
      recipientId: memberId,
      actorId: user.id,
      kind: 'system',
      title: `団体「${o?.name ?? ''}」への所属申告が承認されました`,
      body: row?.role === 'representative'
        ? '団体ページの情報をご自身で編集できるようになりました'
        : undefined,
      linkUrl: `/orgs/${orgId}`,
    })
  })

  revalidatePath('/admin/claims')
  revalidatePath('/orgs')
  revalidatePath(`/orgs/${orgId}`)
}

export async function rejectClaim(orgId: string, memberId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { data: isAdmin } = await supabase.rpc('is_admin')
  if (!isAdmin) throw new Error('管理者権限が必要です')

  // 運営は RLS のうえで他人の所属（memberships）を更新・削除できず、非公開の団体も読めない。
  // 利用者のセッションのままだと、承認・却下を押しても何も変わらないのにエラーも出ない（2026-11-16 発覚）。
  // 上で運営であることを確かめたうえで、ここから先の読み書きは service_role で行う。
  const db = createAdminClient()

  // 却下すると申告の行（と未公開の団体）が消えるので、名前は消す前に控えておく
  const { data: before } = await db
    .from('memberships')
    .select('role, organizations(name), members!memberships_member_id_fkey(display_name)')
    .eq('org_id', orgId)
    .eq('member_id', memberId)
    .maybeSingle()

  const { data: rejected, error } = await db
    .from('memberships')
    .delete()
    .eq('org_id', orgId)
    .eq('member_id', memberId)
    .eq('status', 'claimed')
    .select('member_id')
  if (error) throw new Error(`却下失敗: ${error.message}`)
  if (!rejected || rejected.length === 0) throw new Error('却下失敗: 対象の申告が見つかりません')

  // 誰が却下したかを運営どうしで分かるようにする（管理画面「最近の処理」に出す）
  await recordWrite({
    actorId: user.id,
    action: 'claim.reject',
    targetType: 'membership',
    targetId: orgId,
    detail: {
      org_id: orgId,
      member_id: memberId,
      role: before?.role ?? null,
      org_name: (before?.organizations as unknown as { name?: string } | null)?.name ?? null,
      member_name: (before?.members as unknown as { display_name?: string } | null)?.display_name ?? null,
    },
    isAdmin: true,
  })

  // 未公開（申告中）の新規団体で、承認済のメンバーが他に居なければ団体ごと削除
  const { data: org } = await db
    .from('organizations')
    .select('public_flag, hidden_by_admin')
    .eq('id', orgId)
    .single()
  if (org && !org.public_flag) {
    const { data: confirmed } = await db
      .from('memberships')
      .select('member_id')
      .eq('org_id', orgId)
      .eq('status', 'confirmed')
      .limit(1)
    // 運営が非公開にした団体（hidden_by_admin）は、会員が0人でも削除しない。
    if (shouldDeleteOnReject(org, confirmed?.length ?? 0)) {
      await db.from('organization_categories').delete().eq('org_id', orgId)
      await db.from('memberships').delete().eq('org_id', orgId)
      await db.from('organizations').delete().eq('id', orgId)
    }
  }

  revalidatePath('/admin/claims')
  revalidatePath('/orgs')
}

// 自動拡充された情報を「正しい」と確認するアクション（編集権者のみ）。
// 内容変更なしで info_verified を立てる軽量経路。本格的に直したい人は /orgs/[id]/edit を使う。
export async function verifyOrgInfo(orgId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { data: org } = await supabase
    .from('organizations')
    .select('id, representative_id, contact_email, name')
    .eq('id', orgId)
    .single()
  if (!org) throw new Error('団体が見つかりません')

  const allowed = await canUserEditOrg(supabase, org, user.id, user.email ?? null)
  if (!allowed) throw new Error('この団体の情報を確認する権限がありません')

  const { error } = await supabase
    .from('organizations')
    .update({ info_verified: true })
    .eq('id', orgId)
  if (error) throw new Error(`確認失敗: ${error.message}`)

  revalidatePath(`/orgs/${orgId}`)
}

// 団体情報の編集（編集権者のみ）。任意フィールドだけ送れば良い。
// 編集が行われた＝代表者が内容を承認したものとして info_verified=true にする。
export type OrgEditInput = {
  description?: string | null
  website_url?: string | null
  sns_links?: Record<string, string> | null
  activity_detail?: string | null
  activity_area?: string | null
  contact_email?: string | null
  contact_url?: string | null
  legal_form?: string | null
  inzai_registration_number?: string | null
  logo_url?: string | null
  recruitment_status?: string | null
}

// organizations.recruitment_status は enum + not null default 'unknown'。
// 想定外の値が来たら 'unknown' に倒す（DB エラーで保存全体を落とさないため）
const RECRUITMENT_STATUS_VALUES = ['open', 'closed', 'invitation_only', 'unknown'] as const

export async function updateOrgInfo(orgId: string, input: OrgEditInput) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { data: org } = await supabase
    .from('organizations')
    .select('id, representative_id, contact_email, name, public_flag, description, activity_detail, activity_area')
    .eq('id', orgId)
    .single()
  if (!org) throw new Error('団体が見つかりません')

  const allowed = await canUserEditOrg(supabase, org, user.id, user.email ?? null)
  if (!allowed) throw new Error('この団体を編集する権限がありません')

  // クリーンアップ：空文字は NULL に
  const clean = (v: string | null | undefined) => {
    if (v == null) return null
    const t = v.trim()
    return t === '' ? null : t
  }

  const updates: Record<string, unknown> = { info_verified: true }
  if (input.description !== undefined) updates.description = clean(input.description)
  if (input.website_url !== undefined) updates.website_url = clean(input.website_url)
  if (input.activity_detail !== undefined) updates.activity_detail = clean(input.activity_detail)
  if (input.activity_area !== undefined) updates.activity_area = clean(input.activity_area)
  if (input.contact_email !== undefined) updates.contact_email = clean(input.contact_email)
  if (input.contact_url !== undefined) updates.contact_url = clean(input.contact_url)
  if (input.legal_form !== undefined) updates.legal_form = clean(input.legal_form)
  if (input.inzai_registration_number !== undefined) updates.inzai_registration_number = clean(input.inzai_registration_number)
  if (input.logo_url !== undefined) updates.logo_url = clean(input.logo_url)
  if (input.recruitment_status !== undefined) {
    const v = clean(input.recruitment_status)
    updates.recruitment_status =
      v && (RECRUITMENT_STATUS_VALUES as readonly string[]).includes(v) ? v : 'unknown'
  }
  if (input.sns_links !== undefined) {
    if (!input.sns_links) {
      updates.sns_links = {}
    } else {
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(input.sns_links)) {
        const c = clean(v)
        if (c) out[k] = c
      }
      updates.sns_links = out
    }
  }

  const { error } = await supabase.from('organizations').update(updates).eq('id', orgId)
  if (error) throw new Error(`更新失敗: ${error.message}`)

  // 公開済みの団体だけ、更新をベルで知らせる。
  // 更新は編集のたびに起きるので Webプッシュは鳴らさず（push: false）、
  // さらに同じ団体は6時間に1回までに抑える（連続編集で通知が埋まるのを防ぐ）
  if (org.public_flag) {
    // 紹介文（説明・活動の詳しい内容・活動地域）が変わったときだけ、先に自動類別する（2026-11-22）。
    // 止めた（運営非公開にした）ときは、更新の通知も SNS の下書きも出さない
    const nextText = [
      typeof updates.description === 'string' ? updates.description : (updates.description === null ? null : org.description),
      typeof updates.activity_detail === 'string' ? updates.activity_detail : (updates.activity_detail === null ? null : org.activity_detail),
      typeof updates.activity_area === 'string' ? updates.activity_area : (updates.activity_area === null ? null : org.activity_area),
    ]
    const needsReview = textChanged([org.description, org.activity_detail, org.activity_area], nextText)
    after(async () => {
      if (needsReview) {
        const review = await reviewPost({
          targetType: 'org', targetId: orgId, action: 'update', authorId: user.id,
          title: String(org.name), text: buildReviewText([String(org.name), ...nextText]),
        })
        if (review.held) return
      }
      await notifyAllMembers({
        kind: 'org',
        topicKey: 'notify_org_update',
        actorId: user.id,
        title: `団体「${org.name}」の情報が更新されました`,
        linkUrl: `/orgs/${orgId}`,
        push: false,
        dedupeMinutes: 360,
      })
      // 紹介内容が更新されたのでSNS紹介の下書きも作る
      // （承認制・管理者へ通知。同団体の未配信下書きや直近30日の配信があれば
      //   announceOrgToSns 側でスキップされる。best-effort）
      await announceOrgToSns({ id: orgId, name: String(org.name) })
    })
  }

  revalidatePath(`/orgs/${orgId}`)
  revalidatePath('/orgs')
}

/**
 * 団体の削除（CiDAO 管理者のみ）。
 *
 * ・organizations の DELETE は RLS の orgs_delete_admin で管理者だけに許可されている
 * ・organization_categories / memberships / org_interests / checkins は FK が
 *   on delete cascade なので自動的に消える
 * ・events.organizer_id は FK ではない（organizer_type と組で参照する）ため、
 *   主催イベントが残っている団体は主催者不明のイベントを生む。削除させずに差し戻す
 * ・誤操作防止として、呼び出し側で団体名を打ち直させ confirmName で突き合わせる
 */
export async function deleteOrganization(orgId: string, confirmName: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { data: isAdmin } = await supabase.rpc('is_admin')
  if (!isAdmin) throw new Error('管理者権限が必要です')

  const { data: org } = await supabase
    .from('organizations')
    .select('id, name, type')
    .eq('id', orgId)
    .single()
  if (!org) throw new Error('団体が見つかりません')

  if (confirmName.trim() !== org.name.trim()) {
    throw new Error('入力された団体名が一致しません')
  }

  // 主催イベントが残っていないか（孤児イベントを作らないためのガード）
  const { count: eventCount } = await supabase
    .from('events')
    .select('id', { count: 'exact', head: true })
    .eq('organizer_type', 'org')
    .eq('organizer_id', orgId)
  if (eventCount && eventCount > 0) {
    throw new Error(
      `この団体は主催イベントを ${eventCount} 件持っています。先にイベントを削除するか主催者を変更してください`,
    )
  }

  const { error } = await supabase.from('organizations').delete().eq('id', orgId)
  if (error) throw new Error(`削除失敗: ${error.message}`)

  await recordWrite({
    actorId: user.id,
    action: 'org.delete',
    targetType: 'org',
    targetId: orgId,
    detail: { name: org.name, type: org.type },
    isAdmin: true,
  })

  revalidatePath('/orgs')
  revalidatePath('/admin/claims')
  revalidatePath('/admin/org-candidates')
  redirect('/orgs?deleted=1')
}

export async function approveMembership(orgId: string, memberId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { error } = await supabase
    .from('memberships')
    .update({ status: 'confirmed', approved_at: new Date().toISOString(), approved_by: user.id })
    .eq('org_id', orgId)
    .eq('member_id', memberId)
  if (error) throw new Error(`承認失敗: ${error.message}`)
  revalidatePath(`/orgs/${orgId}`)
}

// ===========================
// QR 受付（reception）
// ===========================

// service_role クライアント（checkins への書込・members 検索用。RLS を通さない分、
// 呼び出し前に必ず assertReceptionOperator で操作者の権限を検証する）
function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!url || !key) throw new Error('サーバー設定エラー（service role 未設定）')
  return createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

// 受付操作者の権限チェック：当該団体の confirmed メンバー、または CiDAO 管理者
async function assertReceptionOperator(orgId: string): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { data: isAdmin } = await supabase.rpc('is_admin')
  if (isAdmin) return user.id

  const { data: mem } = await supabase
    .from('memberships')
    .select('status')
    .eq('org_id', orgId)
    .eq('member_id', user.id)
    .eq('status', 'confirmed')
    .is('left_at', null)
    .maybeSingle()
  if (!mem) throw new Error('この団体の受付を操作する権限がありません（承認済みメンバーのみ）')
  return user.id
}

export type ReceptionResult = {
  ok: boolean
  alreadyCheckedIn?: boolean
  memberName?: string
  error?: string
}

// QR/手動受付の本体。eventId 指定時は event_participants の出欠も付ける（ptはDBトリガーが付与）
export async function receptionCheckin(
  orgId: string,
  memberId: string,
  opts: { eventId?: string | null; purpose?: string | null },
): Promise<ReceptionResult> {
  try {
    const operatorId = await assertReceptionOperator(orgId)
    const eventId = opts.eventId?.trim() || null
    const purpose = opts.purpose?.trim().slice(0, 60) || null
    if (!eventId && !purpose) return { ok: false, error: '受付名かイベントを指定してください' }

    const admin = createAdminClient()

    // 対象メンバーの存在確認（実名があれば受付表示に使う）
    const { data: target } = await admin
      .from('members')
      .select('id, display_name, member_private(real_name)')
      .eq('id', memberId)
      .maybeSingle()
    if (!target) return { ok: false, error: 'この QR は CiDAO の会員証ではないようです' }
    const priv = (Array.isArray(target.member_private) ? target.member_private[0] : target.member_private) as { real_name: string | null } | null
    const receptionName = priv?.real_name ? `${priv.real_name}（${target.display_name}）` : target.display_name

    // イベント指定時：当該団体のイベントであることを確認
    if (eventId) {
      const { data: ev } = await admin
        .from('events')
        .select('id, organizer_type, organizer_id')
        .eq('id', eventId)
        .maybeSingle()
      if (!ev || ev.organizer_type !== 'org' || ev.organizer_id !== orgId) {
        return { ok: false, error: 'この団体のイベントではありません' }
      }
    }

    // 当日の同一受付（同じイベント or 同じ受付名）の重複チェック
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)
    let dupQuery = admin
      .from('checkins')
      .select('id')
      .eq('org_id', orgId)
      .eq('member_id', memberId)
      .gte('created_at', todayStart.toISOString())
    dupQuery = eventId ? dupQuery.eq('event_id', eventId) : dupQuery.eq('purpose', purpose)
    const { data: dup } = await dupQuery.limit(1).maybeSingle()
    if (dup) return { ok: true, alreadyCheckedIn: true, memberName: receptionName }

    const { error: insErr } = await admin.from('checkins').insert({
      org_id: orgId,
      member_id: memberId,
      event_id: eventId,
      purpose,
      scanned_by: operatorId,
    })
    if (insErr) return { ok: false, error: `受付記録に失敗: ${insErr.message}` }

    // イベント連動：出席を付ける（既存参加者は role 維持、未登録なら participant で追加）
    if (eventId) {
      const { data: existing } = await admin
        .from('event_participants')
        .select('role')
        .eq('event_id', eventId)
        .eq('member_id', memberId)
        .maybeSingle()
      if (existing) {
        await admin
          .from('event_participants')
          .update({ attended: true })
          .eq('event_id', eventId)
          .eq('member_id', memberId)
      } else {
        await admin.from('event_participants').insert({
          event_id: eventId,
          member_id: memberId,
          role: 'participant',
          attended: true,
        })
      }
      revalidatePath(`/events/${eventId}`)
    }

    return { ok: true, memberName: receptionName }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// 手動受付用のメンバー検索（表示名・実名の部分一致、最大8件）
// 実名は非公開情報だが、受付用途に限り受付担当者（承認済みメンバー）へ表示する。
export async function searchMembersForReception(
  orgId: string,
  query: string,
): Promise<Array<{ id: string; display_name: string; real_name: string | null; avatar_url: string | null }>> {
  await assertReceptionOperator(orgId)
  const q = query.trim()
  if (q.length < 1) return []
  const pattern = `%${q.replaceAll('%', '\\%').replaceAll('_', '\\_')}%`

  const admin = createAdminClient()

  // (1) 表示名でヒット
  const { data: byDisplay } = await admin
    .from('members')
    .select('id, display_name, avatar_url, member_private(real_name)')
    .ilike('display_name', pattern)
    .is('deleted_at', null)
    .limit(8)

  // (2) 実名でヒット。姓名間の半角/全角スペース有無の表記ゆれを吸収するため、
  //     クエリ側の空白も除去し、DB側の空白除去済み生成列（real_name_normalized）と比較する
  const normalizedQuery = q.replace(/[\s　]+/g, '')
  const normalizedPattern = `%${normalizedQuery.replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
  const { data: byReal } = await admin
    .from('member_private')
    .select('member_id, real_name, members!inner(id, display_name, avatar_url, deleted_at)')
    .not('real_name', 'is', null)
    .ilike('real_name_normalized', normalizedPattern)
    .limit(8)

  type Row = { id: string; display_name: string; real_name: string | null; avatar_url: string | null }
  const map = new Map<string, Row>()
  for (const m of byDisplay ?? []) {
    const priv = (Array.isArray(m.member_private) ? m.member_private[0] : m.member_private) as { real_name: string | null } | null
    map.set(m.id, { id: m.id, display_name: m.display_name, real_name: priv?.real_name ?? null, avatar_url: m.avatar_url })
  }
  for (const p of byReal ?? []) {
    const mem = (Array.isArray(p.members) ? p.members[0] : p.members) as { id: string; display_name: string; avatar_url: string | null; deleted_at: string | null } | null
    if (!mem || mem.deleted_at) continue
    if (!map.has(mem.id)) {
      map.set(mem.id, { id: mem.id, display_name: mem.display_name, real_name: p.real_name, avatar_url: mem.avatar_url })
    }
  }
  return [...map.values()].slice(0, 8)
}
