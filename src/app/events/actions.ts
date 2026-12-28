'use server'

import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { endAtForSave, jstLocalToUtcIso } from '@/lib/datetime'
import { notifyAllMembers } from '@/lib/notify'
import { sendRegisterConfirm } from '@/lib/event-register-confirm'
import { wantsInstantEvent } from '@/lib/event-notify-mode'
import { notifyOrganizersOfJoin } from '@/lib/event-join-notify'
import { recordWrite } from '@/lib/audit'
import { childPlaceColumns, decideAttendeeColumns, type AttendeeColumns } from '@/lib/child-place'
import { seniorPlaceColumns } from '@/lib/senior-place'
import { cafePlaceColumns } from '@/lib/cafe-place'
import { kosodateColumns } from '@/lib/kosodate'
import { buildReviewText, textChanged } from '@/lib/content-review'
import { reviewPost } from '@/lib/content-review-run'
import { createServiceClient } from '@/lib/supabase/service'
import { buildScanBulkNotice, checkScanBulkItems } from '@/lib/event-scan-bulk'
import { PROPOSAL_CATEGORIES } from '@/lib/categories'

// 掲載を断られた主催者（event_publish_holds）のイベントは、DB のトリガーが登録の時点で下書きにする（2026-12-18 事業主決定A）。
// 下書きになったものは、全会員への「新しいイベント」の知らせも出さない。
async function heldByPublishHold(eventId: string): Promise<boolean> {
  const db = createServiceClient()
  if (!db) return false
  const { data } = await db.from('events').select('status').eq('id', eventId).maybeSingle()
  return data?.status === 'draft'
}

type CreateInput = {
  title: string
  description: string
  category: string
  start_at: string
  end_at: string
  /** 終了時刻は未定。true のとき end_at は使わず、開始の1時間後を入れる */
  end_time_unknown?: boolean
  location?: string
  online_flag: boolean
  capacity?: number
  fee?: number
  // '__member__' (個人) | '__external__' (未登録) | <organizations.id UUID>
  organizer_choice: string
  organizer_name_text?: string
  flyer_image_url?: string
  website_url?: string
  form_url?: string
  // 子どもの居場所の目印。'' | 'ibasho' | 'oyako' | 'none'（'' は自動判定にまかせる）
  child_place?: string
  // 高齢者の居場所の目印。'' | 'yes' | 'none'（'' は自動判定にまかせる）
  senior_place?: string
  // コミュニティカフェの目印。'' | 'yes' | 'none'（'' は自動判定・編集では今の値を触らない）
  cafe_place?: string
  kosodate?: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Occurrence = { start_at: string; end_at: string }

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>

// 通知本文用の簡易日時整形。'YYYY-MM-DDTHH:mm'（JSTローカル）→ '8月5日 10:00'
function shortJst(local: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local)
  if (!m) return local
  return `${Number(m[2])}月${Number(m[3])}日 ${m[4]}:${m[5]}`
}

type OrganizerResolution = {
  organizer_type: 'member' | 'org'
  organizer_id: string
  name_text: string | null
  isProxy: boolean
  isUnknownOrganizer: boolean
}

