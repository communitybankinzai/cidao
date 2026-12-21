import type { Metadata } from 'next'
import Link from 'next/link'
import { CalendarCheck, Plus } from 'lucide-react'
import { PageShell } from '@/components/layout/PageShell'
import { CbiBand } from '@/components/CbiBand'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'

// 日程調整（2026-12-21 事業主決定A）。「調整さん」のように候補の日時に ○△× を集める道具。
// 作る人だけ CiDAO にログイン、答える人はログインなしでリンクから答える。リンクを知っている人だけが見られる。
// 試作として公開（2026-12-21 事業主指示「提案をまず上げてから試作として公開」）。続けるかは提案 ac8c9462 の投票で決める
const PROPOSAL_URL = '/proposals/ac8c9462-cce6-4a37-aa7a-644e3d91716e'

export const metadata: Metadata = {
  title: '日程調整 | CiDAO',
  description: '候補の日時を並べてリンクを送るだけ。みんなの ○△× が集まり、集まりやすい日がひと目で分かります。',
}

const TIPS = [
  '答える人はログインなしで答えられます。会員でない人にもリンクを送れます。',
  '候補は1行に1つ。日付と時刻を選んで「候補に足す」でも入れられます。',
  'リンクを知っている人だけが見られます。CiDAO の一覧には出ません。',
]

export default async function ChouseiTopPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  type Row = { id: string; title: string; closed_at: string | null; created_at: string; responses: { count: number }[] }
  let mine: Row[] = []
  if (user) {
    const s = createServiceClient()
    if (s) {
      const { data } = await s
        .from('schedule_polls')
        .select('id, title, closed_at, created_at, responses:schedule_poll_responses(count)')
        .eq('owner_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50)
      mine = (data ?? []) as Row[]
    }
  }

  const newHref = user ? '/chousei/new' : '/login?next=/chousei/new'

  return (
    <PageShell feature="help" width="narrow">
      <CbiBand icon={CalendarCheck} eyebrow="CiDAO くらしの道具（試作）" title="日程調整" lead="候補の日時を並べてリンクを送るだけ。集まりやすい日がひと目で分かります。" tips={TIPS} />

      <Link
        href={newHref}
        prefetch={false}
        className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-[#17324F] px-4 text-base font-semibold text-white hover:opacity-90"
      >
        <Plus aria-hidden className="size-5" />
        新しく日程調整を作る
      </Link>
      {!user && <p className="text-center text-sm text-slate-500 dark:text-slate-400">作るときだけ CiDAO へのログインが必要です（答える人は不要）。</p>}

      <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-base leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
        この道具は<b>試作</b>です。使う人が少なければ、公開を終えます。続けるかどうかは、提案への投票で決めます（2027年3月31日まで）。
        <Link href={PROPOSAL_URL} prefetch={false} className="ml-1 font-semibold underline">
          提案を見る・投票する
        </Link>
      </p>

      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">使い方</h2>
        <ol className="list-decimal space-y-1 pl-5 text-base text-slate-700 dark:text-slate-300">
          <li>題と候補の日時を入れて作ります。</li>
          <li>できたページのリンクを、LINE やメールで送ります。</li>
          <li>みんなが名前を入れて ○△× を付けます。いちばん集まりやすい日に印が付きます。</li>
          <li>決まったら「この日に決める」と「締め切る」を押します。</li>
        </ol>
      </section>

      {user && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">自分が作った日程調整</h2>
          {mine.length === 0 ? (
            <p className="text-base text-slate-500 dark:text-slate-400">まだありません。</p>
          ) : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {mine.map((p) => (
                <li key={p.id}>
                  <Link href={`/chousei/${p.id}`} prefetch={false} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 hover:bg-slate-50 dark:hover:bg-slate-800">
                    <span className="min-w-0">
                      <span className="block truncate text-base font-medium text-slate-900 dark:text-slate-50">{p.title}</span>
                      <span className="text-sm text-slate-500 dark:text-slate-400">
                        {new Date(p.created_at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })} 作成・回答 {p.responses?.[0]?.count ?? 0} 人
                      </span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-semibold ${p.closed_at ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200'}`}>
                      {p.closed_at ? '締め切り' : '受付中'}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </PageShell>
  )
}
