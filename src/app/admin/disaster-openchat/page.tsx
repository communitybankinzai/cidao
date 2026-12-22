import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient as createSupabaseAdmin, type SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { SNS_ROAD_SCAN_TABLE, SNS_ROAD_TABLE, UNLOCATED_BASIS } from '@/lib/disaster-sns-road-ai'
import { PasteForm, ReviewList, type ReviewItem } from './_components/OpenchatPaste'

// 管理画面「ネットで見かけた道路の情報を貼る」（2026-12-22 事業主「オプチャの書き込みを管理画面に貼る欄を作って」
// →同日「LINE オープンチャットという限定はせず、ネットでみかけた情報であれば何でもよい」）。
// LINE オープンチャット（地域の交通情報）の書き込みを貼る → AI が場所と中身を読む → 運営が確かめて「公開」→ 防災MAPの
// 「📡 SNSの通行情報」と「🧊 凍結道路」に出る。読み取った点は公開を押すまで伏せたまま。

export const dynamic = 'force-dynamic'
// AI の読み取りは1件数秒＋地名検索の待ち1.1秒。15件まで一度に読むので長めに取る
export const maxDuration = 300

const fmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const KIND_LABEL: Record<string, string> = { passed: '通れた', blocked: '通れない', cleared: '通行止め解除', caution: '注意（通れるが支障あり）' }
const CAUSE_LABEL: Record<string, string> = { ice: '🧊 凍結・積雪', flood: '冠水', construction: '工事', accident: '事故', fallen_tree: '倒木', damage: '道路の傷み', congestion: '渋滞', other: 'その他' }

export default async function AdminDisasterOpenchatPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/admin/disaster-openchat')
  const { data: isAdmin } = await supabase.rpc('is_admin')
  if (!isAdmin) redirect('/')

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const admin = url && key ? createSupabaseAdmin(url, key, { auth: { persistSession: false } }) : null
  const { items, notRoad, loadError } = await loadReview(admin)
  const waiting = items.filter((i) => i.state !== 'public').length

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 md:p-12">
      <div className="max-w-4xl mx-auto space-y-8">
        <nav className="text-xs text-slate-500 flex gap-3">
          <Link href="/" className="hover:underline">← ホーム</Link>
          <Link href="/admin" className="hover:underline">管理</Link>
          <Link href="/admin/sns" className="hover:underline">SNS</Link>
        </nav>
        <header className="space-y-2">
          <h1 className="text-3xl font-serif font-bold">ネットで見かけた道路の情報を貼る</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            X・Facebook・Instagram・LINE オープンチャット・ニュースなど、ネットで見かけた道路の書き込みや記事をコピーして貼ると、AI が場所と中身（凍結・通行止め・事故など）を読み取ります。
            読み取った点は<strong>伏せたまま</strong>下の一覧に並びます。確かめて「公開」を押したものだけが、防災MAPの「📡 SNSの通行情報」と「🧊 凍結道路」に出ます（投稿から24時間）。
          </p>
          <p className="text-xs text-slate-500">書いた人の名前は保存しません。貼る前の確認画面で名前が残っていたら消してください。地図の吹き出しには「どこで見たか」と、入れたときは元の投稿へのリンクが出ます。AI の読み取りは1件あたり約1円です。</p>
        </header>

        <PasteForm />

        <section className="space-y-3">
          <h2 className="text-lg font-semibold">読み取った書き込み（直近3日・確認待ち {waiting} 件）</h2>
          {loadError && <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{loadError}</p>}
          <ReviewList items={items} />
        </section>

        {notRoad.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-base font-semibold">道路の情報ではないと読んだ書き込み（{notRoad.length} 件・地図には出しません）</h2>
            <ul className="space-y-2">
              {notRoad.map((n) => (
                <li key={n.id} className="rounded-md border border-slate-200 bg-white p-3 text-sm dark:border-slate-800 dark:bg-slate-900">
                  <p className="text-xs text-slate-500">{n.postedAt}</p>
                  <p className="whitespace-pre-wrap">{n.text}</p>
                  <p className="mt-1 text-xs text-slate-500">AI の判断：{n.detail}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

// 管理画面に貼った情報の platform（actions.ts の PASTE_PLATFORMS と同じ）
const PASTE_PLATFORMS = ['line_openchat', 'web']

// 直近3日の、管理画面に貼った情報の読み取り結果（画面を作る関数の外で読む：Date.now を描画中に呼ばないため）
async function loadReview(admin: SupabaseClient | null) {
  let items: ReviewItem[] = []
  let notRoad: Array<{ id: string; postedAt: string; text: string; detail: string }> = []
  let loadError = admin ? '' : 'サーバー接続が未設定です'
  if (admin) {
    const since = new Date(Date.now() - 3 * 86400000).toISOString()
    const [{ data: reports, error }, { data: candidates }] = await Promise.all([
      admin.from(SNS_ROAD_TABLE)
        .select('id, candidate_id, kind, cause, location_name, location_basis, latitude, longitude, confidence, summary, hidden, posted_at, source_label, permalink')
        .in('platform', PASTE_PLATFORMS).gte('posted_at', since).order('posted_at', { ascending: false }).limit(100),
      admin.from('disaster_sns_candidates').select('id, body_text, posted_at').in('platform', PASTE_PLATFORMS).gte('posted_at', since).order('posted_at', { ascending: false }).limit(200),
    ])
    if (error) loadError = error.message
    const bodyById = new Map((candidates ?? []).map((c) => [String(c.id), String(c.body_text ?? '')]))
    items = (reports ?? []).map((r) => {
      const unlocated = String(r.location_basis ?? '').startsWith(UNLOCATED_BASIS)
      return {
        id: String(r.id), postedAt: fmt.format(new Date(String(r.posted_at))), text: bodyById.get(String(r.candidate_id)) ?? '',
        source: String(r.source_label ?? '') || 'LINEオープンチャット', sourceUrl: /^https:\/\//.test(String(r.permalink ?? '')) ? String(r.permalink) : '',
        kind: KIND_LABEL[String(r.kind)] ?? String(r.kind), cause: CAUSE_LABEL[String(r.cause)] ?? '',
        place: String(r.location_name ?? ''), basis: String(r.location_basis ?? ''), summary: String(r.summary ?? ''),
        lat: Number(r.latitude), lng: Number(r.longitude), unlocated,
        state: unlocated ? 'unlocated' : r.hidden ? 'waiting' : r.confidence === 'high' ? 'public' : 'lowConfidence',
      } satisfies ReviewItem
    })
    // 読んだが通行情報ではなかった書き込み（点は作らない）。何が落ちたか運営が分かるように出す
    const withReport = new Set((reports ?? []).map((r) => String(r.candidate_id)))
    const rest = (candidates ?? []).filter((c) => !withReport.has(String(c.id)))
    if (rest.length) {
      const { data: scans } = await admin.from(SNS_ROAD_SCAN_TABLE).select('candidate_id, result, detail').in('candidate_id', rest.map((c) => String(c.id)))
      const scanById = new Map((scans ?? []).map((s) => [String(s.candidate_id), s]))
      notRoad = rest.map((c) => ({ id: String(c.id), postedAt: fmt.format(new Date(String(c.posted_at))), text: String(c.body_text ?? ''), detail: scanById.get(String(c.id)) ? String(scanById.get(String(c.id))?.detail ?? '') : 'まだ読んでいません（読み取りの途中で止まった可能性）' }))
    }
  }
  return { items, notRoad, loadError }
}