// organizer_choice を解釈し、events 行の組み立てに必要なフィールドを決める。
// createEvent / updateEvent / createEventBulk で共通利用。
async function resolveOrganizer(
  supabase: SupabaseServerClient,
  user: { id: string },
  organizer_choice: string,
  organizer_name_text: string | undefined,
): Promise<OrganizerResolution> {
  const isUnknownOrganizer = organizer_choice === '__unknown__'

  if (organizer_choice === '__member__' || isUnknownOrganizer) {
    return {
      organizer_type: 'member',
      organizer_id: user.id,
      name_text: isUnknownOrganizer ? '主催者不明' : null,
      isProxy: isUnknownOrganizer,
      isUnknownOrganizer,
    }
  }

  if (organizer_choice === '__external__') {
    const name_text = organizer_name_text?.trim() || null
    if (!name_text) throw new Error('未登録団体名を入力してください')
    return { organizer_type: 'member', organizer_id: user.id, name_text, isProxy: true, isUnknownOrganizer: false }
  }

  if (UUID_RE.test(organizer_choice)) {
    const orgId = organizer_choice
    // ユーザーが当該団体の代表/役員（confirmed）であるかチェック
    const { data: mem } = await supabase
      .from('memberships')
      .select('role')
      .eq('org_id', orgId)
      .eq('member_id', user.id)
      .eq('status', 'confirmed')
      .in('role', ['representative', 'officer'])
      .maybeSingle()
    if (mem) {
      // 正規の団体イベント
      return { organizer_type: 'org', organizer_id: orgId, name_text: null, isProxy: false, isUnknownOrganizer: false }
    }
    // 非メンバーが既存登録団体名義で登録 → proxy 扱い。名称は organizations.name から取って organizer_name_text に。
    const { data: org } = await supabase
      .from('organizations')
      .select('name')
      .eq('id', orgId)
      .maybeSingle()
    if (!org) throw new Error('指定された団体が見つかりません')
    return { organizer_type: 'member', organizer_id: user.id, name_text: org.name, isProxy: true, isUnknownOrganizer: false }
  }

  throw new Error('主催者の指定が不正です')
}

export async function createEvent(input: CreateInput) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { organizer_type, organizer_id, name_text, isProxy, isUnknownOrganizer } =
    await resolveOrganizer(supabase, user, input.organizer_choice, input.organizer_name_text)

  const { data, error } = await supabase
    .from('events')
    .insert({
      title: input.title,
      description: input.description,
      category: input.category,
      start_at: jstLocalToUtcIso(input.start_at),
      end_at: jstLocalToUtcIso(endAtForSave(input.start_at, input.end_at, input.end_time_unknown)),
      end_time_unknown: !!input.end_time_unknown,
      location: input.location ?? null,
      online_flag: input.online_flag,
      capacity: input.capacity ?? null,
      fee: input.fee ?? null,
      organizer_type,
      organizer_id,
      organizer_name_text: name_text,
      proxy_registration: isProxy,
      proxy_source_url: isProxy ? 'https://cidao.vercel.app/events/new' : null,
      flyer_image_url: input.flyer_image_url?.trim() || null,
      website_url: input.website_url?.trim() || null,
      form_url: input.form_url?.trim() || null,
      ...childPlaceColumns(input.child_place),
      ...seniorPlaceColumns(input.senior_place),
      ...cafePlaceColumns(input.cafe_place),
      ...kosodateColumns(input.kosodate),
      status: 'open',
    })
    .select('id')
    .single()
  if (error) throw new Error(`イベント作成失敗: ${error.message}`)

  // 主催者を participants の organizer として登録
  // ただし「主催者不明（情報提供者）」または「代理登録」の場合、登録者は主催者本人ではないので participant 登録はスキップ
  // （参加したい場合は別途イベント詳細ページの「参加する」を押してもらう）
  if (!isUnknownOrganizer && !isProxy) {
    await supabase.from('event_participants').insert({
      event_id: data.id,
      member_id: user.id,
      role: 'organizer',
    })
  }

  // 全メンバーへ新着通知（ベル＋Webプッシュ）。after() でレスポンス後に回す
  after(async () => {
    if (await heldByPublishHold(data.id)) return
    // 投稿の自動類別（2026-11-22）。確度の高い重い区分は status='draft' で止め、全会員への通知は出さない
    const review = await reviewPost({
      targetType: 'event', targetId: data.id, action: 'create', authorId: user.id,
      title: input.title, text: buildReviewText([input.title, input.description]),
    })
    if (review.held) return
    const result = await notifyAllMembers({
      kind: 'event',
      actorId: user.id,
      prefKey: 'notify_event',
      recipientFilter: wantsInstantEvent, // 『毎日18時にまとめて』の人には、ここではなく /api/cron/event-digest が送る
      title: `新しいイベント「${input.title}」が登録されました`,
      body: [shortJst(input.start_at), input.online_flag ? 'オンライン' : input.location?.trim()]
        .filter(Boolean)
        .join(' / ') || undefined,
      linkUrl: `/events/${data.id}`,
    })
    // 登録した本人には一斉通知が届かない（自分の操作は通知しない）ので、実際に何人へ出たかを本人にだけ返す
    await sendRegisterConfirm({ memberId: user.id, eventId: data.id, title: input.title, result })
  })

  // redirect() は例外を投げるので、記録はその前に済ませる
  await recordWrite({
    actorId: user.id,
    action: 'event.create',
    targetType: 'event',
    targetId: data.id,
    detail: { title: input.title },
  })

  revalidatePath('/events')
  redirect(`/events/${data.id}`)
}

