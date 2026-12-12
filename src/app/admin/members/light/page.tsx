import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import DirectNoticeButton from '../_components/DirectNoticeButton'
import DirectNoticeHistory from '../_components/DirectNoticeHistory'

const RESIDENCY_LABEL: Record<string, string> = {
  citizen: '市民',
  related_population: '関係人口',
}

const FAILURE_LABEL: Record<string, string> = {
  pkce: '始めた画面と戻った画面が違う',
  flow_state: '時間切れ・使用済み',
  cancelled: 'LINE の画面で取り消し',
  other: 'そのほか',
}

// 戻ってきた画面（/auth/callback を開いたブラウザ）の種類。src/lib/login-browser.ts の分類
const BROWSER_LABEL: Record<string, string> = {
  line: 'LINE の中',
  instagram: 'Instagram の中',
  facebook: 'Facebook の中',
  threads: 'Threads の中',
  tiktok: 'TikTok の中',
  x: 'X の中',
  ios_chrome: 'iPhone の Chrome',
  ios_firefox: 'iPhone の Firefox',
  ios_edge: 'iPhone の Edge',
  safari: 'Safari',
  android_chrome: 'Android の Chrome',
  samsung: 'Samsung のブラウザ',
  other: 'そのほか',
}

const PLATFORM_LABEL: Record<string, string> = { ios: 'iPhone', android: 'Android', other: 'パソコンほか' }

export default async function AdminMembersLightPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: isAdmin, error: rpcErr } = await supabase.rpc('is_admin')
  if (rpcErr || !isAdmin) redirect('/')

  const { data: members } = await supabase
    .from('members')
    .select('id, display_name, residency_type, created_at, last_active_at, contact_permission')
    .is('profile_confirmed_at', null)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })

  type Row = {
    id: string
    display_name: string
    residency_type: string | null
    created_at: string
    last_active_at: string | null
    contact_permission: boolean | null
  }
  const rows = (members ?? []) as Row[]

  // ログインの失敗（2026-12-12 事業主決定A）：LINE の確認は通ったのに CiDAO に入れなかった記録。直近30日
  // eslint-disable-next-line react-hooks/purity -- サーバーで毎回読む画面。描くたびに今の時刻から30日を数えてよい
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const { data: failuresData } = await supabase
    .from('login_failures')
    .select('id, created_at, stage, error_kind, browser, platform')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(50)
  type Failure = { id: string; created_at: string; stage: string; error_kind: string; browser: string; platform: string }
  const failures = (failuresData ?? []) as Failure[]

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 md:p-12">
      <div className="max-w-4xl mx-auto space-y-6">
        <nav className="text-xs text-slate-500 flex gap-3">
          <Link href="/" className="hover:underline">← ホーム</Link>
          <Link href="/admin" className="hover:underline">管理</Link>
          <Link href="/admin/members" className="hover:underline">← メンバー一覧</Link>
        </nav>

        <header className="space-y-1">
          <p className="text-xs tracking-[0.3em] text-slate-500 uppercase">Admin</p>
          <h1 className="text-3xl font-serif font-bold">表示名の確認がまだの人</h1>
          <p className="text-xs text-slate-500">
            登録したあと、プロフィールを一度も保存していない会員 {rows.length} 名（表示名は LINE の名前のまま。できることは、ほかの会員と同じ）。実名は保持していません。
          </p>
        </header>

        {rows.length === 0 ? (
          <p className="text-slate-400 text-center py-12">該当する会員はいません</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
              <thead>
                <tr className="text-left text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <th className="p-3">表示名</th>
                  <th className="p-3">居住区分</th>
                  <th className="p-3">登録日</th>
                  <th className="p-3">最終アクティブ</th>
                  <th className="p-3">連絡許可</th>
                  <th className="p-3">個別お知らせ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <td className="p-3 font-medium">{m.display_name}</td>
                    <td className="p-3 text-slate-500">{RESIDENCY_LABEL[m.residency_type ?? ''] ?? '—'}</td>
                    <td className="p-3 text-slate-500">{new Date(m.created_at).toLocaleDateString('ja-JP')}</td>
                    <td className="p-3 text-slate-500">{m.last_active_at ? new Date(m.last_active_at).toLocaleDateString('ja-JP') : '—'}</td>
                    <td className="p-3 text-slate-500">{m.contact_permission ? 'あり' : 'なし'}</td>
                    <td className="p-3">
                      <DirectNoticeButton
                        memberId={m.id}
                        displayName={m.display_name}
                        realName={null}
                        contactPermission={m.contact_permission}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <section className="space-y-2">
          <h2 className="text-lg font-bold">ログインの失敗（直近30日）</h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            LINE から戻ったあと CiDAO に入れず、ログイン画面に戻った記録です。名前・LINE の情報は残していません。
            「戻った画面」は LINE から戻ってきたブラウザです。「始めた画面と戻った画面が違う」で戻った画面が Safari のときは、アプリの中（Instagram など）や iPhone の Chrome、ホーム画面の CiDAO から始めた人と考えられます。
          </p>
          {failures.length === 0 ? (
            <p className="text-slate-400 text-sm py-4">記録はありません</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                <thead>
                  <tr className="text-left text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <th className="p-3">日時</th>
                    <th className="p-3">失敗の種類</th>
                    <th className="p-3">戻った画面</th>
                    <th className="p-3">端末</th>
                  </tr>
                </thead>
                <tbody>
                  {failures.map((f) => (
                    <tr key={f.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                      <td className="p-3 text-slate-500 whitespace-nowrap">
                        {new Date(f.created_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="p-3">{FAILURE_LABEL[f.error_kind] ?? f.error_kind}{f.stage === 'missing_code' ? '（戻り先の値なし）' : ''}</td>
                      <td className="p-3 text-slate-500">{BROWSER_LABEL[f.browser] ?? f.browser}</td>
                      <td className="p-3 text-slate-500">{PLATFORM_LABEL[f.platform] ?? f.platform}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <DirectNoticeHistory />
      </div>
    </div>
  )
}
