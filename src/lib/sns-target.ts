// SNS 投稿対象（freefree / event / org / proposal / gourmet）を DB から読み、テンプレート入力に整える。
//
// 管理画面の下書き生成（/admin/sns）と実配信（/api/sns/dispatch）の両方から呼ぶ。
// 両者が別々に組み立てると「承認した文面と実際に飛ぶ文面が違う」事故になるため、
// 取得ロジックは1か所に置く。

import { createClient as createServiceClient } from '@supabase/supabase-js'
import type { SnsTarget } from '@/lib/sns-template'
import { jstYmdOf } from '@/lib/freefree-dates'
import { parseSnsUrl } from '@/lib/gourmet'

type AnySupabase = Awaited<ReturnType<typeof import('@/lib/supabase/server').createClient>>

export type GourmetReportForSns = {
  id: string; shop_ref: string; shop_name: string; url: string; platform: string
  author_handle: string | null; is_own: boolean; comment: string | null; hidden: boolean; sns_ok: boolean
}

// 食レポ（gourmet_reports）は anon・authenticated から読めない表なので、運営画面のセッションでも
// サーバー権限で読む（2026-11-12）。伏せた・取り消した食レポ、紹介に同意していない食レポは null
export async function fetchGourmetReportForSns(id: string): Promise<GourmetReportForSns | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!url || !key || !/^[0-9a-f-]{36}$/i.test(id)) return null
  const db = createServiceClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data } = await db
    .from('gourmet_reports')
    .select('id, shop_ref, shop_name, url, platform, author_handle, is_own, comment, hidden, sns_ok')
    .eq('id', id)
    .maybeSingle()
  if (!data || data.hidden || !data.sns_ok) return null
  return data as GourmetReportForSns
}

export function gourmetSnsTarget(r: GourmetReportForSns): SnsTarget {
  return {
    target_type: 'gourmet',
    target_id: r.id,
    title: r.shop_name,
    body: r.comment,
    // @で呼ぶのは「自分の投稿」のときだけ（sns_ok はこの関数に来る時点で true）
    gourmet_handle: r.is_own && r.author_handle ? r.author_handle : null,
    gourmet_platform: parseSnsUrl(r.url)?.platformLabel ?? r.platform,
    gourmet_post_url: r.url,
    gourmet_shop_ref: r.shop_ref,
    gourmet_is_own: r.is_own,
  }
}

export async function fetchSnsTarget(
  supabase: AnySupabase,
  target_type: 'freefree' | 'event' | 'org' | 'proposal' | 'gourmet',
  target_id: string,
): Promise<SnsTarget | null> {
  if (target_type === 'gourmet') {
    const r = await fetchGourmetReportForSns(target_id)
    return r ? gourmetSnsTarget(r) : null
  }
  if (target_type === 'proposal') {
    const { data } = await supabase
      .from('proposals')
      .select('id, title, body, category, status, voting_end_at')
      .eq('id', target_id)
      .maybeSingle()
    // 議論中・投票中のものだけ告知する（取り下げ・終了後は流さない）
    if (!data || !['discussion', 'voting'].includes(String(data.status))) return null
    return {
      target_type, target_id,
      title: String(data.title),
      body: data.body as string | null,
      category: data.category as string | null,
      deadline: (data.voting_end_at as string | null) ?? null,
    }
  }


  if (target_type === 'freefree') {
    const { data } = await supabase
      .from('freefree_posts')
      .select('id, title, body, category, location, status, poster_type, poster_id, sns_display_name, event_start_date, expires_at, import_source, lat, lon')
      .eq('id', target_id)
      .maybeSingle()
    if (!data || data.status !== 'active') return null

    // 名指しできるのは次の2通りだけ。
    //   団体掲載          → organizations.name（もともと掲示板で公開している名前）
    //   個人・個人事業掲載 → 掲載者が「SNSで出してよい」と自分で入力した表示名
    // members.display_name は掲示板の詳細ページでも出していないため使わない。
    let poster_name: string | null = null
    if (data.poster_type === 'org') {
      const { data: org } = await supabase
        .from('organizations')
        .select('name')
        .eq('id', data.poster_id)
        .maybeSingle()
      poster_name = (org?.name as string | undefined) ?? null
    } else {
      poster_name = (data.sns_display_name as string | null) ?? null
    }

    return {
      target_type, target_id,
      title: String(data.title),
      body: data.body as string | null,
      category: data.category as string | null,
      location: data.location as string | null,
      poster_name,
      poster_org_id: data.poster_type === 'org' ? String(data.poster_id) : null,
      // カウントダウン用（開催日は任意。掲載終了日は expires_at＝その日の 23:59:59 日本時間）
      event_start_date: (data.event_start_date as string | null) ?? null,
      end_date: data.expires_at ? jstYmdOf(String(data.expires_at)) : null,
      // 運営が作った掲載（公開データ由来・手で追加）は、お店の方への呼びかけの文面にする
      import_source: data.import_source === 'openpoi' || data.import_source === 'manual' ? data.import_source : null,
      has_map: typeof data.lat === 'number' && typeof data.lon === 'number',
    }
  }

  if (target_type === 'event') {
    // 主催者名のカラムは organizer_name_text（organizer_name は存在しない。
    // 誤記のまま select すると PostgREST がクエリごと失敗させ、下書き生成が
    // 常に「対象が見つからない」扱いになっていた：2026-08-15 修正）
    const { data } = await supabase
      .from('events')
      .select('id, title, description, location, start_at, organizer_name_text, status')
      .eq('id', target_id)
      .maybeSingle()
    if (!data || data.status !== 'open') return null
    return {
      target_type, target_id,
      title: String(data.title),
      body: data.description as string | null,
      location: data.location as string | null,
      start_at: data.start_at as string | null,
      organizer_name: data.organizer_name_text as string | null,
    }
  }

  const { data } = await supabase
    .from('organizations')
    .select('id, name, description')
    .eq('id', target_id)
    .maybeSingle()
  if (!data) return null
  return {
    target_type, target_id,
    title: String(data.name),
    body: data.description as string | null,
  }
}