// サイト URL から読んだ「別々の催し」を、まとめて登録する（2026-11-27）。
// 複数日程（同じ内容）の createEventBulk とは違い、題名・日時・場所・チラシが1件ずつ違う。
// 画面（ImageScanField）から直接呼ぶので、redirect はせず結果を返す（自前で呼んだアクションの redirect は例外になるため）。
//
// 主催者の決め方：フォームで主催者を選んであれば（「個人で主催」以外）それを全件に使う。
// 選んでいなければ、AI が読んだ主催者名で「未登録の団体（代理登録）」にする。どちらも無ければ個人主催。
export async function createEventsFromScan(input: {
  items: unknown
  organizer_choice: string
  organizer_name_text?: string
  /** 読み取ったページの URL。各催しの「サイトリンク」に入れる */
  source_url?: string
  /** 絞り込みのラベル（全件に付ける）。値は登録フォームの同じ名前の欄と同じ。'' は題名・主催名からの自動判定 */
  child_place?: string
  senior_place?: string
  cafe_place?: string
  kosodate?: string
}): Promise<{ ok: true; events: { id: string; title: string }[] } | { ok: false; error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'ログインが切れています。開き直してからもう一度お試しください' }

  const supaUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
  const storageBase = supaUrl ? `${supaUrl}/storage/v1/object/public/event-flyers/` : ''
  const checked = checkScanBulkItems(input.items, storageBase, PROPOSAL_CATEGORIES.map((c) => c.key))
  if (!checked.ok) return checked

  let website_url: string | null = null
  try {
    const u = input.source_url ? new URL(input.source_url) : null
    if (u && (u.protocol === 'http:' || u.protocol === 'https:')) website_url = u.toString()
  } catch {
    website_url = null
  }

  const created: { id: string; title: string; description: string }[] = []
  try {
    for (const item of checked.items) {
      const useForm = input.organizer_choice !== '__member__'
      const choice = useForm ? input.organizer_choice : item.organizer_name ? '__external__' : '__member__'
      const nameText = useForm ? input.organizer_name_text : item.organizer_name
      const { organizer_type, organizer_id, name_text, isProxy, isUnknownOrganizer } =
        await resolveOrganizer(supabase, user, choice, nameText)

      const { data, error } = await supabase
        .from('events')
        .insert({
          title: item.title,
          description: item.description,
          category: item.category ?? 'other',
          start_at: jstLocalToUtcIso(item.start_at),
          end_at: jstLocalToUtcIso(endAtForSave(item.start_at, item.end_at, item.end_time_unknown)),
          end_time_unknown: item.end_time_unknown,
          location: item.location ?? null,
          online_flag: item.online_flag,
          capacity: item.capacity ?? null,
          fee: item.fee ?? null,
          organizer_type,
          organizer_id,
          organizer_name_text: name_text,
          proxy_registration: isProxy,
          proxy_source_url: isProxy ? 'https://cidao.vercel.app/events/new' : null,
          flyer_image_url: item.flyer_image_url ?? null,
          website_url,
          ...childPlaceColumns(input.child_place ?? ''),
          ...seniorPlaceColumns(input.senior_place ?? ''),
          ...cafePlaceColumns(input.cafe_place ?? ''),
          ...kosodateColumns(input.kosodate ?? ''),
          status: 'open',
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)
      created.push({ id: data.id, title: item.title, description: item.description })

      if (!isUnknownOrganizer && !isProxy) {
        await supabase.from('event_participants').insert({ event_id: data.id, member_id: user.id, role: 'organizer' })
      }
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : '登録に失敗しました'
    // 途中まで入った分は残す（何件入ったかを伝える。消すと、入った分まで失う）
    if (created.length === 0) return { ok: false, error: `登録に失敗しました：${message}` }
    revalidatePath('/events')
    return { ok: false, error: `${created.length}件は登録できましたが、${created.length + 1}件目で失敗しました：${message}` }
  }

  // 知らせは1通にまとめる（催しの数だけ届かないようにする）
  const first = created[0]
  after(async () => {
    if (await heldByPublishHold(first.id)) return
    const review = await reviewPost({
      targetType: 'event', targetId: first.id, action: 'create', authorId: user.id,
      title: first.title, text: buildReviewText(created.flatMap((c) => [c.title, c.description])),
      extraTargetIds: created.slice(1).map((c) => c.id),
    })
    if (review.held) return
    const notice = buildScanBulkNotice(created.map((c) => c.title))
    const result = await notifyAllMembers({
      kind: 'event',
      actorId: user.id,
      prefKey: 'notify_event',
      recipientFilter: wantsInstantEvent,
      title: notice.title,
      body: notice.body,
      linkUrl: created.length === 1 ? `/events/${first.id}` : '/events',
    })
    await sendRegisterConfirm({
      memberId: user.id,
      eventId: first.id,
      title: created.length === 1 ? first.title : `${first.title} ほか${created.length - 1}件`,
      result,
    })
  })

  await recordWrite({
    actorId: user.id,
    action: 'event.create',
    targetType: 'event',
    targetId: first.id,
    detail: { title: first.title, scan_bulk: created.length, ids: created.map((c) => c.id) },
  })

  revalidatePath('/events')
  return { ok: true, events: created.map((c) => ({ id: c.id, title: c.title })) }
}

// チラシから複数日程（occurrences）が検出された場合に、同一内容のイベントをまとめて登録する。
export async function createEventBulk(input: CreateInput, occurrences: Occurrence[]) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { organizer_type, organizer_id, name_text, isProxy, isUnknownOrganizer } =
    await resolveOrganizer(supabase, user, input.organizer_choice, input.organizer_name_text)

  const list = occurrences.length > 0 ? occurrences : [{ start_at: input.start_at, end_at: input.end_at }]

  let firstId: string | null = null
  const createdIds: string[] = [] // 止めるときは、同じ内容の全日程をまとめて止める
  for (const occ of list) {
    const { data, error } = await supabase
      .from('events')
      .insert({
        title: input.title,
        description: input.description,
        category: input.category,
        start_at: jstLocalToUtcIso(occ.start_at),
        end_at: jstLocalToUtcIso(endAtForSave(occ.start_at, occ.end_at, input.end_time_unknown)),
        end_time_unknown: !!input.end_time_unknown,
        location: input.location ?? null,
        online_flag: input.online_flag,
        capacity: input.capacity ?? null,
        fee: input.fee ?? null,
        organizer_type,
        organizer_id,
        organizer_name_text: name_text,
        proxy_registration: isProxy,
        proxy_source_url: isProxy ? 'https://cidao.vercel.app/events/new' : null,
        flyer_image_url: input.flyer_image_url?.trim() || null,
        website_url: input.website_url?.trim() || null,
        form_url: input.form_url?.trim() || null,
        ...childPlaceColumns(input.child_place),
      ...seniorPlaceColumns(input.senior_place),
      ...cafePlaceColumns(input.cafe_place),
      ...kosodateColumns(input.kosodate),
        status: 'open',
      })
      .select('id')
      .single()
    if (error) throw new Error(`イベント作成失敗: ${error.message}`)
    firstId = firstId ?? data.id
    createdIds.push(data.id)

    if (!isUnknownOrganizer && !isProxy) {
      await supabase.from('event_participants').insert({
        event_id: data.id,
        member_id: user.id,
        role: 'organizer',
      })
    }
  }

  // 複数日程でも通知は1本にまとめる（同じ内容が何通も届かないようにする）
  const bulkId = firstId
  after(async () => {
    if (!bulkId) return
    if (await heldByPublishHold(bulkId)) return
    // 投稿の自動類別（2026-11-22）。止めたときは全日程を止め、全会員への通知は出さない
    const review = await reviewPost({
      targetType: 'event', targetId: bulkId, action: 'create', authorId: user.id,
      title: input.title, text: buildReviewText([input.title, input.description]),
      extraTargetIds: createdIds.slice(1),
    })
    if (review.held) return
    const when = shortJst(list[0].start_at)
    const result = await notifyAllMembers({
      kind: 'event',
      actorId: user.id,
      prefKey: 'notify_event',
      recipientFilter: wantsInstantEvent, // 『毎日18時にまとめて』の人には、ここではなく /api/cron/event-digest が送る
      title: `新しいイベント「${input.title}」が登録されました`,
      body: [
        list.length > 1 ? `${when} ほか全${list.length}回` : when,
        input.online_flag ? 'オンライン' : input.location?.trim(),
      ]
        .filter(Boolean)
        .join(' / ') || undefined,
      linkUrl: `/events/${bulkId}`,
    })
    await sendRegisterConfirm({
      memberId: user.id,
      eventId: bulkId,
      title: input.title,
      result,
      occurrences: list.length,
    })
  })

  await recordWrite({
    actorId: user.id,
    action: 'event.create',
    targetType: 'event',
    targetId: firstId,
    detail: { title: input.title, occurrences: list.length },
  })

  revalidatePath('/events')
  redirect(`/events/${firstId}`)
}

