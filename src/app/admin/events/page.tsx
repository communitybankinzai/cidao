import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { countByRegistrar, registrarName, registrarRouteLabel } from '@/lib/event-registrar'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function AdminEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ by?: string }>
}) {
  const sp = await searchParams
  const by = sp.by && UUID_RE.test(sp.by) ? sp.by : null

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: isAdmin, error: rpcErr } = await supabase.rpc('is_admin')
  if (rpcErr || !isAdmin) redirect('/')

  // 代理登録を「だれが」したか。代理登録では organizer_id が登録した会員を指す。
  // 1回に1000件までしか返らないので、無くなるまで続きを取る。
  const proxyRows: { organizer_id: string }[] = []
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from('events')
      .select('organizer_id')
      .eq('proxy_registration', true)
      .order('id')
      .range(from, from + 999)
    proxyRows.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  const registrars = countByRegistrar(proxyRows)

  let query = supabase
    .from('events')
    .select('id, title, start_at, status, created_at, proxy_registration, organizer_id, external_source, proxy_source_url, event_participants(count)')
  // 人で絞ったときは「いつ登録したか」を見たいので、登録の新しい順にする
  query = by
    ? query.eq('proxy_registration', true).eq('organizer_id', by).order('created_at', { ascending: false })
    : query.order('start_at', { ascending: false })
  const { data: events } = await query.limit(100)

  type Row = {
    id: string
    title: string
    start_at: string
    status: string
    created_at: string
    proxy_registration: boolean
    organizer_id: string
    external_source: string | null
    proxy_source_url: string | null
    event_participants: { count: number }[]
  }
  const rows = (events ?? []) as unknown as Row[]

  const memberIds = [...new Set([...registrars.map((r) => r.id), ...rows.filter((r) => r.proxy_registration).map((r) => r.organizer_id)])]
  const { data: members } = memberIds.length
    ? await supabase.from('members').select('id, display_name').in('id', memberIds)
    : { data: [] }
  const nameOf = new Map((members ?? []).map((m) => [m.id, m.display_name]))
  const botMemberId = process.env.INGEST_BOT_MEMBER_ID
  const label = (organizerId: string) =>
    registrarName({ proxy_registration: true, organizer_id: organizerId }, nameOf.get(organizerId), botMemberId)

  const chip = 'rounded-full border px-3 py-1 text-xs transition'
  const chipOn = 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
  const chipOff = 'border-slate-300 bg-white text-slate-700 hover:border-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 md:p-12">
      <div className="max-w-4xl mx-auto space-y-6">
        <nav className="text-xs text-slate-500 flex gap-3">
          <Link href="/" className="hover:underline">← ホーム</Link>
          <Link href="/admin" className="hover:underline">管理</Link>
        </nav>

        <header className="space-y-1">
          <p className="text-xs tracking-[0.3em] text-slate-500 uppercase">Admin</p>
          <h1 className="text-3xl font-serif font-bold">イベント参加者一覧</h1>
          <p className="text-xs text-slate-500">
            {by
              ? '選んだ人が代理登録したイベントを、登録の新しい順に最大100件。'
              : '直近開催順に最大100件。イベントを選ぶと参加者・出欠状況を確認できます。'}
          </p>
        </header>

        {registrars.length > 0 && (
          <section className="space-y-2 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold">代理登録した人（全{proxyRows.length}件）</h2>
            <p className="text-xs text-slate-500">運営だけが見られます。名前を押すと、その人が登録したイベントに絞ります。</p>
            <div className="flex flex-wrap gap-2">
              <Link href="/admin/events" className={`${chip} ${by ? chipOff : chipOn}`}>すべて</Link>
              {registrars.map((r) => (
                <Link key={r.id} href={`/admin/events?by=${r.id}`} className={`${chip} ${by === r.id ? chipOn : chipOff}`}>
                  {label(r.id)} {r.count}件
                </Link>
              ))}
            </div>
          </section>
        )}

        {rows.length === 0 ? (
          <p className="text-slate-400 text-center py-12">イベントはまだありません</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/admin/events/${e.id}`}
                  className="flex items-center justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 hover:border-slate-400 dark:hover:border-slate-600 transition"
                >
                  <div>
                    <p className="font-semibold">{e.title}</p>
                    <p className="text-xs text-slate-500">
                      {new Date(e.start_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })} ／ {e.status}
                    </p>
                    {e.proxy_registration && (
                      <p className="text-xs text-slate-500">
                        代理登録：{label(e.organizer_id)}・{registrarRouteLabel(e)}・登録日 {new Date(e.created_at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                      </p>
                    )}
                  </div>
                  <span className="text-sm text-slate-500 whitespace-nowrap">参加 {e.event_participants?.[0]?.count ?? 0} 名 →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
