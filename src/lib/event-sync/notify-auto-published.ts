// サイトの取り込みが自動で公開した催しを、会員へ知らせる（管理画面で「公開」を押した時と同じ通知・2026-12-19）。
// 失敗しても取り込みは成立させる。dry のときは送らない。

import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { notifyPublishedExternalEvents, type PublishedEvent } from '@/lib/event-external-notify'

export async function notifySiteAutoPublished(
  supabase: SupabaseClient,
  source: string,
  startedAt: Date,
  opts: { dryRun: boolean; inserted: number; tag: string },
): Promise<number> {
  if (opts.dryRun || opts.inserted === 0) return 0
  try {
    const { data, error } = await supabase
      .from('events')
      .select('id, title, start_at, location, online_flag')
      .eq('external_source', source)
      .eq('status', 'open')
      .gte('created_at', startedAt.toISOString())
      .limit(50)
    if (error) throw new Error(error.message)
    const published = (data ?? []) as PublishedEvent[]
    if (published.length > 0) {
      await notifyPublishedExternalEvents(published)
      revalidatePath('/events')
    }
    return published.length
  } catch (e) {
    console.error(`[${opts.tag}] notify failed:`, e instanceof Error ? e.message : String(e))
    return 0
  }
}