type UpdateInput = {
  id: string
  title: string
  description: string
  category: string
  start_at: string
  end_at: string
  /** 終了時刻は未定。true のとき end_at は使わず、開始の1時間後を入れる */
  end_time_unknown?: boolean
  location?: string
  online_flag: boolean
  capacity?: number
  fee?: number
  // '__member__' (個人) | '__external__' (未登録) | <organizations.id UUID>
  organizer_choice: string
  organizer_name_text?: string
  flyer_image_url?: string | null
  website_url?: string
  form_url?: string
  // 子どもの居場所の目印。'' のときは今の値を触らない
  child_place?: string
  // 高齢者の居場所の目印。'' のときは今の値を触らない
  senior_place?: string
  // コミュニティカフェの目印。'' | 'yes' | 'none'（'' は自動判定・編集では今の値を触らない）
  cafe_place?: string
  kosodate?: string
  // 開催後の参加者数。undefined＝触らない／null＝消す（未報告に戻す）／数＝報告された人数
  attendee_count?: number | null
}

// 参加者数の列の値を決める。開始時刻を過ぎたイベントにだけ入れられる。
// 人数が今と同じなら出どころは変えない（運営が編集画面を開いて保存しただけで『主催者の報告』が『運営』に変わらないように）。
async function resolveAttendee(
  supabase: SupabaseServerClient,
  input: { id: string; start_at: string; attendee_count?: number | null },
): Promise<AttendeeColumns> {
  // 人数を触らない・消すときは、問い合わせなしで決まる
  if (input.attendee_count === undefined || input.attendee_count === null) {
    return decideAttendeeColumns({ count: input.attendee_count, startMs: 0, nowMs: 0, currentCount: null, isAdmin: false })
  }
  const { data: cur } = await supabase.from('events').select('attendee_count').eq('id', input.id).maybeSingle()
  const { data: isAdmin } = await supabase.rpc('is_admin')
  return decideAttendeeColumns({
    count: input.attendee_count,
    startMs: new Date(jstLocalToUtcIso(input.start_at)).getTime(),
    nowMs: Date.now(),
    currentCount: cur?.attendee_count ?? null,
    isAdmin: !!isAdmin,
  })
}

