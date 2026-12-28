// サイト URL から読んだ催しが、もう CiDAO に載っているかを調べる（2026-12-28 事業主指示：登録の前に
// 「登録されているか」を人が一覧で探さなくても分かるように）。同じ日で、題名と会場が似ているものを「載っている」とみなす。

import { isSimilarTitle, todayJst } from '@/lib/inzai-bunka/sync'

export type ExistingEvent = { id: string; title: string; start_at: string; location: string | null }
export type ExistingHit = { date: string; id: string; title: string }

type Scanned = { title?: unknown; location?: unknown; start_at?: unknown; occurrences?: unknown }

/** 読み取った催しの開催日（YYYY-MM-DD・重なりなし・早い順） */
export function scannedDates(e: Scanned): string[] {
  const occ = Array.isArray(e.occurrences) ? (e.occurrences as { start_at?: unknown }[]).map((o) => o?.start_at) : []
  const all = [e.start_at, ...occ].filter((s): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(s))
  return [...new Set(all.map((s) => s.slice(0, 10)))].sort()
}

/** 日ごとに、もう載っている催しを1件ずつ返す */
export function findExisting(e: Scanned, existing: ExistingEvent[]): ExistingHit[] {
  const title = typeof e.title === 'string' ? e.title : ''
  const place = typeof e.location === 'string' ? e.location : ''
  const out: ExistingHit[] = []
  for (const date of scannedDates(e)) {
    const hit = existing.find(
      (x) =>
        todayJst(new Date(x.start_at)) === date &&
        isSimilarTitle(title, x.title) &&
        // 同じ名前の催しが同じ日に別の会場で開かれることがあるので、どちらにも会場があれば会場も見る
        (!place || !x.location || isSimilarTitle(place, x.location)),
    )
    if (hit) out.push({ date, id: hit.id, title: hit.title })
  }
  return out
}
