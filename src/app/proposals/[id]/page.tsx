import { BackLink } from '@/components/layout/PageHeader'
import { accentClass } from '@/components/features'
import { notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { categoryLabel, budgetLabel, bindingMeta, quarterEndAt, formatJstDate, STRONG_SUPPORT_CHOICE } from '@/lib/categories'
import { finalizeVotingIfDue } from '../actions'
import { VoteSection } from './_components/VoteSection'
import { CommentSection } from './_components/CommentSection'
import { LiveLayerBars } from './_components/LiveLayerBars'
import { SupporterList, type Supporter } from './_components/SupporterList'
import { ExtendVotingForm } from './_components/ExtendVotingForm'
import { FollowupSection, type FollowupItem } from './_components/FollowupSection'
import { followupVisible, todayJst } from '@/lib/proposal-followups'

const STATUS_LABEL: Record<string, string> = {
  discussion: '議論中',
  voting:     '投票中',
  passed:     '可決',
  rejected:   '否決',
  closed:     '集計済（諮問）',
  draft:      '下書き',
}

// SNS でリンクを貼ったときにタイトルと概要のカードが出るようにする
// （提案告知の SNS 投稿からの流入導線。OG 画像は未整備）
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const { data: proposal } = await supabase
    .from('proposals')
    .select('title, body, status')
    .eq('id', id)
    .maybeSingle()
  if (!proposal) return { title: 'CiDAO - 市民DAO' }

  const description = `${String(proposal.body).slice(0, 90)}… — 印西の市民DAO「CiDAO」の提案です。登録すると意見・投票で参加できます。`
  return {
    title: `${proposal.title} | CiDAO 提案`,
    description,
    openGraph: {
      title: `【${STATUS_LABEL[String(proposal.status)] ?? '提案'}】${proposal.title}`,
      description,
      siteName: 'CiDAO - 市民DAO',
      type: 'article',
    },
  }
}