export async function updateEvent(input: UpdateInput) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  // organizer 関連の解釈は createEvent と共通のヘルパーを使う
  const { organizer_type, organizer_id, name_text, isProxy, isUnknownOrganizer } =
    await resolveOrganizer(supabase, user, input.organizer_choice, input.organizer_name_text)

  const attendeeColumns = await resolveAttendee(supabase, input)

  // 編集前の題名・本文（変わったときだけ自動類別するため）
  const { data: beforeText } = await supabase.from('events').select('title, description').eq('id', input.id).maybeSingle()

  const { error } = await supabase
    .from('events')
    .update({
      title: input.title,
      description: input.description,
      category: input.category,
      start_at: jstLocalToUtcIso(input.start_at),
      end_at: jstLocalToUtcIso(endAtForSave(input.start_at, input.end_at, input.end_time_unknown)),
      end_time_unknown: !!input.end_time_unknown,
      location: input.location ?? null,
      online_flag: input.online_flag,
      capacity: input.capacity ?? null,
      fee: input.fee ?? null,
      organizer_type,
      organizer_id,
      organizer_name_text: name_text,
      proxy_registration: isProxy,
      proxy_source_url: isProxy ? 'https://cidao.vercel.app/events/new' : null,
      website_url: input.website_url?.trim() || null,
      form_url: input.form_url?.trim() || null,
      ...childPlaceColumns(input.child_place),
      ...seniorPlaceColumns(input.senior_place),
      ...cafePlaceColumns(input.cafe_place),
      ...kosodateColumns(input.kosodate),
      ...attendeeColumns,
      // input.flyer_image_url が undefined のときは触らない（"" の場合のみ NULL クリア）
      ...(input.flyer_image_url === undefined
        ? {}
        : { flyer_image_url: input.flyer_image_url?.trim() || null }),
    })
    .eq('id', input.id)
  if (error) throw new Error(`イベント更新失敗: ${error.message}`)

  // 「主催者不明」に変更した場合、自分の participant ロールが organizer のままだと
  // 「主催者として登録中」表示が残ってしまうため、participant に格下げする。
  // event_participants に直接 UPDATE できる RLS ポリシーは無いため、
  // SECURITY DEFINER の manage_event_participant RPC を使う。
  if (isUnknownOrganizer) {
    const { data: rpcResult, error: rpcError } = await supabase.rpc('manage_event_participant', {
      p_event_id: input.id,
      p_member_id: user.id,
      p_role: 'participant',
      p_attended: null,
    })
    if (rpcError || (rpcResult && rpcResult.ok === false)) {
      throw new Error(`参加者ロールの更新失敗: ${rpcError?.message ?? rpcResult?.error}`)
    }
  }

  // 投稿の自動類別（2026-11-22）。題名・本文が変わったときだけ。運営の編集は類別しない。止めたときは status='draft'
  if (textChanged([beforeText?.title, beforeText?.description], [input.title, input.description])) {
    after(async () => {
      await reviewPost({
        targetType: 'event', targetId: input.id, action: 'update', authorId: user.id,
        title: input.title, text: buildReviewText([input.title, input.description]),
      })
    })
  }

  revalidatePath('/events')
  revalidatePath(`/events/${input.id}`)
  redirect(`/events/${input.id}`)
}

