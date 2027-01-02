// サイトの取り込み（いんざいネット・BIG HOP・市サイト・市民スクール・図書館・高齢者就労支援センター・子育て拠点のおたより）の自動公開と、その止め方（2026-12-19 事業主決定A）。
//
// 方針：「公開されないと意味がない」。欠けが無ければそのまま公開し、怪しいものだけ下書きに止める。
//   止める条件：題名が読めない・会場が無い・終わった催し・開催が半年より先（年の読み違いの疑い）・取り込み元の自動公開を止めている
//   同じ日に似た題名の既存は、各取り込みが insert しない（従来どおり）。
//   時刻の仮置きは止めない（市サイトの取り込みは以前から仮置きのまま公開し、説明に断りを書いている）。
// 止める仕組み：管理画面「イベント一括取り込み」で取り込み元ごとに「自動公開を止める」。止めている間は新しいものも下書きに入り、
//   運営が「確認待ちの候補」から公開する。状態は app_settings（key=event_site_auto_publish）に持つ。
// 下書きで入っている行も、次の取り込みで条件を満たせば公開に上げる（下書きのまま開催日が過ぎるのを防ぐ）。

import type { SupabaseClient } from '@supabase/supabase-js'
import { AUTO_PUBLISH_MAX_DAYS_AHEAD, autoPublishMark, type AutoPublishDecision } from '@/lib/instagram-events/auto-publish'
import { todayJst, type EventRow } from '@/lib/inzai-bunka/sync'

export { autoPublishMark, type AutoPublishDecision }

export const SITE_AUTO_PUBLISH_KEY = 'event_site_auto_publish'

/** 自動公開の対象（サイトの取り込み）。表示名は管理画面のスイッチに出す */
export const SITE_AUTO_PUBLISH_SOURCES = [
  { source: 'inzainet', label: 'いんざいネット.com' },
  { source: 'bighop', label: 'BIG HOP' },
  { source: 'inzai-city-calendar', label: '市公式サイト' },
  { source: 'inzai-shimin-school', label: 'いんざい市民スクール' },
  { source: 'inzai-library', label: '印西市立図書館' },
  { source: 'inzai-koureisha', label: '高齢者就労支援センター' },
  { source: 'inzai-kosodate-otayori', label: '子育て拠点のおたより' },
] as const

export type SiteAutoPublishSource = (typeof SITE_AUTO_PUBLISH_SOURCES)[number]['source']

export type StopEntry = { changed_at: string; via: string }
export type SiteAutoPublishState = { stopped: Partial<Record<SiteAutoPublishSource, StopEntry>> }

export function isSiteAutoPublishSource(v: unknown): v is SiteAutoPublishSource {
  return SITE_AUTO_PUBLISH_SOURCES.some((s) => s.source === v)
}

export function parseSiteAutoPublishState(value: unknown): SiteAutoPublishState {
  const v = (value && typeof value === 'object' ? value : {}) as { stopped?: unknown }
  const raw = (v.stopped && typeof v.stopped === 'object' ? v.stopped : {}) as Record<string, unknown>
  const stopped: SiteAutoPublishState['stopped'] = {}
  for (const [k, e] of Object.entries(raw)) {
    if (!isSiteAutoPublishSource(k) || !e || typeof e !== 'object') continue
    const x = e as { changed_at?: unknown; via?: unknown }
    stopped[k] = { changed_at: typeof x.changed_at === 'string' ? x.changed_at : '', via: typeof x.via === 'string' ? x.via : '' }
  }
  return { stopped }
}

export async function readSiteAutoPublishState(supabase: SupabaseClient): Promise<SiteAutoPublishState> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', SITE_AUTO_PUBLISH_KEY).maybeSingle()
  if (error) throw new Error(`readSiteAutoPublishState: ${error.message}`)
  return parseSiteAutoPublishState(data?.value ?? null)
}

/** cron 用：その取り込み元の自動公開を止めているか。設定を読めないときは安全側（止めている＝下書き）にする */
export async function isSiteAutoPublishStopped(supabase: SupabaseClient, source: SiteAutoPublishSource): Promise<boolean> {
  try {
    return Boolean((await readSiteAutoPublishState(supabase)).stopped[source])
  } catch (err) {
    console.error('[auto-publish] 設定を読めないため下書きで入れる:', err instanceof Error ? err.message : String(err))
    return true
  }
}

/** 取り込み元の自動公開を止める／再開する */
export async function writeSiteAutoPublishStopped(
  supabase: SupabaseClient,
  source: SiteAutoPublishSource,
  stopped: boolean,
  via: string,
): Promise<SiteAutoPublishState> {
  const state = await readSiteAutoPublishState(supabase)
  if (stopped) state.stopped[source] = { changed_at: new Date().toISOString(), via }
  else delete state.stopped[source]
  const { error } = await supabase.from('app_settings').upsert({ key: SITE_AUTO_PUBLISH_KEY, value: state, updated_at: new Date().toISOString() })
  if (error) throw new Error(`writeSiteAutoPublishStopped: ${error.message}`)
  return state
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** 1件を公開してよいか。期間の催しは、初日が過ぎていても会期中なら公開してよい */
export function decideSiteAutoPublish(
  row: Pick<EventRow, 'title' | 'location' | 'online_flag' | 'start_at' | 'end_at'>,
  today: string,
  stopped: boolean,
): AutoPublishDecision {
  if (stopped) return { publish: false, reason: '自動公開を止めている' }
  const title = row.title.trim()
  if (!title || title === '（題名なし）') return { publish: false, reason: '題名が読めない' }
  if (!row.online_flag && !row.location.trim()) return { publish: false, reason: '会場が読めない' }
  const start = todayJst(new Date(row.start_at))
  const end = todayJst(new Date(row.end_at))
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return { publish: false, reason: '開催日が不正' }
  if (end < today) return { publish: false, reason: '終わった催し' }
  if (daysBetween(today, start) > AUTO_PUBLISH_MAX_DAYS_AHEAD) return { publish: false, reason: `開催日が${AUTO_PUBLISH_MAX_DAYS_AHEAD}日より先` }
  return { publish: true }
}

/** 取り込みの結果に残す1行。公開したものは従来どおり、下書きに止めたものだけ理由を付ける */
export function insertedLabel(date: string, title: string, d: AutoPublishDecision): string {
  return d.publish ? `${date} ${title}` : `${date} ${title} ${autoPublishMark(d)}`
}
