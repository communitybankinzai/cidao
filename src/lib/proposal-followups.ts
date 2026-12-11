// 提案のその後（運営が記録する経過）の段階の定義。
// DB の public.proposal_followups.stage と対応する。

export type FollowupStage =
  | 'delivered' | 'city_response' | 'reflected' | 'not_adopted' // 行政に渡すもの（external）
  | 'decided' | 'in_progress' | 'done' | 'paused'               // 自分たちで進めるもの（internal・hosted）
  | 'note'                                                      // 共通：経過メモ

type StageInfo = {
  /** タイムラインの見出し */
  label: string
  /** 一覧の札（経過メモは札を出さない） */
  badge: string | null
  /** タイムラインの色 */
  tone: 'sky' | 'emerald' | 'amber' | 'slate' | 'rose'
}

export const FOLLOWUP_STAGES: Record<FollowupStage, StageInfo> = {
  delivered:     { label: '届けた',                       badge: '届けた',         tone: 'sky' },
  // 市が回答したと読めないように「運営が聞き取った」と明示する
  city_response: { label: '運営が聞き取った市の受け止め', badge: '市の受け止めあり', tone: 'amber' },
  reflected:     { label: '施策に反映',                   badge: '施策に反映',     tone: 'emerald' },
  not_adopted:   { label: '見送り',                       badge: '見送り',         tone: 'slate' },
  decided:       { label: '決まった',                     badge: '決まった',       tone: 'sky' },
  in_progress:   { label: '進行中',                       badge: '進行中',         tone: 'amber' },
  done:          { label: 'できた',                       badge: '実現',           tone: 'emerald' },
  paused:        { label: '中断',                         badge: '中断',           tone: 'slate' },
  note:          { label: '経過メモ',                     badge: null,             tone: 'slate' },
}

const EXTERNAL_STAGES: FollowupStage[] = ['delivered', 'city_response', 'reflected', 'not_adopted', 'note']
const SELF_STAGES: FollowupStage[] = ['decided', 'in_progress', 'done', 'paused', 'note']

/** 「その後」を出す提案の状態（投票中より前は出さない） */
export const FOLLOWUP_VISIBLE_STATUSES = ['passed', 'rejected', 'closed'] as const

export function followupVisible(status: string): boolean {
  return (FOLLOWUP_VISIBLE_STATUSES as readonly string[]).includes(status)
}

/** 提案の種類（external＝行政に渡すもの）に合う段階だけを返す */
export function stagesFor(bindingType: string): FollowupStage[] {
  return bindingType === 'external' ? EXTERNAL_STAGES : SELF_STAGES
}

export function isStageAllowed(bindingType: string, stage: string): stage is FollowupStage {
  return (stagesFor(bindingType) as string[]).includes(stage)
}

/** 経過の道すじの見出し（記録の有無で色を変える） */
export function stepsFor(bindingType: string): { label: string; stages: FollowupStage[] }[] {
  if (bindingType === 'external') {
    return [
      { label: '届けた', stages: ['delivered'] },
      { label: '市の受け止め', stages: ['city_response'] },
      { label: 'その後（施策に反映／見送り）', stages: ['reflected', 'not_adopted'] },
    ]
  }
  return [
    { label: '決まった', stages: ['decided'] },
    { label: '進行中', stages: ['in_progress'] },
    { label: 'できた', stages: ['done'] },
  ]
}

export type FollowupRow = {
  stage: string
  happened_on: string
  created_at: string
}

/** 一覧の札に出す「最新の段階」。日付、同じ日なら登録順で一番新しい（経過メモは除く）。無ければ null */
export function latestBadge(rows: FollowupRow[]): string | null {
  let best: FollowupRow | null = null
  for (const r of rows) {
    const info = FOLLOWUP_STAGES[r.stage as FollowupStage]
    if (!info?.badge) continue
    if (
      !best ||
      r.happened_on > best.happened_on ||
      (r.happened_on === best.happened_on && r.created_at > best.created_at)
    ) {
      best = r
    }
  }
  return best ? FOLLOWUP_STAGES[best.stage as FollowupStage].badge : null
}

/** 今日の日付（日本時間）を YYYY-MM-DD で返す */
export function todayJst(now: number = Date.now()): string {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10)
}

export const NOTE_MAX = 1000
export const DEPARTMENT_MAX = 60