export async function deleteEvent(eventId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  // 削除可否は RLS の events_delete_organizer ポリシー（can_edit_event or is_committee_or_super）が担保
  const { error } = await supabase.from('events').delete().eq('id', eventId)
  if (error) throw new Error(`イベント削除失敗: ${error.message}`)

  revalidatePath('/events')
  redirect('/events')
}

// 写真投稿者の claim：ログインユーザーが「未claim の取り込みイベント」を自分の投稿として申告。
// SECURITY DEFINER の claim_event() が submitter セット＋情報提供ポイント(10pt)付与を行う。
export async function claimEvent(eventId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')
  const { error } = await supabase.rpc('claim_event', { p_event_id: eventId })
  if (error) throw new Error(`情報提供の登録に失敗: ${error.message}`)
  revalidatePath(`/events/${eventId}`)
}

// 主催者/管理者がイベント参加者の役割・出欠を更新する。
// 出欠を true にすると award_on_event_attendance トリガーが役割に応じてポイントを付与
// （主催 40 / スタッフ 20 / 参加 5）。authz は SECURITY DEFINER 関数内の can_edit_event。
export async function manageParticipant(
  eventId: string,
  memberId: string,
  role: 'participant' | 'staff' | null,
  attended: boolean | null,
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')
  const { error } = await supabase.rpc('manage_event_participant', {
    p_event_id: eventId,
    p_member_id: memberId,
    p_role: role,
    p_attended: attended,
  })
  if (error) throw new Error(`出欠・役割の更新に失敗: ${error.message}`)
  revalidatePath(`/events/${eventId}`)
}

