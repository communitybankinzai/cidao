import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { PageShell } from '@/components/layout/PageShell'
import { PageHeader } from '@/components/layout/PageHeader'
import { createClient } from '@/lib/supabase/server'
import { NewPollForm } from './_components/NewPollForm'

export const metadata: Metadata = { title: '日程調整を作る | CiDAO' }

export default async function NewChouseiPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/chousei/new')

  return (
    <PageShell feature="help" width="narrow">
      <PageHeader
        feature="help"
        compact
        back={{ href: '/chousei', label: '日程調整' }}
        title="日程調整を作る"
        summary="題と候補の日時を入れてください。できたページのリンクを送ると、ログインなしで答えてもらえます。"
      />
      <NewPollForm />
    </PageShell>
  )
}
