// GET/POST /api/cron/inzai-koureisha-sync
//
// 印西市高齢者就労支援センターの「実施スケジュール」を毎朝読み、受付中の講習を CiDAO の events に
// external_source='inzai-koureisha' で入れる。欠けが無ければ公開し、止めているときは下書き。
// AI は使わない（HTML の解析のみ）。解析本体は src/lib/inzai-koureisha/。認証などは src/lib/event-sync/site-route.ts。

import { handleSiteSyncRoute } from '@/lib/event-sync/site-route'
import { INZAI_KOUREISHA_SOURCE } from '@/lib/inzai-koureisha/events'
import { syncInzaiKoureisha } from '@/lib/inzai-koureisha/sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  return handleSiteSyncRoute(request, INZAI_KOUREISHA_SOURCE, syncInzaiKoureisha)
}

export async function POST(request: Request) {
  return handleSiteSyncRoute(request, INZAI_KOUREISHA_SOURCE, syncInzaiKoureisha)
}
