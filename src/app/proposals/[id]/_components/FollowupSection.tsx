import {
  FOLLOWUP_STAGES,
  stepsFor,
  type FollowupStage,
} from '@/lib/proposal-followups'
import { FollowupDeleteButton, FollowupForm } from './FollowupAdmin'

export type FollowupItem = {
  id: string
  stage: string
  note: string | null
  department: string | null
  happened_on: string
  created_at: string
}

const TONE: Record<string, string> = {
  sky: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  emerald: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  rose: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
  slate: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
}

function dateLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${y}年${m}月${d}日`
}

/**
 * 提案の「その後」。可決・否決・集計済になった提案に、運営が記録した経過を日付順に見せる。
 * 記録した人の名前は出さない。
 */
export function FollowupSection({
  proposalId,
  bindingType,
  items,
  isAdmin,
  today,
}: {
  proposalId: string
  bindingType: string
  items: FollowupItem[]
  isAdmin: boolean
  today: string
}) {
  const isExternal = bindingType === 'external'
  const steps = stepsFor(bindingType)
  const reached = new Set(items.map((i) => i.stage))

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
      <h2 className="text-sm font-semibold tracking-wide text-slate-500 uppercase mb-3">
        この提案のその後
      </h2>

      {/* 道すじ：記録のある段階に色がつく */}
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs mb-4">
        {steps.map((step, i) => {
          const on = step.stages.some((s) => reached.has(s))
          return (
            <li key={step.label} className="flex items-center gap-2">
              {i > 0 && <span aria-hidden className="text-slate-300">→</span>}
              <span
                className={`px-2 py-0.5 rounded ${
                  on
                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200 font-semibold'
                    : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                }`}
              >
                {step.label}
              </span>
            </li>
          )
        })}
      </ol>

      {isExternal && (
        <p className="text-xs text-slate-500 mb-4">
          「運営が聞き取った市の受け止め」は、運営が市の担当者から聞いた内容をまとめたものです。市の正式な回答ではありません。
        </p>
      )}

      {items.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          運営が、この提案のその後をここに記録します
        </p>
      ) : (
        <ol className="space-y-4 border-l-2 border-slate-200 dark:border-slate-700 pl-4">
          {items.map((item) => {
            const info = FOLLOWUP_STAGES[item.stage as FollowupStage]
            if (!info) return null
            return (
              <li key={item.id} className="relative space-y-1">
                <span
                  aria-hidden
                  className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-slate-400 dark:bg-slate-500"
                />
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500">{dateLabel(item.happened_on)}</span>
                  <span className={`px-2 py-0.5 rounded font-semibold ${TONE[info.tone]}`}>
                    {info.label}
                  </span>
                  {item.department && (
                    <span className="text-slate-500">届けた先：{item.department}</span>
                  )}
                  {isAdmin && <FollowupDeleteButton followupId={item.id} />}
                </div>
                {item.note && (
                  <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {item.note}
                  </p>
                )}
              </li>
            )
          })}
        </ol>
      )}

      {isAdmin && <FollowupForm proposalId={proposalId} bindingType={bindingType} today={today} />}
    </section>
  )
}