export async function joinEvent(eventId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  // 初めての登録かどうか。連打や再送のたびに、主催者へ同じ知らせを重ねて送らないため
  const { data: already } = await supabase
    .from('event_participants')
    .select('member_id')
    .eq('event_id', eventId)
    .eq('member_id', user.id)
    .maybeSingle()

  const { error } = await supabase.from('event_participants').upsert(
    { event_id: eventId, member_id: user.id, role: 'participant' },
    { onConflict: 'event_id,member_id' }
  )
  if (error) throw new Error(`参加登録失敗: ${error.message}`)

  // 主催者へ「参加登録がありました」（ベル＋Webプッシュ・人数のみで名前は載せない）。after() でレスポンス後に回す
  if (!already) {
    after(async () => {
      await notifyOrganizersOfJoin({ eventId, memberId: user.id })
    })
  }
  revalidatePath(`/events/${eventId}`)
}

export async function leaveEvent(eventId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')

  const { error } = await supabase
    .from('event_participants')
    .delete()
    .eq('event_id', eventId)
    .eq('member_id', user.id)
  if (error) throw new Error(`キャンセル失敗: ${error.message}`)
  revalidatePath(`/events/${eventId}`)
}

export async function markAttendance(eventId: string, memberId: string, attended: boolean) {
  // 主催者のみ呼び出し可（RLS で弾かれる）
  const supabase = await createClient()
  const { error } = await supabase
    .from('event_participants')
    .update({ attended })
    .eq('event_id', eventId)
    .eq('member_id', memberId)
  if (error) throw new Error(`出欠記録失敗: ${error.message}`)
  revalidatePath(`/events/${eventId}`)
}

// 開催後の参加者数だけを保存する（「人数のお願い」ページと、運営の根拠一覧の入力欄から呼ぶ）。
// 編集してよい人かどうかは DB（RLS・can_edit_event）が決める。更新できた行が0なら権限なし。
// 返す値は画面に出す文言だけで、会員の情報は含まない。
export async function reportAttendance(
  eventId: string,
  count: number | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (!UUID_RE.test(eventId)) return { ok: false, error: 'イベントの指定が正しくありません' }
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: 'ログインが必要です' }

    const { data: ev } = await supabase.from('events').select('start_at, attendee_count').eq('id', eventId).maybeSingle()
    if (!ev) return { ok: false, error: 'イベントが見つかりません' }
    const { data: isAdmin } = await supabase.rpc('is_admin')

    const columns = decideAttendeeColumns({
      count,
      startMs: new Date(ev.start_at).getTime(),
      nowMs: Date.now(),
      currentCount: ev.attendee_count ?? null,
      isAdmin: !!isAdmin,
    })
    if (Object.keys(columns).length > 0) {
      const { data: updated, error } = await supabase.from('events').update(columns).eq('id', eventId).select('id')
      if (error) return { ok: false, error: '保存できませんでした。時間をおいてもう一度お試しください' }
      if (!updated || updated.length === 0) return { ok: false, error: 'この催しの人数を入れる権限がありません' }
    }
    revalidatePath('/events/kodomo')
    revalidatePath('/me/attendance')
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存できませんでした' }
  }
}
