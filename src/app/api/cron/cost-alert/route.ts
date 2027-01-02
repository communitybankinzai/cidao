// GET/POST /api/cron/cost-alert
// Anthropic のクレジット残高とAPIキー有効期限を監視し、枯渇・失効の「前に」メール警告する。
//
// 背景: 2026-07-27 に残高が -$0.24 に落ちて組織のAPIアクセスが停止し、
//       CiDAO の AI 機能（チラシ抽出・提案分類・団体マッチング）が全停止した。
//       残高切れは 401「API key is invalid」として表れるため原因特定が遅れる。
//
// 残高の求め方:
//   Anthropic には残高を返す API が無い（Cost API は「使った額」のみ）。
//   そのため「基準額 − 基準日以降の累計コスト」で算出する。
//   チャージしたら CREDIT_BASELINE_USD / CREDIT_BASELINE_AT を更新すること。
//
// 注意: Cost API の amount は「セント」建ての文字列（実測で Console のキー別コストと一致）。
//
// 環境変数:
//   ANTHROPIC_ADMIN_KEY        : 管理者キー（sk-ant-admin01-...）。組織全体を操作できるため取扱注意
//   CREDIT_BASELINE_USD        : 最後にチャージした直後の残高（USD）
//   CREDIT_BASELINE_AT         : その時刻（ISO8601, 例 2026-07-27T12:00:00Z）
//   CREDIT_ALERT_THRESHOLD_USD : 残高警告の閾値（既定 5）
//   KEY_EXPIRY_ALERT_DAYS      : キー失効警告の日数（既定 30）
//   COST_ALERT_TO              : 宛先メールアドレス
//   RESEND_API_KEY / MAIL_FROM : 送信設定（未設定なら送信せず skipped）
//   CRON_SECRET                : Vercel Cron が Authorization: Bearer で自動付与
//
// 共用クレジット（組織全体）の実残高の警告（2026-10-20 追加・任意）:
//   上の CREDIT_BASELINE_* は「CiDAO のキー分だけ」を引く判定（2026-10-11 決定）で、N's factory 側が大きく使っても
//   警告が出ない。共用クレジットが尽きると CiDAO も止まるため、組織全体の消費で実残高も別に判定する。
//   SHARED_CREDIT_BASELINE_USD        : 基準日時の Console の実残高（USD）。補充したら更新する
//   SHARED_CREDIT_BASELINE_AT         : その日時（ISO8601）。両方そろったときだけ有効
//   SHARED_CREDIT_ALERT_THRESHOLD_USD : 警告ライン（既定 15）
//   SHARED_CREDIT_EXPIRING_USD / _AT   : 期限つきクレジット（プロモーションクレジットなど）の残高と失効日時（任意・両方そろえる）。
//                                       失効後は有料分だけで数え、失効の 14・7・3・1 日前に予告する
//   詳細は src/lib/cost-alert-shared.ts
//
// 毎月付く無料分（プロモーションクレジット）の使い具合（2027-01-02 追加・任意）:
//   毎月 15 日ごろに $200 の無料分が付き、消費はそこから先に引かれる。CREDIT_BASELINE_* の引き算はこれを知らず、
//   2026-12-10 から毎朝マイナスの誤報を出した。PROMO_* があるあいだは、CiDAO 分の引き算（下の 1.）を止め、
//   「その回に組織全体で使った額」が警告ライン以上のときだけ警告する。付与日の当日は、月に1回の確認の知らせを出す。
//   PROMO_MONTHLY_USD / PROMO_GRANT_DAY : 無料分の額（USD）と付与日（UTC の日）。両方そろったときだけ有効
//   PROMO_ALERT_SPENT_USD              : その回の消費がこの額以上で警告（既定は無料分の 75%）
//   詳細は src/lib/cost-alert-promo.ts

import { NextResponse } from 'next/server'
import { normalizeMailFrom } from '@/lib/mail'
import {
  buildPromoAlertLines,
  buildPromoGrantCheckLines,
  evaluatePromo,
  promoCycleStart,
  readPromoConfig,
} from '@/lib/cost-alert-promo'
import {
  buildSharedCreditAlertLines,
  buildSharedCreditExpiryLines,
  evaluateSharedCredit,
  readSharedCreditConfig,
  startOfUtcDay,
} from '@/lib/cost-alert-shared'

