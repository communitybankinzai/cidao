// 毎月の無料クレジットが足りなくなりそうなとき、Instagram の催しの読み取り枚数を段階的に減らす
// （2027-01-02 事業主指示「無料分に入らない可能性が出てきたら段階的に減らす仕組みを作って」）。
//
// 背景: 巡回先を 30→45 件に増やし、1回に読む画像を 12→24 枚に上げた。読み取りは無料分（毎月 $200）から
//   引かれるが、無料分は N's factory と共有で、使い切ると購入した残高（少額）に食い込む。
//
// 段階（その回に組織全体で使った額 ÷ 無料分の額）:
//   60% 未満      … 設定どおり（既定 24 枚）
//   60〜75% 未満  … 半分
//   75〜90% 未満  … 4分の1（75% は cost-alert の警告メールと同じ線）
//   90% 以上      … 0 枚（次の付与まで読み取りを休む）
// 読まなかった投稿は捨てない。巡回は直近 45 日の投稿を見るので、枚数が戻れば後から読む。
//
// 使い具合が読めないとき（設定なし・管理キーなし・API の失敗）は、設定どおりの枚数で動かす（巡回を止めない）。
// 注意: cost_report は前日（UTC）までしか返さない。当日に大きく使った分は、翌日の巡回から効く。

import { promoCycleStart, readPromoConfig } from '@/lib/cost-alert-promo'

const API_BASE = 'https://api.anthropic.com/v1/organizations'
const DAY_MS = 86400_000

export const PROMO_THROTTLE_STEPS: { fromRatio: number; factor: number }[] = [
  { fromRatio: 0.9, factor: 0 },
  { fromRatio: 0.75, factor: 0.25 },
  { fromRatio: 0.6, factor: 0.5 },
]

/** 使った割合（0〜）から、1回に読む枚数を決める。純粋な関数 */
export function scanCapForPromoRatio(baseCap: number, ratio: number): number {
  if (!Number.isFinite(ratio) || ratio < 0) return baseCap
  for (const s of PROMO_THROTTLE_STEPS) {
    if (ratio >= s.fromRatio) return s.factor === 0 ? 0 : Math.max(1, Math.floor(baseCap * s.factor))
  }
  return baseCap
}

export type ScanCapDecision = {
  cap: number
  baseCap: number
  /** 'full'＝減らしていない / 'reduced'＝減らした / 'paused'＝0 枚 / 'unknown'＝使い具合が読めず設定どおり */
  state: 'full' | 'reduced' | 'paused' | 'unknown'
  spentUsd?: number
  monthlyUsd?: number
  ratio?: number
  reason?: string
}

type EnvLike = Record<string, string | undefined>

/** その回（付与日〜昨日）に組織全体で使った額（USD）。付与日の当日は、まだ数字が無いので 0 */
export async function fetchPromoSpentUsd(
  adminKey: string,
  cycleStart: Date,
  now: Date = new Date(),
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  let cursor = cycleStart.getTime()
  let cents = 0
  for (let guard = 0; guard < 4 && cursor < todayUtc; guard++) {
    const end = Math.min(cursor + 31 * DAY_MS, todayUtc)
    const qs = new URLSearchParams({
      starting_at: new Date(cursor).toISOString(),
      ending_at: new Date(end).toISOString(),
      limit: '31',
    })
    const res = await fetchImpl(`${API_BASE}/cost_report?${qs}`, {
      headers: { 'x-api-key': adminKey, 'anthropic-version': '2023-06-01' },
    })
    if (!res.ok) throw new Error(`cost_report ${res.status}: ${(await res.text()).slice(0, 120)}`)
    const json = (await res.json()) as { data?: { results?: { amount?: string | number }[] }[] }
    for (const b of json.data ?? []) for (const c of b.results ?? []) cents += Number(c.amount ?? 0)
    cursor = end
  }
  return cents / 100
}

/** 環境変数と無料分の使い具合から、今回の巡回で読む枚数を決める。失敗しても投げない */
export async function resolveScanCap(
  env: EnvLike,
  baseCap: number,
  opts: { now?: Date; fetchImpl?: typeof fetch } = {},
): Promise<ScanCapDecision> {
  const now = opts.now ?? new Date()
  const promo = readPromoConfig(env)
  if (promo.status !== 'ok') return { cap: baseCap, baseCap, state: 'unknown', reason: `promo ${promo.status}` }
  const adminKey = env.ANTHROPIC_ADMIN_KEY ?? ''
  if (!adminKey) return { cap: baseCap, baseCap, state: 'unknown', reason: 'ANTHROPIC_ADMIN_KEY なし' }
  try {
    const spentUsd = await fetchPromoSpentUsd(adminKey, promoCycleStart(promo.config.grantDay, now), now, opts.fetchImpl)
    const monthlyUsd = promo.config.monthlyUsd
    const ratio = spentUsd / monthlyUsd
    const cap = scanCapForPromoRatio(baseCap, ratio)
    const state = cap === 0 ? 'paused' : cap < baseCap ? 'reduced' : 'full'
    return { cap, baseCap, state, spentUsd: Number(spentUsd.toFixed(2)), monthlyUsd, ratio: Number(ratio.toFixed(3)) }
  } catch (e) {
    return { cap: baseCap, baseCap, state: 'unknown', reason: e instanceof Error ? e.message.slice(0, 160) : String(e) }
  }
}

/** ログと巡回の記録に残す1行 */
export function describeScanCap(d: ScanCapDecision): string {
  if (d.state === 'unknown') return `無料分の使い具合が読めないため、設定どおり ${d.cap} 枚で読む（${d.reason ?? ''}）`
  const pct = Math.round((d.ratio ?? 0) * 100)
  const head = `無料分 $${d.monthlyUsd} のうち $${d.spentUsd} を使用（${pct}%）`
  if (d.state === 'paused') return `${head}。次の付与まで画像の読み取りを休む（0 枚）`
  if (d.state === 'reduced') return `${head}。読み取りを ${d.baseCap}→${d.cap} 枚に減らす`
  return `${head}。設定どおり ${d.cap} 枚で読む`
}
