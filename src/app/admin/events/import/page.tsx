import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { BulkFlyerImport } from './_components/BulkFlyerImport'
import { KouhouPdfImport } from './_components/KouhouPdfImport'
import { InzaiBunkaSyncRuns, type SyncRunRow } from './_components/InzaiBunkaSyncRuns'
import { CosmosCandidates } from './_components/CosmosCandidates'
import { getInstagramSyncPauseState, getSiteAutoPublishState, listCosmosCandidates, setInstagramSyncPaused, setSiteAutoPublishStopped } from './actions'
import { SITE_AUTO_PUBLISH_SOURCES } from '@/lib/event-sync/auto-publish'
import { describePauseState } from '@/lib/instagram-events/pause'

export default async function AdminEventImportPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: isAdmin, error: rpcErr } = await supabase.rpc('is_admin')
  if (rpcErr || !isAdmin) redirect('/')

  // これまでこの画面から取り込んだ件数（COCoLa 経由分と区別して数える）
  const [{ count: flyerCount }, { count: kouhouCount }, { count: bunkaCount }, { data: bunkaRuns }] = await Promise.all([
    supabase.from('events').select('id', { count: 'exact', head: true }).eq('external_source', 'cbi-admin-import'),
    supabase.from('events').select('id', { count: 'exact', head: true }).eq('external_source', 'cbi-kouhou-import'),
    supabase.from('events').select('id', { count: 'exact', head: true }).eq('external_source', 'inzai-bunka-calendar'),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'inzai-bunka-calendar')
      .order('started_at', { ascending: false })
      .limit(14),
  ])
  // 広報いんざい読み取りの推定費用（api_usage・purpose=event_scan_pdf。2026-09-16 から記録）
  const monthStartJst = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }))
  monthStartJst.setDate(1)
  monthStartJst.setHours(0, 0, 0, 0)
  const [{ data: cosmosRuns }, cosmosCandidates, { data: scanUsage }, { data: cityRuns }, { data: igRuns }, { data: igUsage }, igPause, { data: igAccountRuns }, { data: bighopRuns }, { data: aiCollectRuns }, { data: inzainetRuns }, { data: libraryRuns }, { data: koureishaRuns }, { data: otayoriRuns }] = await Promise.all([
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'goguynet-cosmos')
      .order('started_at', { ascending: false })
      .limit(14),
    listCosmosCandidates(),
    supabase.from('api_usage').select('est_cost_jpy, created_at, model').eq('purpose', 'event_scan_pdf').limit(2000),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'inzai-city-calendar')
      .order('started_at', { ascending: false })
      .limit(14),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'instagram-hashtag')
      .order('started_at', { ascending: false })
      .limit(14),
    supabase.from('api_usage').select('est_cost_jpy, created_at, model').eq('purpose', 'event_scan_instagram').limit(5000),
    getInstagramSyncPauseState(),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'instagram-account')
      .order('started_at', { ascending: false })
      .limit(14),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'bighop')
      .order('started_at', { ascending: false })
      .limit(8),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'ai-collect-chatgpt')
      .order('started_at', { ascending: false })
      .limit(8),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'inzainet')
      .order('started_at', { ascending: false })
      .limit(8),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'inzai-library')
      .order('started_at', { ascending: false })
      .limit(8),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'inzai-koureisha')
      .order('started_at', { ascending: false })
      .limit(8),
    supabase
      .from('event_sync_runs')
      .select('id, started_at, finished_at, ok, dry_run, fetched, inserted, updated, unchanged, duplicates, skipped, errors, detail')
      .eq('source', 'inzai-kosodate-otayori')
      .order('started_at', { ascending: false })
      .limit(8),
  ])
  const scanRows = (scanUsage ?? []) as { est_cost_jpy: number | null; created_at: string; model: string }[]
  const scanCostTotal = scanRows.reduce((s, r) => s + (r.est_cost_jpy ?? 0), 0)
  const scanCostMonth = scanRows.filter((r) => new Date(r.created_at) >= monthStartJst).reduce((s, r) => s + (r.est_cost_jpy ?? 0), 0)
  const scanCallsMonth = scanRows.filter((r) => new Date(r.created_at) >= monthStartJst).length
  // Instagram #印西 の読み取り費用（api_usage・purpose=event_scan_instagram）。cron 側も同じ合計で月の上限（既定 500 円）を判定する
  const igRows = (igUsage ?? []) as { est_cost_jpy: number | null; created_at: string; model: string }[]
  const igCostMonth = igRows.filter((r) => new Date(r.created_at) >= monthStartJst).reduce((s, r) => s + (r.est_cost_jpy ?? 0), 0)
  const igCallsMonth = igRows.filter((r) => new Date(r.created_at) >= monthStartJst).length
  const igCostTotal = igRows.reduce((s, r) => s + (r.est_cost_jpy ?? 0), 0)
  const igBudgetJpy = Number(process.env.INSTAGRAM_EVENT_SCAN_BUDGET_JPY) > 0 ? Number(process.env.INSTAGRAM_EVENT_SCAN_BUDGET_JPY) : 500
  const siteAuto = await getSiteAutoPublishState()
  const fmtStop = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 md:p-12">
      <div className="max-w-6xl mx-auto space-y-10">
        <nav className="text-xs text-slate-500 flex gap-3">
          <Link href="/" className="hover:underline">← ホーム</Link>
          <Link href="/admin" className="hover:underline">管理</Link>
          <Link href="/admin/events" className="hover:underline">イベント参加者一覧</Link>
        </nav>

        <header className="space-y-1">
          <p className="text-xs tracking-[0.3em] text-slate-500 uppercase">Admin</p>
          <h1 className="text-3xl font-serif font-bold">イベント一括取り込み</h1>
          <p className="text-xs text-slate-500">
            広報いんざいのPDF、または集めたチラシ画像から、AIが日時・場所・主催者を読み取ります。
            どちらも読み取り結果をそのまま登録せず、一覧で確認・修正してから登録します。
            同じ号・同じ画像を再度読み込んでも二重登録にはなりません。
          </p>
        </header>

        <section className="space-y-3">
          <div className="space-y-1">
            <h2 className="text-xl font-serif font-bold">印西市文化ホール（毎朝 自動）</h2>
            <p className="text-xs text-slate-500">
              文化ホール公式サイトの公演一覧・詳細・月別カレンダーを毎朝 06:20 に読み、今日以降の公演を自動で登録・更新します（AI は使いません）。
              チラシから手で登録済みのもの（同じ日・文化ホール・似た題名）は二重に載せず、そのまま残します。
              登録済み: {bunkaCount ?? 0} 件
            </p>
          </div>
          <InzaiBunkaSyncRuns runs={(bunkaRuns ?? []) as SyncRunRow[]} />
        </section>

        <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-8">
          <div className="space-y-1">
            <h2 className="text-xl font-serif font-bold">候補の自動取り込み（毎朝）</h2>
            <p className="text-xs text-slate-500">
              コスモスパレットの催しは公式サイトにほとんど載らないため、地域メディア「号外NET 印西版」「ちいき新聞」の記事を毎朝 06:25 に読み、
              市公式サイトの「イベント・お知らせ」カレンダーを 06:30 に読み、Instagram の #印西 の投稿を 06:35 に読んで、題名・日時・会場・入場料・出典URLだけを候補（下書き）にします。
              記事の本文や写真は転記しません。下の候補を確認して「公開」か「見送り」を押してください。見送ったものは翌日以降も再登場しません。
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">サイトの取り込みの自動公開</p>
            <p className="text-xs text-slate-500">
              下の7つのサイトから取り込んだ催しは、欠けが無ければそのまま公開します。題名や会場が読めない・終わった・半年より先の催しは下書きに止め、「確認待ちの候補」に出します。
              おかしな取り込みが続くときは「自動公開を止める」を押すと、その取り込み元は再開するまで下書きで入ります（すでに公開したものは「見送り」で外せます）。
            </p>
            <ul className="flex flex-wrap gap-2 text-xs">
              {SITE_AUTO_PUBLISH_SOURCES.map(({ source, label }) => {
                const stop = siteAuto.stopped[source]
                return (
                  <li key={source} className="flex items-center gap-2 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1">
                    <span className={stop ? 'font-semibold text-amber-700 dark:text-amber-300' : 'font-semibold text-emerald-700 dark:text-emerald-300'}>
                      {stop ? '⏸ ' : '▶ '}{label}：{stop ? `下書きで入れる（${stop.changed_at ? fmtStop.format(new Date(stop.changed_at)) : ''} に停止）` : '自動で公開'}
                    </span>
                    <form action={setSiteAutoPublishStopped.bind(null, source, !stop)}>
                      <button type="submit" className="rounded border border-slate-300 px-2 py-0.5 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800">
                        {stop ? '再開する' : '自動公開を止める'}
                      </button>
                    </form>
                  </li>
                )
              })}
            </ul>
          </div>
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">号外NET・ちいき新聞（コスモスパレット）</p>
          <InzaiBunkaSyncRuns runs={(cosmosRuns ?? []) as SyncRunRow[]} subject="地域メディアの記事" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">市公式サイト（イベント・お知らせ）</p>
          <InzaiBunkaSyncRuns runs={(cityRuns ?? []) as SyncRunRow[]} subject="市サイト" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">BIG HOP（毎週月曜 06:45・キッチンカーとお知らせは除く）</p>
          <InzaiBunkaSyncRuns runs={(bighopRuns ?? []) as SyncRunRow[]} subject="BIG HOP" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">いんざいネット.com（毎朝 06:50・印西市内の記事だけ。市外と日付の読めない記事は除く）</p>
          <InzaiBunkaSyncRuns runs={(inzainetRuns ?? []) as SyncRunRow[]} subject="いんざいネット.com" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">印西市立図書館（毎朝 06:15・おはなし会の日程と、日時の書いてある催しの記事）</p>
          <InzaiBunkaSyncRuns runs={(libraryRuns ?? []) as SyncRunRow[]} subject="図書館のサイト" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">高齢者就労支援センター（毎朝 06:55・受付中の講習。締切後と初回を過ぎたものは除く）</p>
          <InzaiBunkaSyncRuns runs={(koureishaRuns ?? []) as SyncRunRow[]} subject="実施スケジュール" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">子育て拠点のおたより（毎朝 06:05・PDF を AI で読み取り。講座・行事だけ。最初の1巡は下書き）</p>
          <InzaiBunkaSyncRuns runs={(otayoriRuns ?? []) as SyncRunRow[]} subject="おたよりの PDF" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">AI収集（ChatGPT から受け口 /api/events/candidates へ送られた候補）</p>
          <p className="text-xs text-slate-500">
            ウェブ上の告知を外部の AI が集めて送ったものです。必ず確認待ちで入り、公開するまで会員には見えず、通知も出ません。公開中の催しの変更・中止の知らせは ⚠ で出ます（自動では書き換えません）。
          </p>
          <InzaiBunkaSyncRuns runs={(aiCollectRuns ?? []) as SyncRunRow[]} subject="送られた候補" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">Instagram #印西（毎朝 06:35・画像を AI で読み取り）</p>
          <p className="text-xs text-slate-500">
            直近24時間の #印西 の公開投稿のうち、本文に日付と催しの語がある画像つき投稿だけを AI（{igRows[0]?.model ?? 'claude-sonnet-5'}）で読み取ります。
            読み取り費用: 今月 {Math.round(igCostMonth)} 円（{igCallsMonth} 枚）・累計 {Math.round(igCostTotal)} 円。
            今月 {igBudgetJpy} 円に達すると自動で止まり、翌月1日に再開します。画像は転載せず、投稿リンクを出典に付けます。
            {igCostMonth >= igBudgetJpy && <span className="ml-1 font-semibold text-amber-700 dark:text-amber-300">⚠ 今月の上限に達したため読み取りを止めています</span>}
          </p>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className={igPause.paused ? 'rounded bg-amber-100 px-2 py-1 font-semibold text-amber-800 dark:bg-amber-900/50 dark:text-amber-200' : 'rounded bg-emerald-100 px-2 py-1 font-semibold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'}>
              {igPause.paused ? '⏸ ' : '▶ '}{describePauseState(igPause)}
            </span>
            <form action={setInstagramSyncPaused.bind(null, !igPause.paused)}>
              <button type="submit" className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
                {igPause.paused ? '再開する' : '一時停止する'}
              </button>
            </form>
            <span className="text-slate-500">毎朝の実行後に結果報告メール（一覧・経費・一時停止ボタン）が届きます</span>
          </div>
          <InzaiBunkaSyncRuns runs={(igRuns ?? []) as SyncRunRow[]} subject="Instagram の投稿" unit="件" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 pt-2">Instagram モニタ対象アカウント（毎朝 06:32・団体・企業・行政）</p>
          <p className="text-xs text-slate-500">
            <Link href="/admin/sns-monitor" className="underline">SNS モニタ対象</Link>に載ったアカウントの直近の投稿を読み、同じ流れで候補にします。団体は団体編集の SNS 欄に Instagram の URL を入れると自動で対象になります。
          </p>
          <InzaiBunkaSyncRuns runs={(igAccountRuns ?? []) as SyncRunRow[]} subject="アカウントの投稿" unit="件" />
          <h3 className="text-sm font-semibold pt-2">確認待ちの候補 {cosmosCandidates.length} 件</h3>
          <CosmosCandidates candidates={cosmosCandidates} />
        </section>

        <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-8">
          <div className="space-y-1">
            <h2 className="text-xl font-serif font-bold">広報いんざいから取り込む</h2>
            <p className="text-xs text-slate-500">
              取り込み実績: {kouhouCount ?? 0} 件 ／ AI 読み取りの推定費用: 今月 {Math.round(scanCostMonth)} 円（{scanCallsMonth} 回）・累計 {Math.round(scanCostTotal)} 円
              <span className="ml-1 text-slate-400">（2026-09-16 から記録。1号は30ページを7ページずつ4〜5回に分けて読み、1回ごとに費用を残します）</span>
            </p>
          </div>
          <KouhouPdfImport />
        </section>

        <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-8">
          <div className="space-y-1">
            <h2 className="text-xl font-serif font-bold">チラシ画像から取り込む</h2>
            <p className="text-xs text-slate-500">取り込み実績: {flyerCount ?? 0} 件</p>
          </div>
          <BulkFlyerImport />
        </section>
      </div>
    </div>
  )
}
