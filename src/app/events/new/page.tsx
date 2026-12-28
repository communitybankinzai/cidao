import { BackLink, FormTitle } from '@/components/layout/PageHeader'
import { PostingRules } from '@/components/PostingRules'
import { accentClass } from '@/components/features'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { PROPOSAL_CATEGORIES } from '@/lib/categories'
import { createEvent, createEventBulk } from '../actions'
import { ImageScanField } from './_components/ImageScanField'
import { OrganizerPicker } from './_components/OrganizerPicker'
import { SubmitButton } from './_components/SubmitButton'
import { ChildPlaceField } from '../_components/ChildPlaceField'
import { SeniorPlaceField } from '../_components/SeniorPlaceField'
import { CafePlaceField } from '../_components/CafePlaceField'
import { KosodateField } from '../_components/KosodateField'
import { EndTimeField } from '../_components/EndTimeField'

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ date?: string; error?: string }> }) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/events/new')

  // ?date=YYYY-MM-DD が来ていればその日 10:00〜11:00（JST）を初期値にする
  const initialStart = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? `${sp.date}T10:00` : ''
  const initialEnd = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? `${sp.date}T11:00` : ''

  // 所属団体（officer 以上の team）
  const { data: memberRows } = await supabase
    .from('memberships')
    .select('org_id, organizations(id, name)')
    .eq('member_id', user.id)
    .in('role', ['representative', 'officer'])
    .eq('status', 'confirmed')

  const memberOrgs = (memberRows ?? [])
    .map((r) => {
      const o = Array.isArray(r.organizations) ? r.organizations[0] : r.organizations
      return o ? { id: o.id, name: o.name } : null
    })
    .filter((x): x is { id: string; name: string } => x !== null)

  // 全登録団体（最大500、名前順）。代理登録で「ある団体のイベント」として記録できるよう一覧化。
  const { data: allOrgRows } = await supabase
    .from('organizations')
    .select('id, name')
    .order('name', { ascending: true })
    .limit(500)
  const allOrgs = (allOrgRows ?? []) as { id: string; name: string }[]

  async function handleCreate(formData: FormData) {
    'use server'
    const organizer_choice = String(formData.get('organizer_choice') ?? '__member__')
    const organizer_name_text = organizer_choice === '__external__'
      ? String(formData.get('organizer_name_text') ?? '').trim() || undefined
      : undefined
    const baseInput = {
      title: String(formData.get('title') ?? ''),
      description: String(formData.get('description') ?? ''),
      category: String(formData.get('category') ?? 'other'),
      start_at: String(formData.get('start_at') ?? ''),
      end_at: String(formData.get('end_at') ?? ''),
      end_time_unknown: formData.get('end_time_unknown') === 'on',
      location: (formData.get('location') as string | null) || undefined,
      online_flag: formData.get('online_flag') === 'on',
      capacity: formData.get('capacity') ? Number(formData.get('capacity')) : undefined,
      fee: formData.get('fee') ? Number(formData.get('fee')) : undefined,
      organizer_choice,
      organizer_name_text,
      flyer_image_url: (formData.get('flyer_image_url') as string | null) || undefined,
      website_url: (formData.get('website_url') as string | null) || undefined,
      form_url: (formData.get('form_url') as string | null) || undefined,
      child_place: String(formData.get('child_place') ?? ''),
      senior_place: String(formData.get('senior_place') ?? ''),
      cafe_place: String(formData.get('cafe_place') ?? ''),
      kosodate: String(formData.get('kosodate') ?? ''),
    }
    try {
      // チラシから複数日程を検出してチェックした場合は一括登録
      const occurrencesRaw = String(formData.get('occurrences_json') ?? '')
      const occurrences = occurrencesRaw ? JSON.parse(occurrencesRaw) : []
      if (Array.isArray(occurrences) && occurrences.length > 1) {
        await createEventBulk(baseInput, occurrences)
      } else {
        await createEvent(baseInput)
      }
    } catch (e) {
      // redirect() は内部的に例外を投げるので、それは素通りさせる
      if (e && typeof e === 'object' && 'digest' in e && typeof e.digest === 'string' && e.digest.startsWith('NEXT_REDIRECT')) {
        throw e
      }
      const message = e instanceof Error ? e.message : '登録に失敗しました'
      redirect(`/events/new?error=${encodeURIComponent(message)}`)
    }
  }

  return (
    <div className={`min-h-screen bg-slate-50 px-4 py-6 md:p-12 dark:bg-slate-950 ${accentClass('events')}`}>
      <form action={handleCreate} className="max-w-2xl mx-auto space-y-4">
        <BackLink href="/events">イベント一覧</BackLink>
        <FormTitle feature="events">新しいイベント</FormTitle>
        <PostingRules variant="full" />

        {sp.error && (
          <p className="text-sm text-rose-700 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded p-3">
            登録に失敗しました：{sp.error}
          </p>
        )}

        <p className="text-xs text-slate-600 dark:text-slate-400 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 rounded p-3">
          団体の方へ：Instagram の告知を毎回自動で載せたいときは、
          <Link href="/help/auto-listing" className="mx-1 text-blue-600 hover:underline">催しをカレンダーに載せるには</Link>
          をご覧ください（プロアカウントが必要です）。
        </p>

        <ImageScanField />

        <div className="space-y-3 bg-white dark:bg-slate-900 border rounded-lg p-6">
          <L label="タイトル" req>
            <input name="title" required maxLength={80} className={inp} />
          </L>
          <L label="説明" req>
            <textarea name="description" required rows={4} className={inp} />
          </L>
          <L label="カテゴリ" req>
            <select name="category" required className={inp}>
              {PROPOSAL_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </L>
          <ChildPlaceField />
          <KosodateField />
          <SeniorPlaceField />
          <CafePlaceField />
          <OrganizerPicker memberOrgs={memberOrgs} allOrgs={allOrgs} />
          <div className="grid md:grid-cols-2 gap-3">
            <L label="開始" req><input type="datetime-local" name="start_at" required className={inp} defaultValue={initialStart} /></L>
            <EndTimeField className={inp} defaultValue={initialEnd} />
          </div>
          <L label="場所"><input name="location" placeholder="例: 印西市役所 会議室" className={inp} /></L>
          <div className="grid md:grid-cols-2 gap-3">
            <L label="サイトリンク（任意）"><input type="url" name="website_url" placeholder="https://..." className={inp} /></L>
            <L label="申込フォームリンク（任意）"><input type="url" name="form_url" placeholder="https://..." className={inp} /></L>
          </div>
          <div className="grid md:grid-cols-3 gap-3">
            <L label="オンライン">
              <label className="flex gap-2 items-center text-sm"><input type="checkbox" name="online_flag" /> オンライン開催</label>
            </L>
            <L label="定員（任意）"><input type="number" name="capacity" min="1" className={inp} /></L>
            <L label="参加費（円、任意）"><input type="number" name="fee" min="0" className={inp} /></L>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Link href="/events"><Button variant="outline" type="button">キャンセル</Button></Link>
          <SubmitButton />
        </div>
      </form>
    </div>
  )
}

const inp = "w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"

function L({ label, req, children }: { label: string; req?: boolean; children: React.ReactNode }) {
  return <div className="space-y-1"><label className="text-sm font-medium">{label}{req && <span className="text-red-500 ml-0.5">*</span>}</label>{children}</div>
}
