// 毎月付くプロモーションクレジット（無料分）の使い具合の判定。
//
// 背景（2027-01-02 Console の請求画面で確認）:
//   Anthropic の組織には、毎月 15 日ごろに「API credit (Ultra)」$200 が付く（10/8・10/15・11/15・12/15 に付与・1か月で失効）。
//   消費はこの無料分から先に引かれ、購入した残高（$16.70）は 10 月から減っていない。
//   ところが既存の判定（CREDIT_BASELINE_*）は無料分を知らず、CiDAO に割り当てた $16.70 だけから引き算していたため、
//   2026-12-10 から毎朝「推定残高がマイナス」の誤報が続いた。
//
// そこで、無料分の設定があるときは「その回（付与日から次の付与日の前日まで）に組織全体で使った額」を数え、
// 無料分の大半を使ったときだけ警告する。CiDAO 分の引き算の判定は、この設定があるあいだ止める。
//
// 分からないこと: 無料分が実際に付いたかどうかは、API では読めない（Console の請求画面にしか出ない）。
//   付かなかった月は購入した残高だけになるので、付与日の当日の点検で、月に1回だけ確認の知らせを出す。
//
// 環境変数（PROMO_MONTHLY_USD と PROMO_GRANT_DAY が両方そろったときだけ有効）:
//   PROMO_MONTHLY_USD     : 毎月付く無料分の額（USD。例 200）
//   PROMO_GRANT_DAY       : 付与される日（UTC の日。1〜28。例 15）
//   PROMO_ALERT_SPENT_USD : その回に使った額がこの額「以上」で警告（既定は無料分の 75%）
//
// 注意: cost_report は前日（UTC）までしか返さず、当日の消費は含まれない。付与日当日の消費は日の頭から数える（多めに数える＝安全側）。

export const DEFAULT_PROMO_ALERT_RATIO = 0.75

export type PromoConfig = {
  monthlyUsd: number
  grantDay: number
  alertSpentUsd: number
}

export type PromoConfigState =
  | { status: 'not_configured' }
  | { status: 'invalid'; reason: string }
  | { status: 'ok'; config: PromoConfig }

export type PromoEvaluation = {
  /** その回の始まり（付与日の UTC 0 時） */
  cycleStart: Date
  /** 次の付与日（UTC 0 時） */
  nextGrant: Date
  spentUsd: number
  remainingUsd: number
  overAlert: boolean
  /** 付与日の当日か（月に1回の確認の知らせを出す日） */
  grantDayToday: boolean
}

type EnvLike = Record<string, string | undefined>

function invalid(reason: string): PromoConfigState {
  return { status: 'invalid', reason }
}

export function readPromoConfig(env: EnvLike): PromoConfigState {
  const usdRaw = (env.PROMO_MONTHLY_USD ?? '').trim()
  const dayRaw = (env.PROMO_GRANT_DAY ?? '').trim()
  if (!usdRaw && !dayRaw) return { status: 'not_configured' }
  if (!usdRaw || !dayRaw) {
    return invalid('PROMO_MONTHLY_USD と PROMO_GRANT_DAY は、両方そろえて設定してください')
  }

  const monthlyUsd = Number(usdRaw)
  if (!Number.isFinite(monthlyUsd) || monthlyUsd <= 0) {
    return invalid('PROMO_MONTHLY_USD が 0 より大きい数値ではありません')
  }

  const grantDay = Number(dayRaw)
  if (!Number.isInteger(grantDay) || grantDay < 1 || grantDay > 28) {
    return invalid('PROMO_GRANT_DAY が 1〜28 の整数ではありません')
  }

  const alertRaw = (env.PROMO_ALERT_SPENT_USD ?? '').trim()
  const alertSpentUsd = alertRaw === '' ? monthlyUsd * DEFAULT_PROMO_ALERT_RATIO : Number(alertRaw)
  if (!Number.isFinite(alertSpentUsd) || alertSpentUsd <= 0 || alertSpentUsd > monthlyUsd) {
    return invalid('PROMO_ALERT_SPENT_USD が、0 より大きく無料分の額以下の数値ではありません')
  }

  return { status: 'ok', config: { monthlyUsd, grantDay, alertSpentUsd } }
}

/** その回の始まり＝今日以前でいちばん近い付与日（UTC 0 時） */
export function promoCycleStart(grantDay: number, now: Date = new Date()): Date {
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth()
  return now.getUTCDate() >= grantDay ? new Date(Date.UTC(y, m, grantDay)) : new Date(Date.UTC(y, m - 1, grantDay))
}

export function evaluatePromo(config: PromoConfig, spentUsd: number, now: Date = new Date()): PromoEvaluation {
  const cycleStart = promoCycleStart(config.grantDay, now)
  const nextGrant = new Date(Date.UTC(cycleStart.getUTCFullYear(), cycleStart.getUTCMonth() + 1, config.grantDay))
  return {
    cycleStart,
    nextGrant,
    spentUsd,
    remainingUsd: config.monthlyUsd - spentUsd,
    overAlert: spentUsd >= config.alertSpentUsd,
    grantDayToday: now.getUTCDate() === config.grantDay,
  }
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** 無料分の大半を使ったときの警告（HTML の <p> 1つぶんずつ）。キー別・N's factory のキー名は書かない */
export function buildPromoAlertLines(config: PromoConfig, ev: PromoEvaluation): string[] {
  const lines = [
    '<strong>今月の無料クレジットの残りが少なくなっています。</strong>',
    `${ymd(ev.cycleStart)}（UTC）からの消費: <strong>$${ev.spentUsd.toFixed(2)}</strong>（無料分 $${config.monthlyUsd.toFixed(2)}・警告ライン $${config.alertSpentUsd.toFixed(2)}）。残りの見込み $${Math.max(ev.remainingUsd, 0).toFixed(2)}。`,
    `次の無料分が付く見込みは ${ymd(ev.nextGrant)}（UTC）です。それまでに使い切ると、購入した残高から引かれ、残高が尽きると CiDAO と N's factory の AI 機能が止まります。`,
    '集計は組織全体（CiDAO と N\'s factory の合計）で、前日（UTC）までです。当日の消費は含みません。',
  ]
  if (ev.remainingUsd <= 0) {
    lines.splice(1, 0, '<strong>無料分を使い切った見込みです。</strong>いまは購入した残高から引かれています。Console で残高を確認してください。')
  }
  return lines
}

/** 付与日の当日に、月に1回だけ出す確認の知らせ */
export function buildPromoGrantCheckLines(config: PromoConfig): string[] {
  return [
    '<strong>今月の無料クレジットが付いたか、確認をお願いします（月に1回のお知らせ）。</strong>',
    `毎月 ${config.grantDay} 日ごろに無料分 $${config.monthlyUsd.toFixed(2)} が付く前提で見張っています。付いたかどうかは API では読めないため、下のリンクの請求画面で「プロモーションクレジット」に新しい行があるかを見てください。`,
    '付いていれば何もしなくて大丈夫です。付いていないときは、購入した残高だけになるので、補充や見張りの設定の見直しが必要です。',
  ]
}
