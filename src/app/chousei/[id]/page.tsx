import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { CalendarCheck } from 'lucide-react'
import { PageShell } from '@/components/layout/PageShell'
import { BackLink } from '@/components/layout/PageHeader'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { ANSWER_MARK, bestOptionIds, isAnswer, tally } from '@/lib/chousei'
import { ShareBox } from './_components/ShareBox'
import { AnswerForm, type PublicResponse } from './_components/AnswerForm'
import { OwnerPanel } from './_components/OwnerPanel'

// 日程調整の1件のページ。リンクを知っている人だけが見られる（検索にも出さない）
export const metadata: Metadata = {
  title: '日程調整 | CiDAO',
  robots: { index: false, follow: false },
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MARK_CLASS = {
  yes: 'text-emerald-700 dark:text-emerald-300',
  maybe: 'text-amber-600 dark:text-amber-300',
  no: 'text-slate-400 dark:text-slate-500',
} as const

export default async function ChouseiPollPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ created?: string }>
}) {
  const { id } = await params
  const { created } = await searchParams
  if (!UUID_RE.test(id)) notFound()
  const s = createServiceClient()
  if (!s) throw new Error('いま表示できません（設定の不足）')

  const { data: poll } = await s
    .from('schedule_polls')
    .select('id, owner_id, title, description, closed_at, decided_option_id, created_at')
    .eq('id', id)
    .maybeSingle()
  if (!poll) notFound()

  const [{ data: opts }, { data: resps }, { data: owner }] = await Promise.all([
    s.from('schedule_poll_options').select('id, label, sort').eq('poll_id', id).order('sort').order('created_at'),
    s.from('schedule_poll_responses').select('id, name, comment, answers, created_at').eq('poll_id', id).order('created_at'),
    s.from('members').select('display_name').eq('id', poll.owner_id).maybeSingle(),
  ])
  const options = (opts ?? []) as { id: string; label: string }[]
  const responses = (resps ?? []) as PublicResponse[]

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const isOwner = user?.id === poll.owner_id

  const t = tally(options.map((o) => o.id), responses)
  const best = new Set(poll.closed_at ? [] : bestOptionIds(t))
  const closed = !!poll.closed_at
  const decided = options.find((o) => o.id === poll.decided_option_id)

  return (
    <PageShell feature="help" width="default">
      <BackLink href="/chousei">日程調整</BackLink>

      <header className="space-y-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-sky-700 dark:text-sky-300">
          <CalendarCheck aria-hidden className="size-4" />
          日程調整{owner?.display_name ? `（作った人：${owner.display_name}さん）` : ''}
        </p>
        <h1 className="font-serif text-2xl font-bold text-slate-900 dark:text-slate-50">{poll.title}</h1>
        {poll.description && <p className="whitespace-pre-wrap text-base leading-relaxed text-slate-700 dark:text-slate-300">{poll.description}</p>}
        <div className="flex flex-wrap gap-2 text-base">
          <span className={`rounded-full px-2.5 py-0.5 font-semibold ${closed ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200'}`}>
            {closed ? '締め切りました' : '受付中'}
          </span>
          <span className="text-slate-600 dark:text-slate-300">回答 {responses.length} 人</span>
        </div>
        {decided && (
          <p className="rounded-xl border-2 border-emerald-500 bg-emerald-50 p-3 text-base font-bold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
            決まりました：{decided.label}
          </p>
        )}
      </header>

      {(isOwner || created) && <ShareBox pollId={poll.id} title={poll.title} justCreated={created === '1'} />}

      <section className="space-y-2" aria-labelledby="cs-table">
        <h2 id="cs-table" className="text-base font-semibold text-slate-800 dark:text-slate-100">みんなの答え</h2>
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="min-w-full border-collapse text-base">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800">
                {/* スマホの幅では ○△× の数の列を出さず、候補の下に数を書く（答えた人の列を多く見せるため） */}
                <th scope="col" className="sticky left-0 z-10 bg-slate-50 px-2 py-2 text-left font-semibold text-slate-700 sm:min-w-36 sm:px-3 dark:bg-slate-800 dark:text-slate-200">候補</th>
                <th scope="col" className="hidden px-2 py-2 text-center font-semibold text-emerald-700 sm:table-cell dark:text-emerald-300">○</th>
                <th scope="col" className="hidden px-2 py-2 text-center font-semibold text-amber-600 sm:table-cell dark:text-amber-300">△</th>
                <th scope="col" className="hidden px-2 py-2 text-center font-semibold text-slate-500 sm:table-cell">×</th>
                {responses.map((r) => (
                  <th key={r.id} scope="col" className="px-0.5 py-2 text-center text-sm font-medium text-slate-700 sm:px-2 sm:text-base dark:text-slate-200" title={r.name}>
                    <span className="mx-auto block max-w-[3.5rem] truncate sm:max-w-24">{r.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {options.map((o, i) => {
                const isBest = best.has(o.id)
                const isDecided = o.id === poll.decided_option_id
                const rowBg = isDecided ? 'bg-emerald-50 dark:bg-emerald-950' : isBest ? 'bg-amber-50 dark:bg-amber-950' : 'bg-white dark:bg-slate-900'
                return (
                  <tr key={o.id} className={`border-t border-slate-200 dark:border-slate-800 ${rowBg}`}>
                    <th scope="row" className={`sticky left-0 z-10 px-2 py-2 text-left font-medium text-slate-900 sm:px-3 dark:text-slate-50 ${rowBg}`}>
                      <span className="block whitespace-nowrap">{o.label}</span>
                      <span className="block whitespace-nowrap text-sm font-semibold tabular-nums sm:hidden">
                        <span className="text-emerald-700 dark:text-emerald-300">○{t[i].yes}</span>{' '}
                        <span className="text-amber-600 dark:text-amber-300">△{t[i].maybe}</span>{' '}
                        <span className="text-slate-500">×{t[i].no}</span>
                      </span>
                      {isDecided && <span className="mt-0.5 inline-block rounded bg-emerald-600 px-1.5 py-0.5 text-sm font-bold whitespace-nowrap text-white">決定</span>}
                      {!isDecided && isBest && <span className="mt-0.5 inline-block rounded bg-amber-500 px-1.5 py-0.5 text-sm font-bold whitespace-nowrap text-white">集まりやすい</span>}
                    </th>
                    <td className="hidden px-2 py-2 text-center font-bold tabular-nums text-emerald-700 sm:table-cell dark:text-emerald-300">{t[i].yes}</td>
                    <td className="hidden px-2 py-2 text-center tabular-nums text-amber-600 sm:table-cell dark:text-amber-300">{t[i].maybe}</td>
                    <td className="hidden px-2 py-2 text-center tabular-nums text-slate-500 sm:table-cell">{t[i].no}</td>
                    {responses.map((r) => {
                      const a = r.answers?.[o.id]
                      return (
                        <td key={r.id} className={`px-0.5 py-2 text-center text-base font-bold sm:px-2 ${isAnswer(a) ? MARK_CLASS[a] : 'text-slate-300'}`}>
                          {isAnswer(a) ? ANSWER_MARK[a] : '－'}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {responses.length === 0 && <p className="text-base text-slate-500 dark:text-slate-400">まだ誰も答えていません。</p>}
        {responses.some((r) => r.comment) && (
          <ul className="space-y-1 text-base">
            {responses.filter((r) => r.comment).map((r) => (
              <li key={r.id} className="rounded-lg bg-slate-100 px-3 py-2 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <b className="font-semibold">{r.name}</b>：{r.comment}
              </li>
            ))}
          </ul>
        )}
      </section>

      <AnswerForm pollId={poll.id} options={options} responses={responses} closed={closed} />

      {isOwner && (
        <OwnerPanel
          pollId={poll.id}
          title={poll.title}
          description={poll.description ?? ''}
          options={options}
          responses={responses.map((r) => ({ id: r.id, name: r.name }))}
          closed={closed}
          decidedOptionId={poll.decided_option_id}
          bestOptionIds={[...best]}
        />
      )}

      <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
        このページは、リンクを知っている人だけが見られます。名前とひとことは、このページを開いた人に見えます。
        困ったことがあれば、<a href="/bug-report" className="underline">運営に相談</a>してください。
      </p>
    </PageShell>
  )
}
