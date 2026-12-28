import { PageShell } from '@/components/layout/PageShell'
import { PageHeader } from '@/components/layout/PageHeader'
import { PostingRules } from '@/components/PostingRules'
import { MarkSeen } from '@/components/HomeTileEffects'
import { JoinCard } from '@/components/JoinCard'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { resolveFreefreePosterKind } from '@/lib/freefree-categories'
import FreefreeBrowser, { type FreefreeRow } from './_components/FreefreeBrowser'

export default async function FreefreePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: posts } = await supabase
    .from('freefree_posts')
    .select('id, title, body, category, location, created_at, expires_at, poster_type, poster_id, images, proxy_posted_by')
    .eq('status', 'active')
    // 掲載終了日を過ぎたものは、翌朝の期限切れ処理を待たずに外す
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(100)

  // クーポン保有 post_id セット
  const postIds = (posts ?? []).map((p) => p.id)
  const couponPostIds = new Set<string>()
  if (postIds.length > 0) {
    const { data: cs } = await supabase
      .from('coupons')
      .select('post_id')
      .in('post_id', postIds)
      .gt('expires_at', new Date().toISOString())
    ;(cs ?? []).forEach((c) => couponPostIds.add(c.post_id))
  }

  // org poster の場合、organizations.type と name を一括取得
  const orgIds = (posts ?? []).filter((p) => p.poster_type === 'org').map((p) => p.poster_id)
  const orgMap = new Map<string, { name: string; type: 'civic_group' | 'business' | 'government' }>()
  if (orgIds.length > 0) {
    const { data: orgs } = await supabase
      .from('organizations')
      .select('id, name, type')
      .in('id', orgIds)
    ;(orgs ?? []).forEach((o) => orgMap.set(o.id, { name: o.name, type: o.type as 'civic_group' | 'business' | 'government' }))
  }

  const rows: FreefreeRow[] = (posts ?? []).map((p) => {
    const org = p.poster_type === 'org' ? orgMap.get(p.poster_id) : undefined
    return {
      id: p.id,
      title: p.title,
      body: p.body,
      category: p.category,
      location: p.location,
      created_at: p.created_at,
      expires_at: p.expires_at,
      posterKind: resolveFreefreePosterKind(p.poster_type, org?.type),
      orgName: org?.name ?? null,
      proxied: !!p.proxy_posted_by,
      images: p.images ?? null,
      hasCoupon: couponPostIds.has(p.id),
    }
  })

  return (
    <PageShell feature="freefree" width="default">
      <PageHeader feature="freefree"
        compact
        title="地域応援掲示板"
        summary={
          <>
            印西の小さなお店・個人事業・団体・企業・行政を応援
            <span className="mt-1 block text-xs">
              <Link href="/freefree/for-shops" className="text-sky-700 hover:underline dark:text-sky-400">お店の方へ（無料で掲載できます）</Link>
            </span>
          </>
        }
        description={<PostingRules variant="line" />}
        actions={
          user && (
            <Link href="/freefree/new"><Button>掲載する</Button></Link>
          )
        }
      />

      <MarkSeen seenKey="freefree" />

      <FreefreeBrowser rows={rows} />

      {!user && <JoinCard kind="board" next="/freefree" />}
    </PageShell>
  )
}
