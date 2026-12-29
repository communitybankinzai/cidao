import { PageShell } from '@/components/layout/PageShell'
import { PageHeader } from '@/components/layout/PageHeader'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { Avatar } from '@/components/ui/avatar'
import { newArrivalsAmong, searchPublicProfiles } from '@/lib/talent-bank/profile/read'
import TalentMatchLink from './_components/TalentMatchLink'

// 新着の印に添える登録日（日本時間の「12月30日」）
const joinedDay = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric' })

// 2026-09-15 一本化：従来の公開PR（member_profiles_pr）は talent_profiles へ移し替えたので、一覧は新しい方だけを読む
export default async function TalentPage({ searchParams }: { searchParams: Promise<{ q?: string; tag?: string; area?: string }> }) {
  const filters = await searchParams
  const published = await searchPublicProfiles()
  const matching = filters.q || filters.tag || filters.area ? await searchPublicProfiles(filters) : published
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const ids = matching.map(p => p.member_id)
  const { data: members } = ids.length ? await supabase.from('members').select('id, avatar_url, avatar_position, avatar_zoom').in('id', ids) : { data: [] }
  const avatars = new Map((members ?? []).map(m => [m.id, m]))
  // 新着の印（2026-12-30 事業主指示）：初めて公開してから14日以内の人。見る人に出している人だけを渡す
  const arrivals = await newArrivalsAmong(matching.map(p => p.profile_id))

  return (
    <PageShell feature="talent" width="default">
      <PageHeader feature="talent"
        compact
        title="人材をさがす"
        summary="登録メンバーの一覧です。スキル・経験を活かしたい人と募集する人をつなぐ。"
        actions={
          user && (
            <Link href="/me/talent"><Button variant="outline">自分の紹介を作る・直す</Button></Link>
          )
        }
      />

      <TalentMatchLink />

      <form action="/talent" className="grid gap-3 rounded-lg border bg-white dark:bg-slate-900 p-4 sm:grid-cols-2">
        <label className="text-sm">キーワード<input name="q" defaultValue={filters.q} placeholder="表示名・紹介・タグ" maxLength={100} className="mt-1 w-full rounded border bg-background p-2" /></label>
        <label className="text-sm">活動地域<input name="area" defaultValue={filters.area} placeholder="印西市・オンラインなど" maxLength={100} className="mt-1 w-full rounded border bg-background p-2" /></label>
        <label className="text-sm">タグ<select name="tag" defaultValue={filters.tag ?? ''} className="mt-1 w-full rounded border bg-background p-2"><option value="">すべて</option>{Array.from(new Map(published.flatMap(p => p.tags).map(t => [t.slug, t])).values()).map(t => <option key={t.slug} value={t.slug}>{t.label}</option>)}</select></label>
        <div className="flex items-end gap-3"><Button type="submit">検索</Button><Link href="/talent" className="text-sm underline">条件を解除</Link></div>
      </form>

      {matching.length === 0 ? (
        <p className="text-slate-400 text-center py-12">{published.length ? '条件に合う人はいませんでした' : '公開中の人材プロフィールはまだありません'}</p>
      ) : (
        <ul className="grid md:grid-cols-2 gap-5">
          {matching.map(p => {
            const mem = avatars.get(p.member_id)
            const arrived = arrivals.get(p.profile_id)
            return <li key={p.profile_id}><Link href={`/talent/${p.member_id}?subject=${p.subject_id}`} className="block h-full bg-white dark:bg-slate-900 p-4 border-2 border-slate-300 dark:border-slate-700 rounded-xl shadow-md hover:border-slate-500 hover:shadow-lg dark:hover:border-slate-500 transition">
              <div className="flex items-start gap-3">
                <Avatar src={mem?.avatar_url ?? null} name={p.display_name} size="lg" objectPosition={mem?.avatar_position ?? undefined} zoom={mem?.avatar_zoom ?? undefined} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2"><h2 className="min-w-0 font-semibold truncate">{p.display_name}</h2>{arrived && <span className="shrink-0 rounded-full bg-sky-500 px-2 py-0.5 text-xs font-semibold text-white">新着</span>}</div>
                  {arrived && <p className="mt-0.5 text-xs text-muted-foreground">{joinedDay.format(new Date(arrived))}に登録</p>}
                  <p className="mt-1 text-sm line-clamp-3">{p.summary_short}</p>
                  <ul className="mt-2 flex flex-wrap gap-2" aria-label="タグ">{p.tags.slice(0, 3).map(t => <li key={t.id} className="rounded-full bg-muted px-2 py-1 text-xs">{t.label}</li>)}</ul>
                  <p className="mt-2 text-xs text-sky-600">詳細を見て声をかける →</p>
                </div>
              </div>
            </Link></li>
          })}
        </ul>
      )}
    </PageShell>
  )
}
