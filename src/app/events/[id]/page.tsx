import { BackLink } from '@/components/layout/PageHeader'
import { formatEventRangeJst } from '@/lib/datetime'
import { accentClass } from '@/components/features'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { categoryLabel } from '@/lib/categories'
import { canUserEditEvent } from '@/lib/event-permissions'
import { EventViewTracker } from '@/components/EventViewTracker'
import { EventPushPrompt } from '@/components/EventPushPrompt'
import { JoinCard } from '@/components/JoinCard'
import { attendanceCopy, capacityLine, isEventFull } from '@/lib/event-attendance-copy'
import { registrarName, registrarRouteLabel, type RegistrarEvent } from '@/lib/event-registrar'
import { AnnounceEventButton } from './_components/AnnounceEventButton'
import { joinEvent, leaveEvent, claimEvent, manageParticipant } from '../actions'

const STATUS_LABEL: Record<string, string> = {
  // open を「受付中」としないのは、申し込みの要らない催し（外から集めたもの）が大半だから
  open: '公開中',
  closed: '終了',
  cancelled: '中止',
  draft: '確認中（まだ公開されていません）',
}

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string }>
}) {
  const { id } = await params
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: event } = await supabase.from('events').select('*').eq('id', id).single()
  if (!event) notFound()

  const { data: organizerOrg } = event.organizer_type === 'org'
    ? await supabase.from('organizations').select('id, name').eq('id', event.organizer_id).maybeSingle()
    : { data: null }

  const canEdit = user
    ? await canUserEditEvent(supabase, event, user.id, user.email ?? null)
    : false

  const isAdmin = user ? ((await supabase.rpc('is_admin')).data === true) : false

  // 代理登録を「だれが」したかは運営にだけ見せる（会員の表示名は本名のことがある）。
  // 代理登録では organizer_id が登録した会員を指す。
  let registrar: { name: string; route: string; at: string } | null = null
  if (isAdmin && event.proxy_registration) {
    const { data: registrarMember } = await supabase
      .from('members')
      .select('display_name')
      .eq('id', event.organizer_id)
      .maybeSingle()
    const ev = event as RegistrarEvent
    registrar = {
      name: registrarName(ev, registrarMember?.display_name, process.env.INGEST_BOT_MEMBER_ID),
      route: registrarRouteLabel(ev),
      at: new Date(event.created_at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' }),
    }
  }

  const { data: participants } = await supabase
    .from('event_participants')
    .select('member_id, role, attended, members(display_name)')
    .eq('event_id', id)

  const myParticipation = user ? participants?.find((p) => p.member_id === user.id) : null
  const isOrganizer = myParticipation?.role === 'organizer'
  const counts = {
    organizer: participants?.filter((p) => p.role === 'organizer').length ?? 0,
    staff: participants?.filter((p) => p.role === 'staff').length ?? 0,
    participant: participants?.filter((p) => p.role === 'participant').length ?? 0,
  }
  // 外部から取り込んだイベント（代理登録）は「行く予定」。文言と定員の扱いは event-attendance-copy にまとめてある
  const copy = attendanceCopy(event)
  const isFull = isEventFull(event, counts.participant)
  const capLine = capacityLine(event, counts.participant)
  const countLine = copy.countLine(counts)

  // 閲覧数は主催者・運営にのみ表示する。
  // 権限がない場合、関数側が0行を返すので viewStats は null のままになる。
  const viewStats = canEdit
    ? (await supabase.rpc('event_view_stats', { p_event_id: id }).maybeSingle()).data as
        | { pv_today: number; vv_today: number; pv_total: number; vv_total: number }
        | null
    : null

  return (
    <div className={`min-h-screen bg-slate-50 px-4 py-6 md:p-12 dark:bg-slate-950 ${accentClass('events')}`}>
      <EventViewTracker eventId={id} />
      <article className="max-w-3xl mx-auto space-y-4 md:space-y-6">
        <BackLink href="/events">イベント一覧</BackLink>

        {sp.error === 'forbidden' && (
          <div className="border-l-4 border-rose-500 bg-rose-50 dark:bg-rose-950/30 px-4 py-2 rounded text-sm text-rose-800 dark:text-rose-200">
            このイベントを編集する権限がありません（主催者本人・主催団体の役員・関連団体の連絡先メール一致のいずれかが必要）。
          </div>
        )}

        <header className="space-y-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex gap-2 text-xs flex-wrap">
              <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded">{categoryLabel(event.category)}</span>
              {event.online_flag && <span className="px-2 py-1 bg-sky-100 dark:bg-sky-900 rounded">オンライン</span>}
              <span className="px-2 py-1 bg-amber-100 dark:bg-amber-950 rounded">{STATUS_LABEL[event.status] ?? event.status}</span>
            </div>
            {canEdit && (
              <Link href={`/events/${id}/edit`}>
                <Button variant="outline" size="sm">編集</Button>
              </Link>
            )}
          </div>
          {isAdmin && event.status === 'open' && (
            <AnnounceEventButton eventId={id} hasFlyer={!!event.flyer_image_url} />
          )}
          <h1 className="text-xl md:text-3xl font-serif font-bold">{event.title}</h1>
          <p className="text-sm text-slate-500">
            {formatEventRangeJst(event.start_at, event.end_at, new Date(), !!(event as { end_time_unknown?: boolean }).end_time_unknown)}
          </p>
        </header>

        {event.flyer_image_url && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={event.flyer_image_url}
              alt={`${event.title} のチラシ`}
              className="max-h-[600px] max-w-full object-contain rounded"
            />
          </div>
        )}

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <p className="text-sm text-slate-500 mb-3">
            主催:{' '}
            {organizerOrg ? (
              <Link href={`/orgs/${organizerOrg.id}`} className="text-slate-900 dark:text-slate-100 hover:underline">{organizerOrg.name}</Link>
            ) : event.organizer_name_text ? (
              <span className="text-slate-900 dark:text-slate-100">{event.organizer_name_text}<span className="ml-1 text-xs text-slate-400">（代理登録）</span></span>
            ) : (
              <span>個人主催</span>
            )}
          </p>
          {registrar && (
            <p className="mb-3 rounded border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
              <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500 dark:bg-slate-800">運営だけに表示</span>
              代理登録した人：<span className="font-semibold text-slate-900 dark:text-slate-100">{registrar.name}</span>
              <span className="ml-2">経路：{registrar.route}</span>
              <span className="ml-2">登録日：{registrar.at}</span>
              <Link href={`/admin/events?by=${event.organizer_id}`} className="ml-2 underline">この人の登録一覧</Link>
            </p>
          )}
          <p className="whitespace-pre-wrap text-slate-800 dark:text-slate-200">{event.description}</p>
          {event.location && <p className="mt-3 text-sm">📍 {event.location}</p>}
          {event.fee != null && <p className="text-sm">参加費: {event.fee} 円</p>}
          {capLine && <p className="text-sm">{capLine}</p>}
          {(event.website_url || event.form_url) && (
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              {event.website_url && (
                <a href={event.website_url} target="_blank" rel="noopener noreferrer" className="text-slate-700 dark:text-slate-300 underline hover:text-slate-900 dark:hover:text-slate-100">
                  🔗 サイトを見る
                </a>
              )}
              {event.form_url && (
                <a href={event.form_url} target="_blank" rel="noopener noreferrer" className="text-slate-700 dark:text-slate-300 underline hover:text-slate-900 dark:hover:text-slate-100">
                  📝 申込フォーム
                </a>
              )}
            </div>
          )}
        </div>

        {event.external_source && (
          <section className="bg-white dark:bg-slate-900 border rounded-lg p-6 space-y-2">
            <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">情報提供</h2>
            {event.submitter_member_id ? (
              event.submitter_member_id === user?.id ? (
                <p className="text-sm text-emerald-700 dark:text-emerald-300">✅ あなたがこのイベント情報の提供者です（貢献度 +10pt 付与済み）。上の「編集」から内容を修正できます。</p>
              ) : (
                <p className="text-sm text-slate-500">情報提供者が登録済みです。</p>
              )
            ) : !user ? (
              <>
                <p className="text-sm text-slate-600 dark:text-slate-400">この写真（チラシ）を投稿したのがあなたなら、ログインして申告すると内容を編集できるようになり、情報提供として貢献度ポイント（+10pt）が付きます。</p>
                <Link href={`/login?next=/events/${id}`}><Button variant="outline" size="sm">ログインして申告</Button></Link>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-600 dark:text-slate-400">この写真（チラシ）を投稿したのがあなたなら、申告すると内容を編集できるようになり、情報提供として貢献度ポイント（+10pt）が付きます。</p>
                <form action={async () => { 'use server'; await claimEvent(id) }}>
                  <Button type="submit" variant="outline" size="sm">これは私が投稿しました</Button>
                </form>
              </>
            )}
          </section>
        )}

        {viewStats && (
          <p className="text-[11px] text-slate-400 dark:text-slate-500 text-right leading-relaxed">
            このページの閲覧　本日 {viewStats.pv_today ?? 0}回 / {viewStats.vv_today ?? 0}人
            　｜　累計 {viewStats.pv_total ?? 0}回 / {viewStats.vv_total ?? 0}人
            <span className="block">※ 主催者と運営にのみ表示されます</span>
          </p>
        )}

        <section className="bg-white dark:bg-slate-900 border rounded-lg p-6 space-y-3">
          <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">{copy.heading}</h2>
          {!user ? (
            /* SNSから来た未登録の人が最も離脱しやすい場所。
               「なぜログインが要るのか」「どれだけ手軽か」をこの場で伝える。 */
            <div className="space-y-3">
              <Link href={`/login?next=/events/${id}`}><Button>{copy.loginButton}</Button></Link>
              <div className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 space-y-1">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{copy.loginLeadTitle}</p>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {copy.loginLead.before}
                  <strong>{copy.loginLead.strong}</strong>
                  {copy.loginLead.after}
                </p>
                <p className="text-xs text-slate-500">{copy.loginNote}</p>
              </div>
            </div>
          ) : myParticipation ? (
            <div className="space-y-3">
              <div className="flex gap-3 items-center">
                <span className="text-sm">{copy.statusLine(myParticipation.role)}</span>
                {!isOrganizer && (
                  <form action={async () => { 'use server'; await leaveEvent(id) }}>
                    <Button type="submit" variant="outline" size="sm">{copy.cancelButton}</Button>
                  </form>
                )}
              </div>
              {/* 参加登録済みで、この端末がプッシュ未購読のときだけ出る。前日の朝のお知らせを端末に届けるための許可依頼 */}
              {event.status === 'open' && <EventPushPrompt />}
            </div>
          ) : isFull ? (
            <p className="text-sm text-slate-500">満員のため参加できません</p>
          ) : (
            <div className="space-y-2">
              <form action={async () => { 'use server'; await joinEvent(id) }}>
                <Button type="submit">{copy.joinButton}</Button>
              </form>
              {copy.joinHint && <p className="text-xs leading-relaxed text-slate-500">{copy.joinHint}</p>}
            </div>
          )}
          {countLine && <p className="text-xs text-slate-500">{countLine}</p>}
        </section>

        {canEdit && (participants?.length ?? 0) > 0 && (
          <section className="bg-white dark:bg-slate-900 border rounded-lg p-6 space-y-3">
            <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">出欠・役割の管理（主催者用）</h2>
            <p className="text-xs text-slate-500">出席をつけると、その人に役割に応じた貢献度ポイントが付きます（主催 40 / スタッフ 20 / 参加 5）。スタッフにしたい人は「スタッフで出席」を押してください。</p>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {participants!.map((p) => {
                const m = Array.isArray(p.members) ? p.members[0] : p.members
                const name = (m as { display_name?: string } | null)?.display_name ?? '（名前未設定）'
                const roleLabel = p.role === 'organizer' ? '主催者' : p.role === 'staff' ? 'スタッフ' : '参加者'
                return (
                  <li key={p.member_id} className="py-2 flex flex-wrap items-center gap-2 justify-between">
                    <span className="text-sm">
                      {name}
                      <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{roleLabel}</span>
                      {p.attended && <span className="ml-1 text-xs text-emerald-600 dark:text-emerald-400">✅ 出席</span>}
                    </span>
                    <span className="flex gap-1.5 flex-wrap">
                      {p.attended ? (
                        <form action={async () => { 'use server'; await manageParticipant(id, p.member_id, null, false) }}>
                          <Button type="submit" variant="outline" size="sm">出席取消</Button>
                        </form>
                      ) : p.role === 'organizer' ? (
                        <form action={async () => { 'use server'; await manageParticipant(id, p.member_id, null, true) }}>
                          <Button type="submit" size="sm">主催で出席 +40</Button>
                        </form>
                      ) : (
                        <>
                          <form action={async () => { 'use server'; await manageParticipant(id, p.member_id, 'participant', true) }}>
                            <Button type="submit" variant="outline" size="sm">参加で出席 +5</Button>
                          </form>
                          <form action={async () => { 'use server'; await manageParticipant(id, p.member_id, 'staff', true) }}>
                            <Button type="submit" size="sm">スタッフで出席 +20</Button>
                          </form>
                        </>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {!user && <JoinCard kind="event" next={`/events/${id}`} />}
      </article>
    </div>
  )
}
