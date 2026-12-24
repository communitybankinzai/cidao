// POST /api/disaster/carrier-watch
//
// 防災MAP（cbi-site）の携帯4社の通信障害の確認（.github/workflows/cyber-status.yml）を15分ごとに起動するだけの処理。
// 呼び出しは pg_cron `cidao_carrier_watch`（2026-12-24 事業主指示の通信障害の通知）。
// Actions の定期実行は GitHub に間引かれ何時間も空くため、県道の見張り（pref-road-kisei）と同じ形で起こす。
// 判定と通知の依頼は Actions 側（通知の受け口は /api/disaster/carrier-alert）。
//
// 認証: Authorization: Bearer <CRON_SECRET>

import { NextResponse } from 'next/server'
import { isCronAuthorized } from '@/lib/cron-auth'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(request: Request) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const token = process.env.GITHUB_DISPATCH_TOKEN
  const repo = process.env.GITHUB_DISPATCH_REPO ?? 'communitybankinzai/cbi-site'
  if (!token) return NextResponse.json({ error: 'GITHUB_DISPATCH_TOKEN not configured' }, { status: 503 })
  const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event_type: 'carrier-watch' }),
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    console.error('[disaster/carrier-watch] GitHub', res.status)
    return NextResponse.json({ error: `GitHub ${res.status}` }, { status: 502 })
  }
  return NextResponse.json({ dispatched: true })
}