const API_BASE = 'https://api.anthropic.com/v1/organizations'
const CENTS_PER_USD = 100

type CostItem = { amount?: string; model?: string | null; token_type?: string | null }
type CostBucket = { starting_at: string; results?: CostItem[] }
type UsageItem = {
  api_key_id?: string | null
  model?: string | null
  uncached_input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number }
}
type UsageBucket = { starting_at: string; results?: UsageItem[] }
type ApiKey = { id: string; name?: string; status?: string; expires_at?: string | null }

// 名前がこの接頭辞で始まるキーを CiDAO（CBI）のものとみなす（管理画面 anthropic-usage と同じ）
const CBI_KEY_PREFIX = 'cidao'

function adminHeaders(key: string) {
  return { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
}

const DAY_MS = 86400_000

// 基準日から現在までの累計コスト（USD）。
//
// cost_report の制約（実測で確認・2026-07-27）:
//   - starting_at に「当日（UTC）」を指定すると 400 が返る。当日分の集計はまだ提供されない
//   - 1d バケットは1回のリクエストで最大31件
// そのため starting_at は前日以前に丸め、31日ずつ分割して取得する。
// 当日分は集計に含まれない＝最大1日ぶん少なく出るが、残高を少なめに見積もる方向なので
// 警告用途としては安全側に倒れる。
async function fetchBuckets<T>(
  adminKey: string,
  path: string,
  extra: [string, string][],
  since: Date,
): Promise<T[]> {
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  // starting_at の上限は「前日」
  let cursor = Math.min(since.getTime(), todayUtc - DAY_MS)
  const out: T[] = []

  for (let guard = 0; guard < 24 && cursor < todayUtc; guard++) {
    const end = Math.min(cursor + 31 * DAY_MS, todayUtc + DAY_MS)
    const qs = new URLSearchParams({
      starting_at: new Date(cursor).toISOString(),
      ending_at: new Date(end).toISOString(),
      limit: '31',
    })
    for (const [k, v] of extra) qs.append(k, v)
    const res = await fetch(`${API_BASE}/${path}?${qs}`, { headers: adminHeaders(adminKey) })
    if (!res.ok) throw new Error(`${path} ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const json = (await res.json()) as { data?: T[] }
    out.push(...(json.data ?? []))
    cursor = end
  }
  return out
}

function tokenParts(u: UsageItem): Record<string, number> {
  return {
    uncached_input_tokens: u.uncached_input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
    'cache_creation.ephemeral_5m_input_tokens': u.cache_creation?.ephemeral_5m_input_tokens ?? 0,
    'cache_creation.ephemeral_1h_input_tokens': u.cache_creation?.ephemeral_1h_input_tokens ?? 0,
  }
}

// 基準日以降の消費（USD）を「組織全体」と「CiDAO のキー分（推定）」で返す。
// cost_report はキー別に分けられないため、日×モデル×トークン種別ごとの組織全体の費用を、
// usage_report のそのトークン数のうち CiDAO のキーが占める割合で按分する（anthropic-usage と同じ方式）。
async function fetchSpentSince(
  adminKey: string,
  since: Date,
  cbiIds: Set<string>,
): Promise<{ org: number; cbi: number }> {
  const [costBuckets, usageBuckets] = await Promise.all([
    fetchBuckets<CostBucket>(adminKey, 'cost_report', [['group_by[]', 'description']], since),
    fetchBuckets<UsageBucket>(
      adminKey,
      'usage_report/messages',
      [
        ['bucket_width', '1d'],
        ['group_by[]', 'api_key_id'],
        ['group_by[]', 'model'],
      ],
      since,
    ),
  ])

  const total = new Map<string, number>()
  const mine = new Map<string, number>()
  for (const b of usageBuckets) {
    const date = b.starting_at.slice(0, 10)
    for (const u of b.results ?? []) {
      const isCbi = !!u.api_key_id && cbiIds.has(u.api_key_id)
      for (const [type, n] of Object.entries(tokenParts(u))) {
        const k = `${date}|${u.model}|${type}`
        total.set(k, (total.get(k) ?? 0) + n)
        if (isCbi) mine.set(k, (mine.get(k) ?? 0) + n)
      }
    }
  }

  let orgCents = 0
  let cbiCents = 0
  for (const b of costBuckets) {
    const date = b.starting_at.slice(0, 10)
    for (const c of b.results ?? []) {
      const cents = Number(c.amount ?? 0)
      orgCents += cents
      const key = `${date}|${c.model}|${c.token_type}`
      let share = 0
      if (total.has(key)) {
        share = (mine.get(key) ?? 0) / (total.get(key) || 1)
      } else {
        // 種別が一致しないときは、そのモデルのその日の全トークンに占める割合で代用する
        let t = 0
        let m = 0
        for (const [k, n] of total) if (k.startsWith(`${date}|${c.model}|`)) t += n
        for (const [k, n] of mine) if (k.startsWith(`${date}|${c.model}|`)) m += n
        share = t > 0 ? m / t : 0
      }
      cbiCents += cents * share
    }
  }
  return { org: orgCents / CENTS_PER_USD, cbi: cbiCents / CENTS_PER_USD }
}

// 基準日の日の頭（UTC）から昨日までの、組織全体の消費（USD）。キー別には分けず、cost_report の実額をそのまま足す。
async function fetchOrgSpentSince(adminKey: string, since: Date): Promise<number> {
  const buckets = await fetchBuckets<CostBucket>(adminKey, 'cost_report', [['group_by[]', 'description']], since)
  let cents = 0
  for (const b of buckets) for (const c of b.results ?? []) cents += Number(c.amount ?? 0)
  return cents / CENTS_PER_USD
}

async function fetchCbiKeyIds(adminKey: string): Promise<Set<string>> {
  const res = await fetch(`${API_BASE}/api_keys?limit=100`, { headers: adminHeaders(adminKey) })
  if (!res.ok) throw new Error(`api_keys ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = (await res.json()) as { data?: ApiKey[] }
  return new Set((json.data ?? []).filter((k) => (k.name ?? '').startsWith(CBI_KEY_PREFIX)).map((k) => k.id))
}

// 失効を知らせる残日数。毎日送ると30日間うるさいので、この日数のときだけ通知する。
// （失効済み＝残日数マイナスのときは毎回通知する）
const EXPIRY_MILESTONES = [30, 14, 7, 3, 1]

function daysUntil(iso: string): number {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / DAY_MS)
}

// 失効が近い（または失効済みの）APIキーを返す。
// 有効なキーのみ対象（archived / inactive は除外）。
async function fetchExpiringKeys(adminKey: string, withinDays: number): Promise<ApiKey[]> {
  const res = await fetch(`${API_BASE}/api_keys?limit=100`, { headers: adminHeaders(adminKey) })
  if (!res.ok) throw new Error(`api_keys ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = (await res.json()) as { data?: ApiKey[] }
  return (json.data ?? []).filter((k) => {
    if (k.status !== 'active' || !k.expires_at) return false
    const d = daysUntil(k.expires_at)
    if (d > withinDays) return false
    return d <= 0 || EXPIRY_MILESTONES.includes(d)
  })
}

async function sendAlert(subject: string, lines: string[]): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY ?? ''
  const from = process.env.MAIL_FROM ?? ''
  const to = process.env.COST_ALERT_TO ?? ''
  if (!apiKey || !from || !to) return 'skipped: RESEND_API_KEY / MAIL_FROM / COST_ALERT_TO not configured'

  const { Resend } = await import('resend')
  const resend = new Resend(apiKey)
  const { error } = await resend.emails.send({
    from: normalizeMailFrom(from),
    to,
    subject,
    html:
      `<p>${lines.join('</p><p>')}</p>` +
      '<p style="color:#666;font-size:12px">Anthropic Console: ' +
      '<a href="https://platform.claude.com/settings/billing">残高の確認・追加</a></p>',
  })
  return error ? `send failed: ${error.message}` : 'sent'
}

export async function GET(request: Request) {
  // Vercel Cron 以外から叩けないようにする（警告メールの乱発と Admin API の濫用を防ぐ）。
  // Vercel は CRON_SECRET があると Authorization: Bearer <CRON_SECRET> を自動付与する。
  const cronSecret = process.env.CRON_SECRET ?? ''
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 503 })
  }
  if ((request.headers.get('authorization') ?? '') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const adminKey = process.env.ANTHROPIC_ADMIN_KEY ?? ''
  if (!adminKey) {
    return NextResponse.json({ skipped: 'ANTHROPIC_ADMIN_KEY not configured' })
  }

  const baselineUsd = Number(process.env.CREDIT_BASELINE_USD ?? '')
  const baselineAt = process.env.CREDIT_BASELINE_AT ?? ''
  const threshold = Number(process.env.CREDIT_ALERT_THRESHOLD_USD ?? '5')
  const expiryDays = Number(process.env.KEY_EXPIRY_ALERT_DAYS ?? '30')

  const alerts: string[] = []
  let remaining: number | null = null
  let spent: number | null = null
  let orgSpent: number | null = null

  // 0. 毎月付く無料分の使い具合（2027-01-02 追加）。設定が正しく入っているあいだは、下の 1. の引き算をしない
  const promoState = readPromoConfig(process.env)
  let promo: Record<string, unknown> = { status: promoState.status }
  if (promoState.status === 'invalid') {
    alerts.push(`毎月の無料クレジットの設定が正しくありません（見張れていません）: ${promoState.reason}`)
    promo = { status: 'invalid', reason: promoState.reason }
  } else if (promoState.status === 'ok') {
    try {
      const spentUsd = await fetchOrgSpentSince(adminKey, promoCycleStart(promoState.config.grantDay))
      const ev = evaluatePromo(promoState.config, spentUsd)
      if (ev.overAlert) alerts.push(...buildPromoAlertLines(promoState.config, ev))
      if (ev.grantDayToday) alerts.push(...buildPromoGrantCheckLines(promoState.config))
      promo = {
        status: 'ok',
        monthly_usd: promoState.config.monthlyUsd,
        alert_spent_usd: promoState.config.alertSpentUsd,
        cycle_start: ev.cycleStart.toISOString().slice(0, 10),
        next_grant: ev.nextGrant.toISOString().slice(0, 10),
        spent_usd: Number(spentUsd.toFixed(4)),
        remaining_usd: Number(ev.remainingUsd.toFixed(2)),
        over_alert: ev.overAlert,
        grant_day_today: ev.grantDayToday,
      }
    } catch (e) {
      console.error('[cron/cost-alert] promo fetch failed:', e instanceof Error ? e.message : e)
      alerts.push(`毎月の無料クレジットの消費の取得に失敗しました: ${e instanceof Error ? e.message : String(e)}`)
      promo = { status: 'error' }
    }
  }
  console.log('[cron/cost-alert] promo', JSON.stringify(promo))

  // 1. 残高（2026-10-11 事業主決定: N's factory 側の消費が大きいため、CiDAO のキー分だけで判定する）
  //    無料分の設定が正しく入っているあいだは判定しない（無料分から先に引かれるので、この引き算は誤報になる）
  if (promoState.status !== 'ok' && Number.isFinite(baselineUsd) && baselineAt) {
    try {
      const cbiIds = await fetchCbiKeyIds(adminKey)
      const s = await fetchSpentSince(adminKey, new Date(baselineAt), cbiIds)
      spent = s.cbi
      orgSpent = s.org
      remaining = baselineUsd - spent
      if (remaining < threshold) {
        alerts.push(
          `<strong>Anthropic のクレジット残高が少なくなっています。</strong>`,
          `CiDAO 分の推定残高: <strong>$${remaining.toFixed(2)}</strong>（警告ライン $${threshold.toFixed(2)}）`,
          `基準額 $${baselineUsd.toFixed(2)}（${baselineAt}）から CiDAO のキーで $${spent.toFixed(2)} を消費しました（組織全体は $${orgSpent.toFixed(2)}・N's factory 分を含む）。`,
          '残高が尽きると CiDAO のチラシAI抽出・提案分類・団体マッチングがすべて停止します。',
        )
      }
    } catch (e) {
      console.error('[cron/cost-alert] cost fetch failed:', e instanceof Error ? e.message : e)
      alerts.push(`クレジット残高の取得に失敗しました: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // 1b. 共用クレジット（組織全体）の実残高（2026-10-20 追加）。SHARED_CREDIT_BASELINE_* が未設定なら何もしない。
  //     設定が壊れているときは、黙って無効にせず警告に出す（監視が止まっているのに気づけなくなるため）
  const shared = readSharedCreditConfig(process.env)
  let sharedCredit: Record<string, unknown> = { status: shared.status }
  if (shared.status === 'invalid') {
    alerts.push(`共用クレジットの実残高の設定が正しくありません（監視できていません）: ${shared.reason}`)
    sharedCredit = { status: 'invalid', reason: shared.reason }
  } else if (shared.status === 'ok') {
    try {
      const orgSpentUsd = await fetchOrgSpentSince(adminKey, startOfUtcDay(shared.config.baselineAt))
      const ev = evaluateSharedCredit(shared.config, orgSpentUsd)
      if (ev.belowThreshold) {
        alerts.push(...buildSharedCreditAlertLines(shared.config, orgSpentUsd, ev))
      }
      // 期限つきクレジットの失効の予告（14・7・3・1 日前の当日だけ。毎日は鳴らさない）
      if (ev.expiryMilestone) {
        alerts.push(...buildSharedCreditExpiryLines(shared.config, orgSpentUsd, ev))
      }
      sharedCredit = {
        status: 'ok',
        baseline_usd: shared.config.baselineUsd,
        baseline_at: shared.config.baselineAt.toISOString(),
        org_spent_usd: Number(orgSpentUsd.toFixed(4)),
        remaining_usd: Number(ev.remainingUsd.toFixed(2)),
        threshold_usd: shared.config.thresholdUsd,
        below_threshold: ev.belowThreshold,
        expiring_usd: shared.config.expiringAt ? shared.config.expiringUsd : null,
        expires_at: shared.config.expiringAt ? shared.config.expiringAt.toISOString() : null,
        days_to_expiry: ev.daysToExpiry,
        expired: ev.expired,
        after_expiry_usd: ev.afterExpiryUsd === null ? null : Number(ev.afterExpiryUsd.toFixed(2)),
      }
    } catch (e) {
      console.error('[cron/cost-alert] shared credit fetch failed:', e instanceof Error ? e.message : e)
      alerts.push(`共用クレジットの実残高の取得に失敗しました: ${e instanceof Error ? e.message : String(e)}`)
      sharedCredit = { status: 'error' }
    }
  }
  // 点検のたびに判定結果を1行ログに残す（Vercel の Logs で、監視が動いていること・設定の有無・残高が見える。
  // 警告が出ない日は静かなので、これが無いと「正常」と「止まっている」を区別できない）。値は金額と日時だけ
  console.log('[cron/cost-alert] shared_credit', JSON.stringify(sharedCredit))

  // 2. APIキーの有効期限
  let expiring: ApiKey[] = []
  try {
    expiring = await fetchExpiringKeys(adminKey, expiryDays)
    if (expiring.length > 0) {
      alerts.push('<strong>有効期限が近いAPIキーがあります。</strong>')
      for (const k of expiring) {
        const days = daysUntil(k.expires_at!)
        alerts.push(
          `${k.name ?? k.id}: ${days <= 0 ? '失効済み' : `あと ${days} 日`}（${k.expires_at}）`,
        )
      }
    }
  } catch (e) {
    console.error('[cron/cost-alert] api_keys fetch failed:', e instanceof Error ? e.message : e)
  }

  let mail = 'not needed'
  if (alerts.length > 0) {
    mail = await sendAlert('【CiDAO】Anthropic の残高・キー期限の警告', alerts)
  }

  return NextResponse.json({
    checked_at: new Date().toISOString(),
    baseline_usd: Number.isFinite(baselineUsd) ? baselineUsd : null,
    baseline_at: baselineAt || null,
    spent_usd: spent === null ? null : Number(spent.toFixed(4)),
    org_spent_usd: orgSpent === null ? null : Number(orgSpent.toFixed(4)),
    remaining_usd: remaining === null ? null : Number(remaining.toFixed(2)),
    threshold_usd: threshold,
    promo,
    shared_credit: sharedCredit,
    expiring_keys: expiring.map((k) => ({ name: k.name, expires_at: k.expires_at })),
    alerted: alerts.length > 0,
    mail,
  })
}

export const POST = GET
