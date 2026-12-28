import { BackLink } from '@/components/layout/PageHeader'
import { accentClass } from '@/components/features'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { Button } from '@/components/ui/button'
import { PROPOSAL_CATEGORIES } from '@/lib/categories'
import { EVENT_NOTIFY_OPTIONS, eventNotifyMode, isEventNotifyMode } from '@/lib/event-notify-mode'
import { MOBILE_CARRIERS, normalizeMobileCarriers } from '@/lib/mobile-carriers'
import { saveGomiPrefs, updateProfile } from '../actions'
import { initialResidenceChoice, parseResidenceChoice } from '@/lib/residence-choice'
import ResidencyTownField from './_components/ResidencyTownField'
import { LOGIN_RETURN_COOKIE, safeReturnPath } from '@/lib/login-return'
import { FormStickySaveBar } from '@/components/StickySaveBar'
import { claimMemberships, leaveOrg, type OrgClaim } from '../../orgs/actions'
import OrgClaimPicker, { type OrgOption } from './_components/OrgClaimPicker'
import AvatarUpload from './_components/AvatarUpload'
import InterestsField from './_components/InterestsField'

export default async function EditProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string; error?: string; msg?: string }>
}) {
  const { welcome, error, msg } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/me/edit')

  // 本人の行は、会員同士には読ませない列（通知設定など）も要るのでサービスロールで読む（本人確認済み・id を固定）
  const { data: member } = await (createServiceClient() ?? supabase)
    .from('members')
    .select('*')
    .eq('id', user.id)
    .single()

  if (!member) redirect('/me')

  // 実名（非公開・受付用）。RLS で本人のみ読める
  const { data: privateInfo } = await supabase
    .from('member_private')
    .select('real_name')
    .eq('member_id', user.id)
    .maybeSingle()

  // 住んでいる町（2026-12-11 事業主決定A：居住区分の2択を、町名の選び欄に置き換えた）。RLS で本人のみ読める
  const { data: residence } = await supabase
    .from('member_residence')
    .select('town, gomi_notify')
    .eq('member_id', user.id)
    .maybeSingle()
  const residenceChoice = initialResidenceChoice(member.residency_type, residence?.town)
  // 町名がまだの人は、お知らせを受け取る状態で始める（呼びかけで「お知らせが届きます」と案内しているため）
  const residenceNotify = residence?.town ? residence.gomi_notify === true : true
  const hadTown = Boolean(residence?.town)
  const currentResidency = member.residency_type as 'citizen' | 'related_population'

  // 表示名の確認がまだの人（2026-11-28：仮登録・本登録の区別をやめ、確認の有無だけを見る）
  const needsConfirm = !member.profile_confirmed_at
  const currentEventMode = eventNotifyMode(member.contact_preferences)
  const currentCarriers = normalizeMobileCarriers(member.mobile_carriers)

  // 所属団体 picker 用データ
  const { data: orgs } = await supabase
    .from('organizations')
    .select('id, name, type')
    .eq('public_flag', true)
    .order('name')

  const { data: myMemberships } = await supabase
    .from('memberships')
    .select('org_id, role, status, organizations(name)')
    .eq('member_id', user.id)
    .is('left_at', null)

  const alreadyJoinedIds = (myMemberships ?? []).map((m) => m.org_id)

  // 印西市３次元MAP（メタバース印西）からログインしに来た初回登録者は、保存後にそちらへ戻す（Cookie は /api/metaverse-auth が置く）
  const fromMetaverse = (await cookies()).get('mv_return') !== undefined
  const userId = user.id

  async function handleSubmit(formData: FormData) {
    'use server'

    // 1. プロフィール更新
    // 興味分野は任意（2026-11-06）。0件のままでも保存する
    const interests = formData.getAll('interests').map(String)

    // 保存の失敗は汎用エラー画面にせず、失敗した箇所と原因を画面に出してログにも残す
    // （本番では例外の文面が隠れ、本登録できない苦情の原因を追えなかったため）
    const backWithError = (step: 'profile' | 'org', e: unknown): never => {
      if ((e as { digest?: string } | null)?.digest?.startsWith('NEXT_REDIRECT')) throw e
      const message = e instanceof Error ? e.message : String(e)
      console.error(`[me/edit] 保存失敗 step=${step} user=${userId} message=${message}`)
      redirect(`/me/edit?${new URLSearchParams({ error: step, msg: message.slice(0, 120) }).toString()}`)
    }

    // 住んでいる町：町名なら市民、「市外」なら関係人口。届かなかった・知らない値のときは今の記録を変えない
    const choice = parseResidenceChoice(formData.get('residence_choice'))

    try {
      await updateProfile({
        display_name: String(formData.get('display_name') ?? ''),
        real_name: (formData.get('real_name') as string | null) ?? null,
        residency_type: choice?.residency_type ?? currentResidency,
        relation_type: (formData.get('relation_type') as string | null) || null,
        interests,
        self_introduction: (formData.get('self_introduction') as string | null) || null,
        skills_text: (formData.get('skills_text') as string | null) || null,
        contact_permission: formData.get('contact_permission') === 'on',
        ranking_opt_in: formData.get('ranking_opt_in') === 'on',
        proposal_email: formData.get('proposal_email') === 'on',
        // 選択が届かなかったときは、いまの設定のまま（受け取らない人を勝手に戻さない）
        event_notify_mode: isEventNotifyMode(formData.get('event_notify_mode'))
          ? (formData.get('event_notify_mode') as 'instant' | 'digest' | 'off')
          : currentEventMode,
        notify_freefree: formData.get('notify_freefree') === 'on',
        mobile_carriers: formData.getAll('mobile_carriers').map(String),
      })
    } catch (e) {
      backWithError('profile', e)
    }

    // 1b. 町名（マイページの「住んでいる町のお知らせ」と同じ member_residence）。市外に変えた人は町名を消し、お知らせも止める
    if (choice) {
      const saved = choice.town
        ? await saveGomiPrefs({ town: choice.town, notify: formData.get('gomi_notify') === 'on' })
        : hadTown
          ? await saveGomiPrefs({ town: '', notify: false })
          : null
      if (saved && !saved.ok) backWithError('profile', new Error(saved.message))
    }

    // 2. 所属団体申告（あれば）
    const raw = String(formData.get('org_claims') ?? '[]')
    let parsed: OrgClaim[] = []
    try {
      const arr = JSON.parse(raw) as unknown
      if (Array.isArray(arr)) {
        parsed = arr
          .filter((x): x is { org_id: unknown; as_representative: unknown } => typeof x === 'object' && x !== null)
          .map((x) => ({
            org_id: String((x as { org_id: unknown }).org_id),
            as_representative: Boolean((x as { as_representative: unknown }).as_representative),
          }))
      }
    } catch {
      parsed = []
    }

    let claimsResult: { inserted: number; skipped?: number } | null = null
    if (parsed.length > 0) {
      try {
        claimsResult = await claimMemberships(parsed)
      } catch (e) {
        backWithError('org', e)
      }
    }

    // 3. リダイレクト（クエリで結果を区別）。３次元MAPから来た人は署名トークン付きでそちらへ戻す（2026-09-06）
    if ((await cookies()).get('mv_return') !== undefined) redirect('/api/metaverse-auth')
    // 初めて登録した人は、登録の前に見ていたページへ戻す（2026-12-28）。
    // 団体の申告をした人は、その結果を見せるため今までどおりマイページへ
    if (needsConfirm) {
      const jar = await cookies()
      const back = safeReturnPath(jar.get(LOGIN_RETURN_COOKIE)?.value)
      jar.delete(LOGIN_RETURN_COOKIE)
      if (back && back !== '/' && !back.startsWith('/me/edit') && !claimsResult?.inserted) redirect(back)
    }
    const params = new URLSearchParams({ updated: '1' })
    if (claimsResult && claimsResult.inserted > 0) {
      params.set('claims', String(claimsResult.inserted))
    }
    redirect(`/me?${params.toString()}`)
  }

  return (
    <div className={`min-h-screen bg-slate-50 px-4 py-6 md:p-12 dark:bg-slate-950 ${accentClass('account')}`}>
      <form action={handleSubmit} className="max-w-3xl mx-auto space-y-6">
        <BackLink href="/me">マイページ</BackLink>
        <header>
          <h1 className="text-2xl md:text-3xl font-serif font-bold text-slate-900 dark:text-slate-100">
            {needsConfirm ? 'プロフィールの確認' : 'プロフィール編集'}
          </h1>
          <p className="text-sm text-slate-500 mt-2">
            {needsConfirm
              ? 'この表示名で、提案・コメント・掲示板などに名前が出ます。LINE の名前がそのまま入っているので、本名を出したくないときはここで直してください。確認して「この内容で保存する」を押すと完了です。興味分野は選ばなくても進めます。'
              : '表示名・興味分野など、会員としての基本情報を設定するページです'}
          </p>
        </header>

        {(error === 'profile' || error === 'org') && (
          <div role="alert" className="rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 p-4 space-y-1">
            <p className="text-sm font-semibold text-red-900 dark:text-red-100">
              {error === 'profile'
                ? '保存できませんでした（プロフィールの保存で失敗しました）'
                : 'プロフィールは保存されました。所属団体の申告だけ失敗しました'}
            </p>
            {msg && <p className="text-xs text-red-800 dark:text-red-200 break-words">原因: {msg}</p>}
            <p className="text-xs text-red-800 dark:text-red-200">
              この画面を撮影して、運営にお知らせください。
            </p>
          </div>
        )}

        {welcome === '1' && (
          <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 p-4 space-y-1.5">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
              ようこそ！まず「表示名」をご確認ください
            </p>
            <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              現在、LINEに登録されているお名前がそのまま表示名になっています。
              表示名はCiDAO内で<strong>他の参加者に公開されます</strong>ので、
              実名を出したくない場合は、公開してもよいニックネームに変更して保存してください（あとからいつでも変更できます）。
            </p>
            {fromMetaverse && (
              <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                🛸 保存すると <strong>印西市３次元MAP</strong> に戻ります。ランキングにはこの表示名が載ります。
              </p>
            )}
          </div>
        )}

        <div className="space-y-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <Field label="プロフィール画像（任意）">
            <AvatarUpload
              userId={user.id}
              initialUrl={member.avatar_url ?? null}
              initialPosition={member.avatar_position ?? null}
              initialZoom={member.avatar_zoom ?? null}
              displayName={member.display_name}
            />
          </Field>

          <Field label="表示名" required>
            <input
              name="display_name"
              required
              maxLength={40}
              defaultValue={member.display_name}
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
            <p className="text-xs text-slate-500 mt-1">サイト上で公開される名前です。ニックネーム可。</p>
          </Field>

          <Field label="実名（非公開・受付用）">
            <input
              name="real_name"
              maxLength={50}
              defaultValue={privateInfo?.real_name ?? ''}
              placeholder="例: 印西 太郎"
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
            <p className="text-xs text-slate-500 mt-1">
              サイト上には公開されません。イベント等の受付で、団体の受付担当者が本人確認に使います（実名でも検索できるようになります）。
            </p>
          </Field>

          <Field label="住んでいる町" required>
            <ResidencyTownField initialChoice={residenceChoice} initialNotify={residenceNotify} />
          </Field>

          <Field label="関係人口の場合の詳細（任意）">
            <input
              name="relation_type"
              defaultValue={member.relation_type ?? ''}
              placeholder="例: 印西市内の企業に勤務 / 印西市出身で隣接市在住"
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </Field>

          <Field label="興味分野（複数選択可・任意）">
            <InterestsField
              categories={PROPOSAL_CATEGORIES.map((c) => ({ key: c.key, label: c.label }))}
              defaultSelected={member.interests ?? []}
            />
            <p className="text-xs text-slate-500 mt-1.5">
              選んでおくと、あなたに合う団体や活動を見つけやすくなります。選ばなくても進めます。あとからいつでも選べます。
            </p>
          </Field>

          <Field label="自己紹介（400字以内）">
            <textarea
              name="self_introduction"
              rows={4}
              maxLength={400}
              defaultValue={member.self_introduction ?? ''}
              placeholder="例: 印西市木下在住。環境問題に関心があり、子どもと一緒に里山保全に関わりたいと考えています。動画編集スキルがあり、団体の活動記録づくりにも貢献できます。"
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
            <p className="text-xs text-slate-500 mt-1.5">
              💡 詳しく書くほど、AI があなたの関心に合う団体を見つけやすくなります。活動歴・関心の背景・期待する活動形態（定例会型／プロジェクト型など）・活かせるスキルを書くと効果的です。
            </p>
          </Field>

          <Field label="スキル・できそうなこと">
            <textarea
              name="skills_text"
              rows={2}
              defaultValue={member.skills_text ?? ''}
              placeholder="例: 動画編集 / イベント運営 / 翻訳"
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </Field>

          <Field label="同意・設定">
            <div className="space-y-2 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" name="contact_permission" defaultChecked={member.contact_permission} className="mt-1" />
                <span>
                  CBI からの連絡を許可
                  <span className="block text-xs text-slate-500">運営から個別にお声がけしてよい、という意思表示です（人材バンクでの紹介・活動のお誘いなど）。ベル🔔やお知らせの受け取りには影響しません</span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" name="ranking_opt_in" defaultChecked={member.ranking_opt_in ?? false} className="mt-1" />
                <span>
                  ランキングに参加する
                  <span className="block text-xs text-slate-500">表示名と貢献度ポイントが /ranking に公開されます。活動の励みにどうぞ</span>
                </span>
              </label>
            </div>
          </Field>

          <Field label="通知の受け取り">
            <div className="space-y-2 text-sm">
              <p className="text-xs leading-relaxed text-slate-500">
                チェックを外すと、その種類のお知らせが届かなくなります（メール通知だけは、外してもベル🔔には届きます）。
                アプリを開かなくても気づけるスマホへのプッシュ通知は、
                <Link href="/me" className="text-blue-600 hover:underline">マイページ</Link>
                で設定できます。
              </p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  name="proposal_email"
                  defaultChecked={((member.contact_preferences ?? {}) as Record<string, unknown>).proposal_email !== false}
                  className="mt-1"
                />
                <span>
                  提案・投票のメール通知を受け取る
                  <span className="block text-xs text-slate-500">投票開始・締切前・結果確定をメールでお知らせします。メールアドレスを登録した旧アカウントのみが対象で、LINEログインの方には届きません（新しい提案はベル🔔に届きます）</span>
                </span>
              </label>
              <fieldset className="space-y-1.5">
                <legend className="font-medium">新しいイベントのお知らせ</legend>
                <p className="text-xs leading-relaxed text-slate-500">
                  新しく載ったイベントの知らせ方を選べます。プッシュ通知を許可していれば、スマホにも届きます。
                </p>
                {EVENT_NOTIFY_OPTIONS.map((o) => (
                  <label key={o.value} className="flex items-start gap-2">
                    <input
                      type="radio"
                      name="event_notify_mode"
                      value={o.value}
                      defaultChecked={currentEventMode === o.value}
                      className="mt-1"
                    />
                    <span>
                      {o.label}
                      <span className="block text-xs text-slate-500">{o.hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  name="notify_freefree"
                  defaultChecked={((member.contact_preferences ?? {}) as Record<string, unknown>).notify_freefree !== false}
                  className="mt-1"
                />
                <span>
                  掲示板の通知を受け取る
                  <span className="block text-xs text-slate-500">地域応援掲示板に新しい掲載があったときにベル🔔でお知らせします。外すと、新しい掲載に気づく手段がなくなります</span>
                </span>
              </label>
            </div>
          </Field>

          <Field label="使っている携帯会社（複数選択可・任意）">
            <div className="space-y-2 text-sm">
              <p className="text-xs leading-relaxed text-slate-500">
                選んだ会社で通信障害が起きたときに、スマホへプッシュ通知を送ります（
                <Link href="/me" className="text-blue-600 hover:underline">マイページ</Link>
                でプッシュ通知を許可している場合）。選ばなければ送りません。選んだ会社は、ほかの人には表示されません。
              </p>
              {MOBILE_CARRIERS.map((c) => (
                <label key={c.key} className="flex items-start gap-2">
                  <input type="checkbox" name="mobile_carriers" value={c.key} defaultChecked={currentCarriers.includes(c.key)} className="mt-1" />
                  <span>{c.label}</span>
                </label>
              ))}
              <p className="text-xs text-slate-500">
                障害の検出は、各社の公式のお知らせをもとにした試作の仕組みです。遅れや取りこぼしがあります。
              </p>
            </div>
          </Field>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold">所属団体（任意）</h2>
            <p className="text-xs text-slate-500 mt-1">
              既に印西市内の団体に所属している場合はここから申告できます。申告はその場で反映されます（運営の承認を待つ必要はありません）。すでに別の代表者がいる団体に、代表者として申告した場合だけ、運営の確認をお待ちください。
            </p>
          </div>

          {alreadyJoinedIds.length > 0 && (
            <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded p-3 space-y-1.5">
              <p className="text-xs text-slate-500">既に申告 / 所属済の団体</p>
              <ul className="space-y-1 text-sm">
                {(myMemberships ?? []).map((m) => (
                  <li key={m.org_id} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      {(m.organizations as unknown as { name?: string } | null)?.name ?? '(団体名取得不可)'}
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                        {m.role === 'representative' ? '代表者' : m.role === 'officer' ? '役員' : '会員'}
                        {' / '}
                        {m.status === 'confirmed' ? '承認済' : '申請中'}
                      </span>
                      <button
                        type="submit"
                        formNoValidate
                        formAction={async () => {
                          'use server'
                          await leaveOrg(m.org_id)
                        }}
                        className="text-[10px] px-1.5 py-0.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950"
                      >
                        脱退
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <OrgClaimPicker
            orgs={(orgs ?? []) as OrgOption[]}
            alreadyJoinedIds={alreadyJoinedIds}
            initial={[]}
          />
        </div>

        {/* 保存のボタンは、画面の下にいつも見えている帯に置く（マイページの通知の欄と同じ操作：2026-12-12 事業主決定A） */}
        <FormStickySaveBar
          label={needsConfirm ? 'この内容で保存する' : '保存する'}
          cancel={
            <Link href="/me">
              <Button type="button" variant="outline">キャンセル</Button>
            </Link>
          }
        />
      </form>
    </div>
  )
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
        {label}{required && <span className="text-red-500 ml-1">*</span>}
      </label>
      {children}
    </div>
  )
}
