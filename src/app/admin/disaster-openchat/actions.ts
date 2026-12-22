'use server'

// 管理画面「ネットで見かけた道路の情報を貼る」の server actions（2026-12-22 事業主「オプチャの書き込みを管理画面に貼る欄を作って」
// →同日「LINE オープンチャットに限定せず、ネットでみかけた情報であれば何でもよい」）。
// 貼った書き込みを SNS の候補（オプチャは platform=line_openchat、それ以外は web）として入れ、巡回と同じ AI の読み取りに掛ける。
// どこで見たか（X・ニュース など）は候補の raw_payload.source_label →道路の情報の source_label に写り、地図の吹き出しに出る。
// 読み取った点は伏せたまま（holdForReview）。運営がこの画面で「公開」を押したものだけが防災MAPに出る。
// 書いた人の名前は保存しない（貼る画面で消し、ここでも @メンションを消す）。

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { cleanOpenchatText, pastedPostedAt, type PastedMessage } from '@/lib/disaster-openchat-paste'
import {
  MOVED_BASIS, SNS_ROAD_TABLE, UNLOCATED_BASIS, loadLearnedPlaces, locateRoadReport, processSnsRoadCandidates,
} from '@/lib/disaster-sns-road-ai'

const PAGE = '/admin/disaster-openchat'
const MAX_MESSAGES = 15
const MAX_TEXT = 1000
// 貼った情報の出どころ。画面の選択肢（_components/OpenchatPaste.tsx の SOURCE_OPTIONS）と同じ並び
export type PasteSource = 'line_openchat' | 'x' | 'facebook' | 'instagram' | 'threads' | 'news' | 'other'
const SOURCES: Record<PasteSource, { platform: 'line_openchat' | 'web'; label: string }> = {
  line_openchat: { platform: 'line_openchat', label: 'LINEオープンチャット' },
  x: { platform: 'web', label: 'X' },
  facebook: { platform: 'web', label: 'Facebook' },
  instagram: { platform: 'web', label: 'Instagram' },
  threads: { platform: 'web', label: 'Threads' },
  news: { platform: 'web', label: 'ニュース・ウェブ' },
  other: { platform: 'web', label: 'その他' },
}
// 管理画面に貼った情報の platform（一覧・公開・伏せるの対象）
const PASTE_PLATFORMS = ['line_openchat', 'web']  // page.tsx にも同じ並びがある（'use server' の file は関数しか export できない）
export type PasteMessage = PastedMessage & { url?: string | null }

function cleanUrl(value: unknown): string {
  const url = String(value ?? '').trim()
  return /^https:\/\/[^\s<>"]{3,500}$/.test(url) ? url : ''
}

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!url || !key) throw new Error('service role が設定されていません')
  return createSupabaseAdmin(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('未ログイン')
  const { data: isAdmin, error } = await supabase.rpc('is_admin')
  if (error || !isAdmin) throw new Error('権限がありません')
}

export type PasteResult = { ok: true; read: number; reports: number; noLocation: number; none: number; skipped: number; errors: string[] } | { ok: false; error: string }

