// 高齢者就労支援センターの講習を CiDAO の events に入れる本体。
//
// 流れ: 実施スケジュールのページを1回読む → 受付中で初回が今日以降の講習 → applySiteCandidates で反映

import { todayJst, type SyncOptions, type SyncResult } from '@/lib/inzai-bunka/sync'
import { applySiteCandidates, emptyResult, fetchSiteText, type SiteSyncDb } from '@/lib/event-sync/site-sync'
import {
  INZAI_KOUREISHA_SOURCE,
  KOUREISHA_SCHEDULE_URL,
  isSameCourse,
  parseScheduleHtml,
  toCandidate,
  type CourseCandidate,
} from './events'

export async function syncInzaiKoureisha(db: SiteSyncDb, opts: SyncOptions): Promise<SyncResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const today = todayJst(opts.now ?? new Date())
  const result = emptyResult(!!opts.dryRun)

  const page = parseScheduleHtml(await fetchSiteText(fetchFn, KOUREISHA_SCHEDULE_URL))
  // 1行も読めないのはページの作りが変わったしるし（黙って0件で終わらせない）
  if (page.rows.length === 0) throw new Error('実施スケジュールの表を1行も読めませんでした（ページの作りが変わった可能性）')
  result.fetched.list = page.rows.length

  const candidates: CourseCandidate[] = []
  for (const row of page.rows) {
    const { candidate, reason } = toCandidate(row, page, today)
    if (reason) result.skipped.push(reason)
    if (candidate) candidates.push(candidate)
  }
  result.fetched.merged = page.rows.length
  await applySiteCandidates(db, INZAI_KOUREISHA_SOURCE, candidates, result, opts, isSameCourse)
  return result
}
