import { BackLink } from '@/components/layout/PageHeader'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { Button } from '@/components/ui/button'
import { Avatar } from '@/components/ui/avatar'
import { summarize, evaluateBadges, ACTION_LABELS } from '@/lib/contribution-summary'
import { categoryLabel } from '@/lib/categories'
import { findMatchingOrgs, type EnrichedMatch } from '@/lib/match-orgs'
import { TYPE_LABEL as ORG_TYPE_LABEL } from '@/lib/org-labels'
import DeleteAccountSection from './_components/DeleteAccountSection'
import DisasterNotifySettings from './_components/DisasterNotifySettings'
import GomiNotifySettings from './_components/GomiNotifySettings'
import RegisterConfirmSettings from './_components/RegisterConfirmSettings'
import BroadcastNotifySettings from './_components/BroadcastNotifySettings'
import { SaveGroup } from './_components/SaveGroup'
import { PushToggle } from '@/components/PushToggle'
import { PushNudge } from '@/components/PushNudge'
import { InstallNudge } from '@/components/InstallNudge'

const REFERENCE_ONLY_BADGE = {
  label: '📖 活動を知る参考・CiDAO からは申し込めません',
  className: 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800',
}

const RECRUITMENT_BADGE: Record<string, { label: string; className: string }> = {
  open: {
    label: '🟢 募集中',
    className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  unknown: {
    label: '⚪ 募集状況未確認',
    className: 'bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-200 dark:border-slate-700',
  },
  invitation_only: {
    label: '🔵 招待制',
    className: 'bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 border-sky-200 dark:border-sky-800',
  },
  closed: {
    label: '⛔ 募集停止中',
    className: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300 border-red-200 dark:border-red-800',
  },
}

// 2026-11-28 に仮登録・本登録の区別をやめた。札を出すのは本人確認済みだけ（label が null の区分は札を出さない）。
// 重みは DB の calc_vote_weight と同じ値
const TIER_LABEL: Record<string, { label: string | null; weight_citizen: string; weight_related: string; color: string }> = {
  email_only: { label: null,                        weight_citizen: '0.3', weight_related: '0.15', color: '' },
  verified:   { label: 'マイナンバー確認済（将来）', weight_citizen: '1.0', weight_related: '0.5',  color: 'bg-sky-200 text-sky-900' },
}

export default async function MyPage({
  searchParams,
}: {
  searchParams: Promise<{ updated?: string; handoff?: string }>
}) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/me')

  // 本人の行は、会員同士には読ませない列（通知設定など）も要るのでサービスロールで読む（本人確認済み・id を固定）
  const { data: member } = await (createServiceClient() ?? supabase)
    .from('members')
    .select('*')
    .eq('id', user.id)
    .single()

  if (!member) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p>プロフィール取得に失敗しました</p>
      </div>
    )
  }

  // ごみの日の町名とお知らせ（本人と管理者だけが読める表・2026-12-07）
  const { data: residence } = await supabase
    .from('member_residence')
    .select('town, gomi_notify, flood_notify, bouhan_notify, rain_notify')
    .eq('member_id', user.id)
    .maybeSingle()

  const { data: contributions } = await supabase
    .from('contributions')
    .select('action_type, pt, reason, related_id, created_at')
    .eq('actor_id', user.id)
    .order('created_at', { ascending: false })
    .limit(200)

  const summary = summarize(contributions ?? [])
  const badges = evaluateBadges(contributions ?? [], summary.total)

  // ポイント履歴の related_id → 提案タイトル解決（提案系アクションのリンク表示用）
  const relatedIds = Array.from(
    new Set((contributions ?? []).map((c) => c.related_id).filter((id): id is string => !!id))
  )
  const { data: relatedProposals } = relatedIds.length > 0
    ? await supabase.from('proposals').select('id, title').in('id', relatedIds)
    : { data: [] }
  const proposalTitleOf = new Map((relatedProposals ?? []).map((p) => [p.id, p.title]))

  const { data: myProposals } = await supabase
    .from('proposals')
    .select('id, title, status, category, created_at')
    .eq('proposer_id', user.id)
    .neq('status', 'draft')
    .order('created_at', { ascending: false })
    .limit(10)

  // 人材バンク掲載状態
  const { data: myPr } = await supabase
    .from('member_profiles_pr')
    .select('message_acceptance, public_scope, contributions')
    .eq('member_id', user.id)
    .maybeSingle()

  // 届いた声がけの未読件数（受信箱バッジ用）
  const { count: unreadInquiries } = await supabase
    .from('talent_inquiries')
    .select('id', { count: 'exact', head: true })
    .eq('to_member_id', user.id)
    .is('read_at', null)

  // ログインメアドが org.contact_email と一致する団体（団体メアドでログインしてないかチェック）
  const userEmail = user.email ?? null
  let collidingOrgs: { id: string; name: string }[] = []
  if (userEmail) {
    const { data } = await supabase
      .from('organizations')
      .select('id, name')
      .ilike('contact_email', userEmail)
      .limit(5)
    collidingOrgs = data ?? []
  }

  const tierInfo = TIER_LABEL[member.tier] ?? TIER_LABEL.email_only

  // /me?updated=1（保存直後）かつ興味分野が入っているとき限り、match-orgs を呼ぶ
  // 通常閲覧では Claude API を叩かない（クレジット節約）
  let matchResult: EnrichedMatch[] | null = null
  let matchError: string | null = null
  if (sp.updated && (member.interests ?? []).length > 0) {
    try {
      const r = await findMatchingOrgs(user.id, supabase)
      if (r.ok) {
        matchResult = r.matches
      } else if (r.reason === 'no_candidates') {
        matchResult = []
      }
    } catch (err) {
      matchError = err instanceof Error ? err.message : String(err)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 md:p-12 dark:bg-slate-950">
      <div className="max-w-3xl mx-auto space-y-6">
        <BackLink href="/">ホーム</BackLink>

        {sp.updated && (
          <div className="bg-emerald-50 dark:bg-emerald-950 border-l-4 border-emerald-500 p-3 rounded text-sm">
            プロフィールを更新しました
          </div>
        )}

        {/* 本登録・保存の直後に、ホーム画面への追加を案内する（2026-11-24 事業主決定・A案）。
            自動では追加できないので、Android はボタン・iPhone は3手順・LINE の中は「開き直す」を出す。
            追加済み・閉じた人・パソコンには出ない（InstallNudge の中で判定） */}
        {sp.updated && <InstallNudge />}

        {/* 本登録・保存の直後に、スマホへの通知の案内を出す（2026-11-22。運営の一斉お知らせに気づけない人が多いため）。
            設定ずみ・「今は設定しない」を押した人・対応していない端末には出ない（PushNudge の中で判定） */}
        {sp.updated && <PushNudge skipIosInstall />}

        {/* 保存直後で一覧に載っていなければ、掲載には人材バンクでの公開が別途必要なことを明示
            （「登録したのに登録メンバー一覧に載らない」問い合わせ対策） */}
        {sp.updated && !myPr && (
          <div className="bg-sky-50 dark:bg-sky-950 border-l-4 border-sky-500 p-4 rounded space-y-2">
            <p className="text-sm font-semibold text-sky-900 dark:text-sky-100">
              📣 「登録メンバー」一覧に載るには、人材バンクでの公開が必要です
            </p>
            <p className="text-xs text-sky-700 dark:text-sky-300">
              プロフィールの保存だけでは <Link href="/talent" className="underline">登録メンバー一覧</Link> には表示されません。
              人材バンクで紹介文を作って公開を申請し、運営が確認すると一覧に載り、団体から声がかかるようになります。
            </p>
            <Link href="/me/talent">
              <Button size="sm">人材バンクに紹介文を作る</Button>
            </Link>
          </div>
        )}

        {/* マッチング結果（更新直後のみ） */}
        {sp.updated && matchResult !== null && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
            <div className="flex justify-between items-baseline">
              <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">
                あなたに合う団体
              </h2>
              <span className="text-[10px] text-slate-400">AI が興味分野から提案</span>
            </div>
            {matchResult.length === 0 ? (
              <p className="text-sm text-slate-500">
                現状の興味分野に合致する団体は見つかりませんでした。
                <Link href="/orgs" className="text-slate-700 dark:text-slate-300 hover:underline ml-1">
                  全団体一覧から探す →
                </Link>
              </p>
            ) : (
              <ul className="space-y-3">
                {matchResult.map((m) => {
                  // 代表者のいない団体は「活動を知る参考」の札にする（2026-12-20 事業主決定A。参加は申し込めないため）
                  const badge = m.accepts_join
                    ? (RECRUITMENT_BADGE[m.recruitment_status] ?? RECRUITMENT_BADGE.unknown)
                    : REFERENCE_ONLY_BADGE
                  return (
                    <li key={m.org_id}>
                      <Link
                        href={`/orgs/${m.org_id}`}
                        className="block p-3 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 space-y-1.5"
                      >
                        <div className="flex justify-between items-baseline gap-2">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {m.name}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {ORG_TYPE_LABEL[m.type] ?? m.type}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{m.reason}</p>
                        <span className={`inline-block text-[10px] px-2 py-0.5 rounded border ${badge.className}`}>
                          {badge.label}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="text-[10px] text-slate-400">
              📖 の団体は、公開されている資料から載せた団体で、CiDAO 上の代表者がまだいません。CiDAO からは参加を申し込めないので、活動を知る参考としてご覧ください。
            </p>
            <div className="text-right">
              <Link href="/orgs" className="text-xs text-slate-500 hover:underline">
                すべての団体を見る →
              </Link>
            </div>
          </section>
        )}
        {sp.updated && matchError && (
          <div className="bg-amber-50 dark:bg-amber-950 border-l-4 border-amber-500 p-3 rounded text-xs text-amber-900 dark:text-amber-100">
            マッチング処理に失敗しました（{matchError}）
          </div>
        )}

        <header className="space-y-3">
          <p className="text-xs tracking-[0.3em] text-slate-500 uppercase">マイページ</p>
          <div className="flex items-center gap-4">
            <Avatar
              src={member.avatar_url}
              name={member.display_name}
              size="xl"
              objectPosition={member.avatar_position ?? undefined}
              zoom={member.avatar_zoom ?? undefined}
            />
            <div className="flex-1 min-w-0 space-y-2">
              <h1 className="text-2xl md:text-3xl font-serif font-bold text-slate-900 dark:text-slate-100 truncate">
                {member.display_name}
              </h1>
              <div className="flex flex-wrap gap-2 text-xs">
                {tierInfo.label && <span className={`px-2 py-1 rounded ${tierInfo.color}`}>{tierInfo.label}</span>}
                <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded text-slate-600">
                  {member.residency_type === 'citizen' ? '市民' : '関係人口'}
                </span>
                <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded text-slate-600">
                  投票重み {member.residency_type === 'citizen' ? tierInfo.weight_citizen : tierInfo.weight_related}
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-1.5 shrink-0">
              <Link href="/me/edit">
                <Button size="sm" variant="outline" className="w-full">編集</Button>
              </Link>
            </div>
          </div>
        </header>

        {/* 設定ページへのナビ（各画面の役割を明示） */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Link
            href="/me/edit"
            className="block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 hover:border-slate-400 transition"
          >
            <div className="flex items-center gap-2">
              <span className="text-lg" aria-hidden>📝</span>
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">プロフィール編集</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              表示名・興味分野など、基本情報の設定
            </p>
          </Link>
          {/* 人材バンク（2026-09-15 一本化）：従来の「公開PRの編集」と AI インタビュー版を1画面にまとめた */}
          <Link
            href="/me/talent"
            className="block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 hover:border-slate-400 transition"
          >
            <div className="flex items-center gap-2">
              <span className="text-lg" aria-hidden>🎬</span>
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">人材バンク</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              「登録メンバー」一覧に載る紹介文・写真と紹介動画・公開の設定
            </p>
          </Link>
          <Link
            href="/me/inbox"
            className="block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 hover:border-slate-400 transition md:col-span-2"
          >
            <div className="flex items-center gap-2">
              <span className="text-lg" aria-hidden>📥</span>
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">届いた声がけ</span>
              {(unreadInquiries ?? 0) > 0 && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 font-semibold">
                  未読 {unreadInquiries}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              あなたへの「活動の声がけ」の受信箱。ここから直接返信できます
            </p>
          </Link>
        </section>

        {/* プッシュ通知設定（id="push"：ごみの日の欄・番号でログインした直後に、ここへ飛ばす） */}
        <div id="push" className="scroll-mt-20 space-y-2">
          {sp.handoff === '1' && (
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
              ✓ ホーム画面のCiDAOに移りました。続けて、下の「通知を受け取る」を押し、「許可」を選んでください。
            </p>
          )}
          <PushToggle />
        </div>
        <p className="text-xs text-slate-500 -mt-4 px-1">
          📲 <Link href="/install" className="underline hover:text-slate-700 dark:hover:text-slate-300">
            スマホのホーム画面に追加してアプリとして使う方法
          </Link>
        </p>

        {/* 通知の4つの欄は、画面の下にいつも見えている「保存する」でまとめて保存する（2026-12-12 事業主決定A） */}
        <SaveGroup>
        {/* 災害情報の通知の希望（初期OFF。通知許可の直下に置く：2026-10-12） */}
        <DisasterNotifySettings prefs={(member.contact_preferences ?? {}) as Record<string, unknown>} />

        {/* 住んでいる町のお知らせ：町名と、前日18時のごみの日・近くの冠水道路（初期OFF・押した時点で保存：2026-12-07） */}
        <GomiNotifySettings town={residence?.town ?? ''} notify={residence?.gomi_notify === true} flood={residence?.flood_notify === true} bouhan={residence?.bouhan_notify === true} rain={residence?.rain_notify === true} />

        {/* イベント登録の確認通知を、スマホにも鳴らすか（初期ON・押した時点で保存。通知まわりの設定の隣に置く：2026-11-09） */}
        <RegisterConfirmSettings prefs={(member.contact_preferences ?? {}) as Record<string, unknown>} />

        {/* 全会員向けの自動通知（新しい団体・提案・会員の本登録など）の届け方を種類ごとに選ぶ（押した時点で保存：2026-11-16） */}
        <BroadcastNotifySettings prefs={(member.contact_preferences ?? {}) as Record<string, unknown>} />
        </SaveGroup>

        {/* 団体メアドでログイン中の警告 */}
        {collidingOrgs.length > 0 && (
          <div className="bg-amber-50 dark:bg-amber-950 border-l-4 border-amber-500 p-4 rounded space-y-2">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
              ⚠ このメアド ({user.email}) は団体の連絡先と一致しています
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-300">
              一致する団体: {collidingOrgs.map((o) => o.name).join(' / ')}
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-300">
              CiDAO アカウントは「1人1メアド」が原則です。団体メアドで登録すると、後任の代表に引き継ぐ際に履歴・投票・admin 権限がすべて旧代表のものとして残ります。<strong>個人のメアドで登録し直すことを推奨</strong>します（団体への投稿はログイン後に「団体として」を選択する形なので、個人メアドのままで全機能利用可能）。
            </p>
          </div>
        )}

        {/* 表示名の確認がまだの人への案内（2026-11-28：仮登録・本登録の区別をやめた。確認しなくても全部使える） */}
        {!member.profile_confirmed_at && (
          <div className="bg-amber-50 dark:bg-amber-950 border-l-4 border-amber-500 p-4 rounded space-y-2">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
              表示名の確認がまだです
            </p>
            <p className="text-xs text-amber-700 dark:text-amber-300">
              いまは LINE の名前がそのまま表示名になっています。提案・コメント・掲示板などに、この名前が出ます。「プロフィール編集」で確認して保存してください
            </p>
            <Link href="/me/edit">
              <Button size="sm">プロフィールを確認する</Button>
            </Link>
          </div>
        )}

        {/* 貢献度サマリ */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
          <div className="flex justify-between items-baseline">
            <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">貢献度</h2>
            <span className="text-xs text-slate-400">月次上限: 320pt</span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <Metric label="累計" value={`${summary.total} pt`} />
            <Metric label="今月" value={`${summary.monthlyTotal} pt`} />
            <Metric label="アクション数" value={`${(contributions ?? []).length}`} />
          </div>

          {Object.keys(summary.byAction).length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-slate-500">アクション内訳</summary>
              <ul className="mt-2 space-y-1">
                {Object.entries(summary.byAction)
                  .sort((a, b) => b[1].pt - a[1].pt)
                  .map(([key, v]) => (
                    <li key={key} className="flex justify-between text-xs">
                      <span>{ACTION_LABELS[key] ?? key}</span>
                      <span className="font-mono text-slate-600 dark:text-slate-400">
                        {v.count}回 / {v.pt}pt
                      </span>
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </section>

        {/* ポイント履歴 */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-3">
          <div className="flex justify-between items-baseline">
            <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">ポイント履歴</h2>
            <span className="text-xs text-slate-400">最新{Math.min((contributions ?? []).length, 200)}件</span>
          </div>
          {!contributions || contributions.length === 0 ? (
            <p className="text-sm text-slate-400">まだポイント履歴はありません</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {contributions.map((c, i) => {
                const proposalTitle = c.related_id ? proposalTitleOf.get(c.related_id) : null
                return (
                  <li key={i} className="py-2 flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <span className="text-slate-800 dark:text-slate-200">
                        {ACTION_LABELS[c.action_type] ?? c.action_type}
                      </span>
                      {proposalTitle && c.related_id && (
                        <Link
                          href={`/proposals/${c.related_id}`}
                          className="block text-xs text-slate-500 truncate hover:underline"
                        >
                          {proposalTitle}
                        </Link>
                      )}
                      <span className="block text-[10px] text-slate-400">
                        {new Date(c.created_at).toLocaleString('ja-JP')}
                      </span>
                    </div>
                    <span className="font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                      +{c.pt}pt
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {/* バッジ */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-3">
          <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">達成バッジ</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {badges.map((b) => (
              <div
                key={b.key}
                className={`text-center p-3 rounded border ${
                  b.achieved
                    ? 'bg-amber-50 dark:bg-amber-950 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-100'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400'
                }`}
                title={b.hint}
              >
                <div className="text-xs font-semibold">{b.label}</div>
                <div className="text-[10px] mt-1">{b.achieved ? '✓ 達成' : '未達成'}</div>
              </div>
            ))}
          </div>
        </section>

        {/* 人材バンク掲載状態 */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-3">
          <div className="flex justify-between items-start gap-3">
            <div>
              <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">登録メンバー掲載</h2>
              <p className="text-xs text-slate-500 mt-1">
                印西市内の市民活動団体や主催者があなたを見つけて、活動への声がけが届く仕組みです
              </p>
            </div>
            <Link href="/me/talent">
              <Button size="sm" variant="outline">人材バンクを開く</Button>
            </Link>
          </div>

          {!myPr ? (
            <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded p-3 text-sm space-y-1">
              <p className="text-slate-700 dark:text-slate-300">
                まだ登録メンバーとして掲載されていません
              </p>
              <p className="text-xs text-slate-500">
                人材バンクで紹介文を作って公開を申請し、運営が確認すると <Link href="/talent" className="underline">登録メンバー一覧</Link> に載り、団体から声がかかる可能性があります。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-slate-500">声がけ受付：</span>
                {myPr.message_acceptance === 'open' && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200">
                    🟢 誰からでも
                  </span>
                )}
                {myPr.message_acceptance === 'recommended_only' && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-200">
                    🔵 AI推薦経由のみ
                  </span>
                )}
                {myPr.message_acceptance === 'closed' && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200">
                    ⛔ 受け付けない
                  </span>
                )}
                <span className="text-xs text-slate-400 ml-2">公開範囲：</span>
                <span className="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                  {myPr.public_scope === 'public' && '完全公開'}
                  {myPr.public_scope === 'registered_only' && '登録ユーザーのみ'}
                  {myPr.public_scope === 'consent_only' && '連携同意者のみ'}
                </span>
              </div>
              {myPr.message_acceptance === 'closed' ? (
                <p className="text-xs text-rose-700 dark:text-rose-300">
                  ※ 「受け付けない」設定中は、登録メンバー詳細ページからのメッセージ送信ボタンが表示されません。
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  📍 <Link href={`/talent/${user.id}`} className="underline">公開ページを確認する</Link>
                </p>
              )}
            </div>
          )}
        </section>

        {/* 提案履歴 */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-3">
          <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase">あなたの提案</h2>
          {!myProposals || myProposals.length === 0 ? (
            <p className="text-sm text-slate-400">まだ提案はありません</p>
          ) : (
            <ul className="space-y-2">
              {myProposals.map((p) => (
                <li key={p.id}>
                  <Link href={`/proposals/${p.id}`} className="block p-2 rounded hover:bg-slate-50 dark:hover:bg-slate-800">
                    <div className="text-sm font-medium">{p.title}</div>
                    <div className="text-xs text-slate-500">{categoryLabel(p.category)} · {p.status}</div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 運営への相談・不具合の報告（返事はベルに届く） */}
        <section className="flex justify-between items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <span className="text-sm">運営に相談・不具合を知らせる</span>
          <Link href="/bug-report?source=cidao_app">
            <Button variant="outline" size="sm">相談・報告する</Button>
          </Link>
        </section>

        {member.ranking_opt_in && (
          <p className="text-xs text-center">
            <Link href="/ranking" className="text-slate-500 hover:underline">
              貢献度ランキングを見る →
            </Link>
          </p>
        )}

        <DeleteAccountSection />
        {/* 画面の下の「保存する」の帯に、末尾が隠れないよう空ける */}
        <div aria-hidden className="h-12" />
      </div>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-center">
      <div className="text-2xl font-bold text-slate-900 dark:text-slate-100">{value}</div>
      <div className="text-xs text-slate-500 mt-1">{label}</div>
    </div>
  )
}