/** 貼った書き込みを候補に入れ、AI に読ませる（点は伏せたまま）。sourceName は「その他」のときの出どころの名前・オプチャの名前 */
export async function submitOpenchatPaste(messages: PasteMessage[], source: PasteSource, sourceName = ''): Promise<PasteResult> {
  try {
    await requireAdmin()
    const service = serviceClient()
    const list = (Array.isArray(messages) ? messages : []).slice(0, MAX_MESSAGES)
      .map((m) => ({ date: String(m.date ?? ''), time: m.time ? String(m.time) : null, text: cleanOpenchatText(String(m.text ?? '')).slice(0, MAX_TEXT), url: cleanUrl(m.url) }))
      .filter((m) => m.text)
    if (!list.length) return { ok: false, error: '読み取る書き込みがありません' }
    const src = SOURCES[source] ?? SOURCES.other
    const name = String(sourceName ?? '').normalize('NFKC').trim().slice(0, 30)
    // 吹き出しに出す出どころ：「その他」は書いた名前があればそれを使う
    const sourceLabel = source === 'other' && name ? name : src.label
    const now = new Date()
    const rows = list.map((m) => {
      const postedAt = pastedPostedAt(m, now)
      const hash = createHash('sha256').update(`${m.url}\n${m.text}`).digest('hex').slice(0, 8)
      const stamp = m.time ? `${m.date.replaceAll('-', '')}-${m.time.replace(':', '')}` : postedAt.slice(0, 16).replace(/\D/g, '')
      return {
        platform: src.platform, external_id: `${src.platform === 'web' ? 'paste' : 'openchat'}-${stamp}-${hash}`, permalink: m.url, body_text: m.text, posted_at: postedAt,
        matched_query: '管理画面に貼り付け',
        raw_payload: { source, source_label: sourceLabel, chat: source === 'line_openchat' ? name : '', entered_by: 'admin_paste' },
      }
    })
    // 同じ書き込みを2回貼っても候補は1つ（platform, external_id は一意）
    const { error: insertError } = await service.from('disaster_sns_candidates').upsert(rows, { onConflict: 'platform,external_id', ignoreDuplicates: true })
    if (insertError) return { ok: false, error: `候補の保存に失敗：${insertError.message}` }
    const { data: saved } = await service.from('disaster_sns_candidates').select('id').eq('platform', src.platform).in('external_id', rows.map((r) => r.external_id))
    const ids = (saved ?? []).map((r) => String(r.id))
    const result = await processSnsRoadCandidates(service, { candidateIds: ids, holdForReview: true, limit: ids.length })
    revalidatePath(PAGE)
    return {
      ok: true, read: result.scanned, reports: result.reports, noLocation: result.noLocation, none: result.none,
      skipped: Math.max(0, ids.length - result.scanned), errors: result.errorSamples,
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export type ActionResult = { ok: true; message: string } | { ok: false; error: string }

/** 公開：運営が確かめたので確度を「高」にして地図に出す */
export async function publishOpenchatReport(id: string): Promise<ActionResult> {
  try {
    await requireAdmin()
    const service = serviceClient()
    const { data: row } = await service.from(SNS_ROAD_TABLE).select('location_basis').eq('id', id).in('platform', PASTE_PLATFORMS).maybeSingle()
    if (!row) return { ok: false, error: '見つかりません' }
    if (String(row.location_basis || '').startsWith(UNLOCATED_BASIS)) return { ok: false, error: '場所が決まっていません。先に地名を直して探してください' }
    const { error } = await service.from(SNS_ROAD_TABLE).update({ hidden: false, confidence: 'high', updated_at: new Date().toISOString() }).eq('id', id)
    if (error) return { ok: false, error: error.message }
    revalidatePath(PAGE)
    return { ok: true, message: '公開しました（防災MAPには数分で出ます）' }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 伏せる（行は消さない） */
export async function hideOpenchatReport(id: string): Promise<ActionResult> {
  try {
    await requireAdmin()
    const { error } = await serviceClient().from(SNS_ROAD_TABLE).update({ hidden: true, updated_at: new Date().toISOString() }).eq('id', id).in('platform', PASTE_PLATFORMS)
    if (error) return { ok: false, error: error.message }
    revalidatePath(PAGE)
    return { ok: true, message: '伏せました' }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 地名を直して場所を探し直す（見つかった点は伏せたまま。確かめて「公開」を押す） */
export async function relocateOpenchatReport(id: string, placeName: string): Promise<ActionResult> {
  try {
    await requireAdmin()
    const name = String(placeName ?? '').normalize('NFKC').trim().slice(0, 40)
    if (name.length < 2) return { ok: false, error: '地名を2文字以上で書いてください' }
    const service = serviceClient()
    const learned = await loadLearnedPlaces(service)
    const located = await locateRoadReport({ location_text: name }, fetch, learned)
    if (!located) return { ok: false, error: `「${name}」の場所が見つかりませんでした。駅・交差点・橋など、地図に載っている名前で試してください` }
    const { error } = await service.from(SNS_ROAD_TABLE).update({
      latitude: located.lat, longitude: located.lng, path: null, section_label: '', location_name: name,
      location_basis: `${MOVED_BASIS}（地名「${name}」・管理画面で探し直し：${located.basis}）`.slice(0, 200), hidden: true, updated_at: new Date().toISOString(),
    }).eq('id', id).in('platform', PASTE_PLATFORMS)
    if (error) return { ok: false, error: error.message }
    revalidatePath(PAGE)
    return { ok: true, message: `「${name}」の場所に置きました。地図で確かめてから「公開」を押してください` }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
