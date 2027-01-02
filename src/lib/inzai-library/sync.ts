// 印西市立図書館のおはなし会と催しものを CiDAO の events に入れる本体。
//
// 流れ: おはなし会の日程のページ → 催しものの一覧 → 記事のページ（おはなし会の日程・古い記事は除く）
//       → 今日以降を applySiteCandidates で反映。どちらかのページが読めなくても、読めた方は取り込む

import { todayJst, type SyncOptions, type SyncResult } from '@/lib/inzai-bunka/sync'
import { applySiteCandidates, emptyResult, fetchSiteText, type SiteSyncDb } from '@/lib/event-sync/site-sync'
import {
  INZAI_LIBRARY_SOURCE,
  LIBRARY_EVENT_LIST_URL,
  LIBRARY_OHANASHI_URL,
  articleLines,
  isSameLibraryEvent,
  parseEventListHtml,
  parseOhanashiHtml,
  postExcludeReason,
  toArticleCandidates,
  toOhanashiCandidates,
  type LibraryCandidate,
} from './events'

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

export async function syncInzaiLibrary(db: SiteSyncDb, opts: SyncOptions): Promise<SyncResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const today = todayJst(opts.now ?? new Date())
  const result = emptyResult(!!opts.dryRun)
  const candidates: LibraryCandidate[] = []

  // 1. おはなし会
  try {
    const blocks = parseOhanashiHtml(await fetchSiteText(fetchFn, LIBRARY_OHANASHI_URL))
    // 1件も読めないのはページの作りが変わったしるし（黙って0件で終わらせない）
    if (blocks.length === 0) throw new Error('おはなし会の日程を1件も読めませんでした（ページの作りが変わった可能性）')
    result.fetched.calendar = blocks.length
    for (const b of blocks) {
      const r = toOhanashiCandidates(b, today)
      candidates.push(...r.candidates)
      result.skipped.push(...r.reasons)
    }
  } catch (err) {
    result.ok = false
    result.errors.push(`おはなし会: ${message(err)}`)
  }

  // 2. 催しものの記事
  try {
    const posts = parseEventListHtml(await fetchSiteText(fetchFn, LIBRARY_EVENT_LIST_URL))
    if (posts.length === 0) throw new Error('催しものの一覧から記事を1件も読めませんでした（ページの作りが変わった可能性）')
    result.fetched.list = posts.length
    for (const post of posts) {
      const why = postExcludeReason(post, today)
      if (why) {
        result.skipped.push(`${why}: ${post.title}`)
        continue
      }
      try {
        const r = toArticleCandidates(post, articleLines(await fetchSiteText(fetchFn, post.url)))
        result.fetched.details++
        candidates.push(...r.candidates)
        result.skipped.push(...r.reasons)
      } catch (err) {
        result.fetched.detailFailed++
        result.errors.push(`記事 ${post.id}: ${message(err)}`)
      }
    }
  } catch (err) {
    result.ok = false
    result.errors.push(`催しもの: ${message(err)}`)
  }

  // 管理画面の表示「（merged）件を見て、今日以降（future）件のうち…」に合わせる
  result.fetched.merged = candidates.length
  await applySiteCandidates(db, INZAI_LIBRARY_SOURCE, candidates, result, opts, isSameLibraryEvent)
  return result
}
