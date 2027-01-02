// GET/POST /api/cron/inzai-library-sync
//
// 印西市立図書館のおはなし会の日程と「催しもの」の記事を毎朝読み、CiDAO の events に external_source='inzai-library' で入れる。
// 欠けが無ければ公開し、読めないところがあれば下書き（管理画面「イベント一括取り込み」で公開／見送り）。
// AI は使わない（HTML の解析のみ）。解析本体は src/lib/inzai-library/。認証などは src/lib/event-sync/site-route.ts。

import { handleSiteSyncRoute } from '@/lib/event-sync/site-route'
import { INZAI_LIBRARY_SOURCE } from '@/lib/inzai-library/events'
import { syncInzaiLibrary } from '@/lib/inzai-library/sync'

export const dynamic = 'force-dynamic'
// ページを順に4本ほど読むので、接続の時間切れが重なっても実行記録が残るように長めにする
export const maxDuration = 120

export async function GET(request: Request) {
  return handleSiteSyncRoute(request, INZAI_LIBRARY_SOURCE, syncInzaiLibrary)
}

export async function POST(request: Request) {
  return handleSiteSyncRoute(request, INZAI_LIBRARY_SOURCE, syncInzaiLibrary)
}