export default async function ProposalDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  // 表示前に投票期間判定（48h 経過 → voting、voting_end_at 超過 → 結果確定）
  await finalizeVotingIfDue(id)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: proposal } = await supabase
    .from('proposals')
    .select('*')
    .eq('id', id)
    .single()

  if (!proposal) notFound()

  const meta = bindingMeta(proposal.binding_type)

  // 提案者情報
  const { data: proposer } = await supabase
    .from('members')
    .select('display_name, tier')
    .eq('id', proposal.proposer_id)
    .single()

  // 登録区分別の集計
  const { data: aggregates } = await supabase
    .from('vote_aggregates')
    .select('tier, choice, count, weight_total')
    .eq('proposal_id', id)

  // 自分の投票
  let myVote: { choice: string; retracted_at: string | null; disclose_identity: boolean } | null = null
  if (user) {
    const { data } = await supabase
      .from('votes')
      .select('choice, retracted_at, disclose_identity')
      .eq('proposal_id', id)
      .eq('voter_id', user.id)
      .maybeSingle()
    myVote = data
  }

  // 提案者だけが見られる「協力したいと名乗り出た人」（RLS: votes_select_disclosed_supporter）
  const isProposer = !!user && proposal.proposer_id === user.id
  let supporters: Supporter[] = []
  if (isProposer) {
    const { data: supporterVotes } = await supabase
      .from('votes')
      .select('voter_id')
      .eq('proposal_id', id)
      .eq('choice', STRONG_SUPPORT_CHOICE)
      .eq('disclose_identity', true)
      .is('retracted_at', null)
    const supporterIds = (supporterVotes ?? []).map((v) => v.voter_id)
    if (supporterIds.length > 0) {
      const { data: supporterMembers } = await supabase
        .from('members')
        .select('id, display_name, avatar_url')
        .in('id', supporterIds)
      supporters = (supporterMembers ?? []).map((m) => ({
        id: m.id,
        displayName: m.display_name,
        avatarUrl: m.avatar_url,
      }))
    }
  }

  // コメント・質問・回答（議論 F14）
  const { data: rawComments } = await supabase
    .from('comments')
    .select('id, author_id, kind, parent_id, body, likes, created_at')
    .eq('proposal_id', id)
    .order('created_at', { ascending: true })

  // 投稿者名取得
  const authorIds = Array.from(new Set((rawComments ?? []).map((c) => c.author_id)))
  const { data: authors } = authorIds.length > 0
    ? await supabase
        .from('members')
        .select('id, display_name')
        .in('id', authorIds)
    : { data: [] }
  const nameOf = new Map((authors ?? []).map((a) => [a.id, a.display_name]))

  const comments = (rawComments ?? []).map((c) => ({
    id: c.id,
    author_id: c.author_id,
    author_name: nameOf.get(c.author_id) ?? '匿名',
    kind: c.kind as 'question' | 'answer' | 'comment',
    parent_id: c.parent_id,
    body: c.body,
    likes: c.likes ?? 0,
    created_at: c.created_at,
    is_proposer: c.author_id === proposal.proposer_id,
  }))

  // 自分がいいね済みのコメントID（RLSで自分の行のみ返る）
  let myLikedIds: string[] = []
  if (user) {
    const { data: myLikes } = await supabase
      .from('comment_likes')
      .select('comment_id')
      .eq('member_id', user.id)
    myLikedIds = (myLikes ?? []).map((l) => l.comment_id)
  }

  // 管理者（committee/super）か（コメント削除ボタンの表示判定）
  let myIsAdmin = false
  if (user) {
    const { data: me } = await supabase
      .from('members')
      .select('admin_role')
      .eq('id', user.id)
      .maybeSingle()
    myIsAdmin = me?.admin_role === 'committee' || me?.admin_role === 'super'
  }

  // 提案のその後（可決・否決・集計済の提案だけ。投票中より前は出さない）
  let followups: FollowupItem[] = []
  if (followupVisible(proposal.status)) {
    const { data: followupRows } = await supabase
      .from('proposal_followups')
      .select('id, stage, note, department, happened_on, created_at')
      .eq('proposal_id', id)
      .order('happened_on', { ascending: true })
      .order('created_at', { ascending: true })
    followups = (followupRows ?? []) as FollowupItem[]
  }

  // 議論残り時間 / 投票残り時間
  const now = Date.now()
  const discussionEndsAt = proposal.discussion_start_at
    ? new Date(proposal.discussion_start_at).getTime() + 48 * 3600 * 1000
    : null
  const remainingDiscussionMin = discussionEndsAt ? Math.max(0, Math.floor((discussionEndsAt - now) / 60000)) : null
  const remainingVotingMin = proposal.voting_end_at
    ? Math.max(0, Math.floor((new Date(proposal.voting_end_at).getTime() - now) / 60000))
    : null

  return (
    <div className={`min-h-screen bg-slate-50 px-4 py-6 md:p-12 dark:bg-slate-950 ${accentClass('proposals')}`}>
      <article className="max-w-3xl mx-auto space-y-6">
        <BackLink href="/proposals">提案一覧</BackLink>
        <header className="space-y-3">
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded">{categoryLabel(proposal.category)}</span>
            <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded">{budgetLabel(proposal.budget_size)}</span>
            <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded">{meta?.label}</span>
            <span className="px-2 py-1 bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200 rounded font-semibold">
              {STATUS_LABEL[proposal.status]}
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-serif font-bold text-slate-900 dark:text-slate-100">
            {proposal.title}
          </h1>
          <p className="text-sm text-slate-500">
            提案者: {proposer?.display_name ?? '匿名'}
            {' · '}
            実施予定: {proposal.implementation_date}
          </p>
        </header>

        {/* 期限情報 */}
        {proposal.status === 'discussion' && remainingDiscussionMin !== null && (
          <div className="bg-amber-50 dark:bg-amber-950 border-l-4 border-amber-400 p-4 rounded text-sm">
            議論期間中（残り{Math.floor(remainingDiscussionMin / 60)}時間{remainingDiscussionMin % 60}分）
            <br />
            終了後、自動的に投票期間に移行します（{budgetLabel(proposal.budget_size).split('（')[0]}: {meta?.label.includes('諮問') ? '諮問' : '拘束的'}）
            <br />
            投票締切: {proposal.voting_deadline_override
              ? `${formatJstDate(new Date(`${proposal.voting_deadline_override}T00:00:00+09:00`))} 23:59（提案者指定）`
              : `${formatJstDate(quarterEndAt(new Date(discussionEndsAt ?? now)))} 23:59（四半期末）`}
          </div>
        )}
        {/* 提案者だけに見せる「このあとの流れ」。運営の承認は不要で、投稿と同時に公開済み */}
        {isProposer && proposal.status === 'discussion' && (
          <div className="bg-sky-50 dark:bg-sky-950 border-l-4 border-sky-400 p-4 rounded text-sm space-y-1">
            <div className="font-semibold">この提案は公開されました。このあとの流れ</div>
            <ol className="list-decimal pl-5 space-y-0.5">
              <li>議論期間（約48時間）：メンバーがコメント・質問で意見を寄せます</li>
              <li>自動で投票期間へ：締切日まで、CiDAOの登録メンバーが投票します</li>
              <li>SNS告知：運営が内容を確認のうえ、各SNSで告知し、投票への参加を呼びかけます（配信は少し遅れることがあります）</li>
            </ol>
            <div className="text-xs text-slate-500">コメントや質問が届くと、ベルでお知らせします。</div>
          </div>
        )}
        {proposal.status === 'voting' && remainingVotingMin !== null && (
          <div className="bg-emerald-50 dark:bg-emerald-950 border-l-4 border-emerald-500 p-4 rounded text-sm">
            投票期間中（残り {Math.floor(remainingVotingMin / 1440)}日 {Math.floor((remainingVotingMin % 1440) / 60)}時間）
          </div>
        )}

        {/* 運営（管理者）向け：投票締切の延長／諮問の再開 */}
        {myIsAdmin &&
          (proposal.status === 'voting' ||
            (proposal.status === 'closed' && proposal.binding_type === 'external')) && (
          <ExtendVotingForm
            proposalId={id}
            isReopen={proposal.status === 'closed'}
            minDate={new Date(now + 24 * 3600 * 1000).toISOString().slice(0, 10)}
          />
        )}

        {/* 本文 */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <p className="text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
            {proposal.body}
          </p>

          {proposal.related_links && proposal.related_links.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-500 mb-2">関連リンク</p>
              <ul className="text-sm space-y-1">
                {proposal.related_links.map((link: string, i: number) => (
                  <li key={i}>
                    <a href={link} target="_blank" rel="noopener" className="text-sky-600 dark:text-sky-400 hover:underline break-all">
                      {link}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* 投票 UI */}
        {meta && (
          <VoteSection
            proposalId={id}
            status={proposal.status}
            bindingType={proposal.binding_type}
            choices={[...meta.choices]}
            myChoice={myVote && !myVote.retracted_at ? myVote.choice : null}
            myDisclosed={!!myVote && !myVote.retracted_at && !!myVote.disclose_identity}
            isLoggedIn={!!user}
            isProposer={isProposer}
            proposerName={proposer?.display_name ?? null}
            aggregates={aggregates ?? []}
          />
        )}

        {/* 提案者だけに見える、協力を申し出た人の一覧 */}
        {isProposer && supporters.length > 0 && (
          <SupporterList proposalId={id} supporters={supporters} />
        )}

        {/* 登録区分別の可視化（投票期間中・終了後） */}
        {meta && (proposal.status === 'voting' || proposal.status === 'passed' || proposal.status === 'rejected' || proposal.status === 'closed') && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
            <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase mb-4">登録区分別投票状況</h2>
            <LiveLayerBars
              proposalId={id}
              initialAggregates={aggregates ?? []}
              choices={[...meta.choices]}
              liveEnabled={proposal.status === 'voting'}
            />
          </section>
        )}

        {/* 提案のその後（運営が記録する経過） */}
        {followupVisible(proposal.status) && (
          <FollowupSection
            proposalId={id}
            bindingType={proposal.binding_type}
            items={followups}
            isAdmin={myIsAdmin}
            today={todayJst()}
          />
        )}

        {/* 議論 F14 */}
        <CommentSection
          proposalId={id}
          proposerId={proposal.proposer_id}
          isLoggedIn={!!user}
          myUserId={user?.id ?? null}
          myVoteChoice={myVote && !myVote.retracted_at ? myVote.choice : null}
          isVoting={proposal.status === 'voting'}
          comments={comments}
          myLikedIds={myLikedIds}
          myIsAdmin={myIsAdmin}
        />
      </article>
    </div>
  )
}

