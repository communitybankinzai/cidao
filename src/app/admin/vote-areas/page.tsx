import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { GOMI_AREAS, areaLabel, areaOfTown } from '@/lib/gomi'
import { VOTE_AREA_MIN, aggregateVotesByArea } from '@/lib/vote-area'

// 投票の地域別集計（2026-12-07 事業主決定A「前日18時・区域ごとに集計」）。管理者だけが見られる。
// 会員がマイページで登録した町名（member_residence）を、市の11の収集区域にまとめて、提案ごとに人数を数える。
// 5人未満の区域は「その他・未登録」にまとめ、それも5人未満なら出さない（だれが投票したかを推測させない）。
// 町名・会員の名前はこの画面に出さない。数えるのは人数（重みは使わない）。撤回した票は除く。

export const dynamic = 'force-dynamic'

const STATUS_LABEL: Record<string, string> = { voting: '投票中', closed: '締切', passed: '可決', rejected: '否決' }

type ProposalRow = { id: string; title: string; status: string; voting_end_at: string | null }
type VoteRow = { proposal_id: string; voter_id: string; choice: string }
type ResidenceRow = { member_id: string; town: string | null }

export default async function AdminVoteAreasPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/admin/vote-areas')
  const { data: isAdmin, error } = await supabase.rpc('is_admin')
  if (error || !isAdmin) redirect('/')

  // 投票は本人の行しか読めないため、管理者を確かめたうえでサービスロールで数える
  const admin = createServiceClient() ?? supabase
  const { data: proposals } = await admin
    .from('proposals')
    .select('id, title, status, voting_end_at')
    .in('status', ['voting', 'closed', 'passed', 'rejected'])
    .order('voting_end_at', { ascending: false, nullsFirst: false })
    .limit(30)
  const list = (proposals ?? []) as ProposalRow[]

  const ids = list.map((p) => p.id)
  const { data: votes } = ids.length
    ? await admin.from('votes').select('proposal_id, voter_id, choice').in('proposal_id', ids).is('retracted_at', null)
    : { data: [] as VoteRow[] }
  const { data: residences } = await admin.from('member_residence').select('member_id, town').not('town', 'is', null)

  const townOf = new Map<string, string>()
  for (const r of (residences ?? []) as ResidenceRow[]) if (r.town) townOf.set(r.member_id, r.town)

  // 町名を登録した人の数（区域ごと・5人未満の区域はまとめる）
  const regByArea = new Map<string, number>()
  for (const town of townOf.values()) {
    const id = areaOfTown(town)?.id
    if (id) regByArea.set(id, (regByArea.get(id) ?? 0) + 1)
  }
  const regShown = GOMI_AREAS.filter((a) => (regByArea.get(a.id) ?? 0) >= VOTE_AREA_MIN)
  const regSmall = [...regByArea.values()].filter((n) => n < VOTE_AREA_MIN).reduce((s, n) => s + n, 0)

  const votesByProposal = new Map<string, VoteRow[]>()
  for (const v of (votes ?? []) as VoteRow[]) {
    const l = votesByProposal.get(v.proposal_id) ?? []
    l.push(v)
    votesByProposal.set(v.proposal_id, l)
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 md:p-12">
      <div className="max-w-4xl mx-auto space-y-6">
        <nav className="text-xs text-slate-500">
          <Link href="/admin" className="hover:underline">
            ← 管理画面
          </Link>
        </nav>
        <header className="space-y-1">
          <h1 className="text-2xl font-bold">投票の地域別集計</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            会員がマイページで登録した町名を、市の収集区域（{GOMI_AREAS.length}区域）にまとめて数えています。投票した人が{VOTE_AREA_MIN}
            人未満の区域は「その他・未登録」にまとめ、それも{VOTE_AREA_MIN}人未満なら表示しません。
          </p>
        </header>

        <section className="rounded-lg border border-slate-200 bg-white p-4 text-sm dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-semibold">町名を登録した会員：{townOf.size}人</h2>
          {regShown.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {regShown.map((a) => (
                <li key={a.id} className="rounded-full bg-slate-100 px-2.5 py-1 dark:bg-slate-800">
                  {areaLabel(a)}：{regByArea.get(a.id)}人
                </li>
              ))}
              {regSmall > 0 && <li className="rounded-full bg-slate-100 px-2.5 py-1 dark:bg-slate-800">{VOTE_AREA_MIN}人未満の区域：まとめて{regSmall >= VOTE_AREA_MIN ? `${regSmall}人` : '少数'}</li>}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-slate-500">まだ{VOTE_AREA_MIN}人以上の区域はありません。</p>
          )}
        </section>

        {list.length === 0 ? (
          <p className="text-sm text-slate-500">投票中・投票済みの提案はありません。</p>
        ) : (
          list.map((p) => {
            const vs = votesByProposal.get(p.id) ?? []
            const agg = aggregateVotesByArea(
              vs.map((v) => ({ voterId: v.voter_id, choice: v.choice })),
              townOf,
            )
            return (
              <section key={p.id} className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-sm font-semibold">
                  <Link href={`/proposals/${p.id}`} className="hover:underline">
                    {p.title}
                  </Link>
                  <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-normal dark:bg-slate-800">{STATUS_LABEL[p.status] ?? p.status}</span>
                </h2>
                {agg.total === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">まだ投票がありません。</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-slate-500 dark:border-slate-700">
                          <th className="py-1 pr-3 font-normal">区域</th>
                          <th className="py-1 pr-3 text-right font-normal">人数</th>
                          {agg.choices.map((c) => (
                            <th key={c} className="py-1 pr-3 text-right font-normal">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {agg.rows.map((r) => (
                          <tr key={r.key} className="border-b border-slate-100 dark:border-slate-800">
                            <td className="py-1 pr-3">{r.label}</td>
                            {r.hidden ? (
                              <td colSpan={agg.choices.length + 1} className="py-1 pr-3 text-right text-slate-400">
                                {VOTE_AREA_MIN}人未満のため表示しません
                              </td>
                            ) : (
                              <>
                                <td className="py-1 pr-3 text-right tabular-nums">{r.total}</td>
                                {agg.choices.map((c) => (
                                  <td key={c} className="py-1 pr-3 text-right tabular-nums">
                                    {r.counts?.[c] ?? 0}
                                  </td>
                                ))}
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-1 text-[11px] text-slate-500">投票した人：{agg.total}人（撤回を除く）</p>
                  </div>
                )}
              </section>
            )
          })
        )}
      </div>
    </div>
  )
}
