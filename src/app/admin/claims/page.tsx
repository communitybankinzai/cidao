import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { nameWithSan } from '@/lib/honorific'
import { approveClaim, rejectClaim } from '../../orgs/actions'

const ROLE_LABEL: Record<string, string> = {
  representative: '代表者',
  officer: '役員',
  member: '会員',
}

export default async function AdminClaimsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: isAdmin, error: rpcErr } = await supabase.rpc('is_admin')
  if (rpcErr || !isAdmin) redirect('/')

  // memberships から members への関係は2本ある（member_id と approved_by）。
  // どちらかを指定しないと問い合わせがエラーになり、承認待ちが「0件」に見える
  // （2026-11-16 発覚：新しい団体の申告3件が17〜33日のあいだ表示されなかった）。
  const { data: claims, error: claimsError } = await supabase
    .from('memberships')
    .select(
      'org_id, member_id, role, status, joined_at, organizations(id, name, type, representative_id, public_flag), members!memberships_member_id_fkey(display_name, residency_type, self_introduction)',
    )
    .eq('status', 'claimed')
    .is('left_at', null)
    .order('joined_at', { ascending: false })

  type Row = NonNullable<typeof claims>[number]
  const rows = (claims ?? []) as Row[]

  // 最近30日の処理（誰が承認・却下したか）。通知を見て開いたら0件だった、を防ぐ（2026-12-04 代表の指摘）。
  // 承認は memberships.approved_by から（記録を足す前の承認も出る）、却下は申告の行が消えるので audit_logs から。
  // eslint-disable-next-line react-hooks/purity -- サーバー部品で開いた時刻から30日を数えるだけ
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const [{ data: approvedRows }, { data: rejectLogs }] = await Promise.all([
    supabase
      .from('memberships')
      .select(
        'org_id, member_id, role, approved_at, approved_by, organizations(name), members!memberships_member_id_fkey(display_name)',
      )
      .eq('status', 'confirmed')
      .gte('approved_at', since)
      .order('approved_at', { ascending: false })
      .limit(30),
    supabase
      .from('audit_logs')
      .select('actor_id, detail, timestamp')
      .eq('action', 'claim.reject')
      .gte('timestamp', since)
      .order('timestamp', { ascending: false })
      .limit(30),
  ])

  type Done = { key: string; kind: 'approve' | 'reject' | 'auto'; at: string; memberName: string; orgName: string; role: string | null; byId: string | null }
  const done: Done[] = []
  for (const a of approvedRows ?? []) {
    done.push({
      key: `a:${a.org_id}:${a.member_id}`,
      kind: a.approved_by ? 'approve' : 'auto',
      at: String(a.approved_at),
      memberName: (a.members as unknown as { display_name?: string } | null)?.display_name ?? '（不明）',
      orgName: (a.organizations as unknown as { name?: string } | null)?.name ?? '（不明な団体）',
      role: a.role,
      byId: a.approved_by,
    })
  }
  for (const [i, r] of (rejectLogs ?? []).entries()) {
    const d = (r.detail ?? {}) as { member_name?: string; org_name?: string; role?: string }
    done.push({
      key: `r:${i}:${r.timestamp}`,
      kind: 'reject',
      at: String(r.timestamp),
      memberName: d.member_name ?? '（不明）',
      orgName: d.org_name ?? '（削除された団体）',
      role: d.role ?? null,
      byId: r.actor_id,
    })
  }
  done.sort((x, y) => (x.at < y.at ? 1 : -1))
  const byIds = [...new Set(done.map((d) => d.byId).filter((v): v is string => !!v))]
  const byName = new Map<string, string>()
  if (byIds.length > 0) {
    const { data: ms } = await supabase.from('members').select('id, display_name').in('id', byIds)
    for (const m of ms ?? []) byName.set(m.id, m.display_name)
  }

  async function handleApprove(formData: FormData) {
    'use server'
    const orgId = String(formData.get('org_id') ?? '')
    const memberId = String(formData.get('member_id') ?? '')
    if (orgId && memberId) await approveClaim(orgId, memberId)
  }

  async function handleReject(formData: FormData) {
    'use server'
    const orgId = String(formData.get('org_id') ?? '')
    const memberId = String(formData.get('member_id') ?? '')
    if (orgId && memberId) await rejectClaim(orgId, memberId)
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 md:p-12">
      <div className="max-w-4xl mx-auto space-y-6">
        <nav className="text-xs text-slate-500 flex gap-3">
          <Link href="/" className="hover:underline">← ホーム</Link>
          <Link href="/admin" className="hover:underline">管理</Link>
        </nav>

        <header className="space-y-1">
          <p className="text-xs tracking-[0.3em] text-slate-500 uppercase">Admin</p>
          <h1 className="text-3xl font-serif font-bold">所属申告キュー</h1>
          <p className="text-xs text-slate-500">
            メンバーが /me/edit から申告した所属団体（status=claimed）の承認・却下。代表者承認時、対象団体に既存代表者がいなければ <code className="text-[10px]">organizations.representative_id</code> を自動更新する。
          </p>
        </header>

        {claimsError ? (
          <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-4">
            承認待ちの一覧を読めませんでした。「0件」ではありません。開発担当に知らせてください：{claimsError.message}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-slate-400 text-center py-12">承認待ちの申告はありません</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((c) => {
              const org = c.organizations as unknown as { id: string; name: string; type: string; representative_id: string | null; public_flag: boolean } | null
              const m = c.members as unknown as { display_name: string; residency_type: string; self_introduction: string | null } | null
              const hasExistingRep = !!org?.representative_id
              const isRepClaim = c.role === 'representative'
              const isNewOrg = org ? !org.public_flag : false
              return (
                <li
                  key={`${c.org_id}:${c.member_id}`}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-sm font-semibold">
                        {m?.display_name ?? '(unknown member)'}
                        <span className="text-xs font-normal text-slate-500">
                          {' → '}
                          {org ? (
                            <Link href={`/orgs/${org.id}`} className="hover:underline">{org.name}</Link>
                          ) : (
                            '(team unknown)'
                          )}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        {isNewOrg && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 font-semibold">
                            🆕 新規団体（承認で公開）
                          </span>
                        )}
                        <span
                          className={
                            'px-1.5 py-0.5 rounded font-semibold ' +
                            (isRepClaim
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
                              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300')
                          }
                        >
                          申告ロール: {ROLE_LABEL[c.role] ?? c.role}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                          居住: {m?.residency_type === 'citizen' ? '市民' : '関係人口'}
                        </span>
                        {isRepClaim && hasExistingRep && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200">
                            ⚠ 既に代表者が登録されている団体です
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                          申請: {new Date(c.joined_at).toLocaleDateString('ja-JP')}
                        </span>
                      </div>
                      {m?.self_introduction && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 mt-1">
                          {m.self_introduction}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col gap-1.5 shrink-0">
                      <form action={handleApprove}>
                        <input type="hidden" name="org_id" value={c.org_id} />
                        <input type="hidden" name="member_id" value={c.member_id} />
                        <Button type="submit" className="w-full">承認</Button>
                      </form>
                      <form action={handleReject}>
                        <input type="hidden" name="org_id" value={c.org_id} />
                        <input type="hidden" name="member_id" value={c.member_id} />
                        <Button type="submit" variant="outline" className="w-full">却下</Button>
                      </form>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        <section className="space-y-2 pt-4">
          <h2 className="text-lg font-semibold">最近30日の処理</h2>
          <p className="text-xs text-slate-500">
            だれが承認・却下したかを運営メンバーどうしで確かめるための一覧です。通知を見て開いたのに承認待ちが0件なら、ここで処理済みかどうかを確かめてください。
          </p>
          {done.length === 0 ? (
            <p className="text-sm text-slate-400 py-4">この30日に処理した申告はありません</p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
              {done.map((d) => {
                const by = d.byId ? (byName.get(d.byId) ?? '（不明な運営メンバー）') : null
                return (
                  <li key={d.key} className="px-4 py-2.5 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span
                      className={
                        'px-1.5 py-0.5 rounded text-[11px] font-semibold ' +
                        (d.kind === 'reject'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
                          : d.kind === 'auto'
                            ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200')
                      }
                    >
                      {d.kind === 'reject' ? '却下' : d.kind === 'auto' ? '自動承認' : '承認'}
                    </span>
                    <span className="min-w-0">
                      {d.memberName}
                      <span className="text-slate-500"> → {d.orgName}</span>
                      {d.role && <span className="text-xs text-slate-500">（{ROLE_LABEL[d.role] ?? d.role}）</span>}
                    </span>
                    <span className="text-xs text-slate-600 dark:text-slate-400 ml-auto">
                      {by ? `${nameWithSan(by)}が${d.kind === 'reject' ? '却下' : '承認'}` : '運営の操作なし'}
                      {' ・ '}
                      {new Date(d.at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
